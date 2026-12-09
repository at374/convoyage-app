#!/usr/bin/env python3
"""Paire les GTFS-RT publics avec les horaires GTFS publiés, sans activation runtime."""
import importlib.util, json, time, zipfile
from pathlib import Path
from google.transit import gtfs_realtime_pb2

ROOT=Path(__file__).resolve().parents[1]
AUDIT=ROOT/'audit'
STATIC=AUDIT/'pan.json'
REALTIME=AUDIT/'pan-realtime.json'
SAMPLES=AUDIT/'api-samples'
REPORT=SAMPLES/'report.json'
MANIFEST=ROOT/'data/gtfs/manifest.json'
VERIFY=ROOT/'scripts/verifier-gtfs-rt.py'

spec=importlib.util.spec_from_file_location('gtfsrt_verifier',VERIFY)
verifier=importlib.util.module_from_spec(spec)
spec.loader.exec_module(verifier)

# Explicit PAN dataset ID aliases for static feeds whose manifest origin URL differs
# from the canonical PAN resource URL. Aléop is split into departmental GTFS archives;
# the strict verifier below still has to find matching trip/stop/time events in each ZIP.
PAN_DATASET_NETWORK_ALIASES = {
    '5bb1caa6634f4136693d9053': ('cars-region-isere',),
    '5c516a03634f412863c471bf': ('ruban-bourgoin', 'agence-ruban'),
    '5ca4bcec634f4125a78fad26': ('tac-annemasse',),
    '685d9000ec5a7481ab634360': ('naolib-nantes',),
    '632b2c56696ec36c7f4811c8': (
        'pdl-aleop-sarthe',
        'pdl-aleop-vendee',
        'pdl-aleop-ler',
        'pdl-aleop-mayenne',
        'pdl-aleop-loire-atlantique',
        'pdl-aleop-maine-et-loire',
    ),
}


def add_dataset_aliases(static_by_dataset, manifest):
    """Add only explicitly cross-referenced PAN datasets to manifest GTFS archives."""
    for dataset_id, network_ids in PAN_DATASET_NETWORK_ALIASES.items():
        bucket = static_by_dataset.setdefault(str(dataset_id), [])
        for network_id in network_ids:
            entry = manifest.get(network_id)
            if not isinstance(entry, dict) or not entry.get('file'):
                continue
            if not any(existing_id == network_id for existing_id, _ in bucket):
                bucket.append((network_id, entry))


