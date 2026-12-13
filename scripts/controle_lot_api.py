"""Relevés PAN hors moteur. Un identifiant commun ne confirme pas le service du jour."""
import csv, io, json, zipfile, urllib.request, urllib.error, datetime
from pathlib import Path
from urllib.parse import urlsplit
from collections import Counter, defaultdict
from google.transit import gtfs_realtime_pb2 as pb
from defusedxml import ElementTree
from pan_sample_batch import collect

out=Path('audit/lot-api')
def read(path):
    with open(path,encoding='utf-8-sig') as f:
        return list(csv.reader(f))[1:]

def fetch(item):
    i,r=item
    url=r[8]
    result=dict(url=url,nom=r[1],couronne=r[0],format=r[2],etat='À vérifier')
    try:
        parts=urlsplit(url)
        if parts.scheme!='https' or parts.netloc not in ('www.data.gouv.fr','proxy.transport.data.gouv.fr'):
            return result
        request=urllib.request.Request(url,headers={'User-Agent':'ConvoyageUltra PAN audit/1.0'})
        with urllib.request.urlopen(request,timeout=12) as response:
            data=response.read(12*1024**2+1)
        if len(data)>12*1024**2:
            result['etat']='Volume à reprendre'
            return result
        if r[2]=='gtfs-rt':
            feed=pb.FeedMessage()
            feed.ParseFromString(data)
            if not feed.IsInitialized():
                return result
            updates=[e.trip_update for e in feed.entity if e.HasField('trip_update')]
            pairs=[(u.trip.trip_id,u.trip.route_id,s.stop_id) for u in updates for s in u.stop_time_update
                   if s.stop_id and u.trip.trip_id and u.trip.route_id and s.HasField('departure')
                   and (s.departure.HasField('time') or s.departure.HasField('delay'))]
            result.update(etat='GTFS-RT décodé',courses=len(updates),avis=sum(e.HasField('alert') for e in feed.entity),
                          vehicules=sum(e.HasField('vehicle') for e in feed.entity),departs=len(pairs),pairs=pairs)
            name=str(i)+'.pb'
        elif data.lstrip().startswith(b'{'):
            delivery=json.loads(data).get('Siri',{}).get('ServiceDelivery',{})
            tags=[k for k in delivery if k.endswith('Delivery')]
            if not tags:
                return result
            result['etat']='SIRI à valider · '+', '.join(tags)
            name=str(i)+'.json'
        else:
            tags={x.tag.split('}')[-1] for x in ElementTree.fromstring(data).iter()}
            deliveries=sorted(t for t in tags if t.endswith('Delivery') and t!='ServiceDelivery')
            if not deliveries or not {'Siri','ServiceDelivery'}<=tags or tags & {'Fault','ErrorCondition'}:
                return result
            result['etat']='SIRI à valider · '+', '.join(deliveries)
            name=str(i)+'.xml'
        (out/name).write_bytes(data)
        result['fichier']=name
    except urllib.error.HTTPError as e:
        result.update(etat='HTTP '+str(e.code),_retry=e.code in (408,500,502,503,504))
    except OSError:
        result.update(etat='Erreur réseau',_retry=True)
    except Exception as e:
        result['etat']='Lecture à reprendre · '+type(e).__name__
    return result

def match(rows):
    targets=defaultdict(set)
    for i,r in enumerate(rows):
        for trip,route,stop in r.pop('pairs',[]):
            targets[trip,route,stop].add(i)
    keys={k[:2] for k in targets}
    skipped=[]
    for path in sorted(Path('data/gtfs').glob('*.zip')):
        try:
            with zipfile.ZipFile(path) as z:
                def table(name):
                    with z.open(name+'.txt') as f:
                        yield from csv.DictReader(io.TextIOWrapper(f,encoding='utf-8-sig'))
                trips={t['trip_id']:t['route_id'] for t in table('trips') if (t['trip_id'],t['route_id']) in keys}
                if not trips:
                    continue
                hits=defaultdict(set)
                for s in table('stop_times'):
                    t=s['trip_id']
                    if t not in trips or s.get('pickup_type')=='1':
                        continue
                    key=t,trips[t],s['stop_id']
                    for i in targets.get(key,()):
                        hits[i].add(key)
                for i,found in hits.items():
                    rows[i].setdefault('archives',{})[path.name]=len(found)
        except Exception:
            skipped.append(path.name)
    return skipped

if __name__=='__main__':
    out.mkdir(parents=True,exist_ok=True)
    hub=Path('transport-mission-hub.js').read_text()
    linked={u for r in read('docs/NETEX-PAN.csv') if r[3]=='Passages à vérifier' for u in r[11].split()}
    rows=collect([r for r in read('docs/API-ESCARGOT.csv') if r[8] not in hub],fetch)
    for r in rows:
        r['netex']=r['url'] in linked
    skipped=match(rows)
    print(len(rows),Counter(r['etat'] for r in rows),len(skipped))
    (out/'rapport.json').write_text(json.dumps(dict(date=datetime.datetime.now(datetime.timezone.utc).isoformat(),rows=rows,skipped=skipped)))
    if not any(r.get('fichier') for r in rows):
        raise SystemExit('Aucune réponse exploitable')