def main():
    pan=json.loads(STATIC.read_text(encoding='utf-8'))['resources']
    realtime=json.loads(REALTIME.read_text(encoding='utf-8'))['resources']
    sample_report=json.loads(REPORT.read_text(encoding='utf-8'))
    manifest=json.loads(MANIFEST.read_text(encoding='utf-8'))['networks']
    entries_by_origin={}
    for key,entry in manifest.items():
        origin=str(entry.get('origin') or '').rstrip('/')
        if origin and entry.get('file'):
            entries_by_origin.setdefault(origin,[]).append((key,entry))
    static_by_dataset={}
    for source in pan:
        dataset_id=source.get('datasetId')
        url=str(source.get('url') or '').rstrip('/')
        if dataset_id is None or not url:
            continue
        imported=entries_by_origin.get(url,[])
        if imported:
            static_by_dataset.setdefault(str(dataset_id),[]).extend(imported)
    add_dataset_aliases(static_by_dataset, manifest)
    realtime_by_url={str(r.get('url') or '').rstrip('/'):r for r in realtime if r.get('url')}
    results=[]
    now=time.time()
    for i,sample in enumerate(sample_report.get('results',[])):
        url=str(sample.get('url') or '').rstrip('/')
        api=realtime_by_url.get(url,{})
        dataset_id=api.get('datasetId')
        if sample.get('status')!='parsed':
            continue
        row={'url':url,'dataset':sample.get('dataset'),'resource':sample.get('resource'),
             'datasetId':str(dataset_id) if dataset_id is not None else None,
             'entities':sample.get('entities',0),'trip_updates':sample.get('trip_updates',0),
             'alerts':sample.get('alerts',0),'vehicles':sample.get('vehicles',0),
             'static_matches':[],'status':'unpaired'}
        if dataset_id is None or not static_by_dataset.get(str(dataset_id)):
            results.append(row);continue
        pb=SAMPLES/(f'{i:03}.pb')
        if not pb.is_file():
            row['status']='sample_missing';results.append(row);continue
        feed=gtfs_realtime_pb2.FeedMessage()
        try:
            feed.ParseFromString(pb.read_bytes())
        except Exception as exc:
            row.update(status='protobuf_error',error=str(exc)[:240]);results.append(row);continue
        for network_id,entry in static_by_dataset[str(dataset_id)]:
            archive=ROOT/'data'/'gtfs'/entry['file']
            try:
                with zipfile.ZipFile(archive) as z:
                    match=verifier.audit(z,feed,sample.get('captured_at',now))
                if match.get('matched_events',0)>0:
                    row['static_matches'].append({
                        'networkId':network_id,'network':entry.get('network'),
                        'matchedEvents':match['matched_events'],'matchedStops':match['matched_stops'],
                        'knownTrips':match['known_trips'],'timestamp':match['timestamp']
                    })
            except Exception as exc:
                # An unavailable or stale snapshot is not a valid match.
                row.setdefault('static_errors', []).append({'networkId':network_id,'error':str(exc)[:240]})
                continue
        if row['static_matches']:
            row['status']='matched_to_published_timetable'
        elif sample.get('trip_updates',0):
            row['status']='parsed_but_no_timetable_match'
        else:
            row['status']='non_trip_update_feed'
        results.append(row)
    paired=[r for r in results if r['status']=='matched_to_published_timetable']
    out={'checkedAt':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),
         'manifestNetworks':len(manifest),'importedNetworks':sum(bool(v.get('importedAt')) for v in manifest.values()),
         'parsedRealtimeSamples':len(results),'pairedFeeds':len(paired),
         'matchedEvents':sum(m['matchedEvents'] for r in paired for m in r['static_matches']),
         'statuses':{},'activationPolicy':'CANDIDATE ONLY — no runtime activation, fare, access or full freshness guarantee',
         'results':results}
    for r in results: out['statuses'][r['status']]=out['statuses'].get(r['status'],0)+1
    dest=SAMPLES/'realtime-pairing.json'
    dest.write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')

    # Persist only strict schedule matches. This is a candidate index, never a live-service claim.
    feeds=[]
    seen=set()
    for row in paired:
        for match in row['static_matches']:
            key=(match['networkId'],row['url'])
            if key in seen: continue
            seen.add(key)
            feeds.append({
                'networkId':match['networkId'],'network':match['network'],
                'url':row['url'],'dataset':row.get('dataset'),'resource':row.get('resource'),
                'datasetId':row.get('datasetId'),'tripUpdates':row.get('trip_updates',0),
                'alerts':row.get('alerts',0),'vehicles':row.get('vehicles',0),
                'matchedEvents':match['matchedEvents'],'matchedStops':match['matchedStops'],
                'knownTrips':match['knownTrips'],'snapshotAt':match['timestamp'],
                'status':'schedule_match_verified','runtimeEnabled':False,
                'serviceConfirmed':False,'faresVerified':False,'accessVerified':False
            })
    registry={
        'schemaVersion':1,'generatedAt':out['checkedAt'],
        'source':'Point d’Accès National transport.data.gouv.fr — GTFS-RT public',
        'scope':'Candidats appariés à un GTFS statique publié ; vérification d’un instantané, aucun branchement runtime automatique',
        'runtimeEnabled':False,'feeds':feeds
    }
    registry_path=ROOT/'data'/'gtfs'/'realtime-candidates.json'
    registry_path.write_text(json.dumps(registry,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')

    print(json.dumps({**{k:v for k,v in out.items() if k!='results'},
                      'registryFeeds':len(feeds),'registryPath':'data/gtfs/realtime-candidates.json'},ensure_ascii=False,indent=2))
    print('MATCHED_FEEDS')
    for r in paired:
        print(json.dumps({'dataset':r['dataset'],'resource':r['resource'],'matches':r['static_matches']},ensure_ascii=False))
if __name__=='__main__': main()
