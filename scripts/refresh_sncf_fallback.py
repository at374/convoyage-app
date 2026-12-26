"""Stage and test a rolling public SNCF dataset before replacing published files."""
import argparse, csv, hashlib, io, json, re, shutil, subprocess, tempfile, urllib.request, zipfile
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo
from build_sncf_days import build, SOURCE

# 26/12/2026 (Laurent : horaires sur 45 jours au lieu de 8). Les premiers jours suivent chaque publication SNCF ;
# les plus lointains ne sont reconstruits qu'une fois par semaine pour ne pas faire grossir le dépôt chaque jour.
DAYS, FRESH_DAYS, FAR_MAX_AGE = 45, 8, 7

def keep_far_days(target, current, manifest, staged, today):
    for index, day in enumerate(sorted(manifest['dates'])):
        old = current.get('dates', {}).get(day)
        if index < FRESH_DAYS or not old or not old.get('builtOn'):
            manifest['dates'][day]['builtOn'] = today.isoformat()
            continue
        path = target/old['file']
        if ((today-date.fromisoformat(old['builtOn'])).days >= FAR_MAX_AGE or old['file'] != 'sncf-'+day+'.json'
                or not path.exists() or hashlib.sha256(path.read_bytes()).hexdigest() != old['sha256']):
            manifest['dates'][day]['builtOn'] = today.isoformat()
            continue
        shutil.copyfile(path, staged/old['file'])
        manifest['dates'][day] = old
    (staged/'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
    return manifest

def refresh(root, archive=None, today=None):
    today=today or datetime.now(ZoneInfo('Europe/Paris')).date()
    start_day=today-timedelta(days=1)
    target=root/'data'/'sncf'
    current=json.loads((target/'manifest.json').read_text()) if (target/'manifest.json').exists() else {}
    with tempfile.TemporaryDirectory(prefix='convoyage-sncf-') as temp:
        temp=Path(temp);source=temp/'source.zip'
        if archive:shutil.copyfile(archive,source)
        else:
            with urllib.request.urlopen(SOURCE,timeout=45) as response:data=response.read(40_000_001)
            if len(data)>40_000_000:raise ValueError('Source exceeds size limit')
            source.write_bytes(data)
        sha=hashlib.sha256(source.read_bytes()).hexdigest()
        # Le fichier SNCF peut commencer le jour même : on décale alors le début pour rester dans sa validité.
        with zipfile.ZipFile(source) as z, z.open('feed_info.txt') as f:
            feed=next(csv.DictReader(io.TextIOWrapper(f,encoding='utf-8-sig')))
        feed_start,feed_end=feed['feed_start_date'],feed['feed_end_date']
        start_day=max(start_day,datetime.strptime(feed_start,'%Y%m%d').date())
        start=start_day.isoformat()
        days=min(DAYS,(datetime.strptime(feed_end,'%Y%m%d').date()-start_day).days+1)
        expected={(start_day+timedelta(days=i)).isoformat() for i in range(days)}
        if current.get('sourceSha256')==sha and set(current.get('dates',{}))==expected:
            # Retained files must still match the recorded hashes before skipping.
            for entry in current['dates'].values():
                if not re.fullmatch(r'sncf-20\d{2}-\d{2}-\d{2}\.json',entry['file']):raise ValueError('Invalid filename')
                if hashlib.sha256((target/entry['file']).read_bytes()).hexdigest()!=entry['sha256']:raise ValueError('Published file hash mismatch')
            return {'updated':False,'reason':'same_source_and_dates'}
        staged=temp/'staged';manifest=build(source,staged,start,days)
        if set(manifest['dates'])!=expected:raise ValueError('Unexpected date range')
        for entry in manifest['dates'].values():
            if entry['trips']<1000 or entry['stations']<1000:raise ValueError('Unexpectedly small national railway dataset')
        manifest=keep_far_days(target,current,manifest,staged,today)
        import os
        env={**os.environ,'SNCF_DATA_DIR':str(staged)}
        subprocess.run(['node',str(root/'tests'/'sncf-fallback.test.cjs')],check=True,env=env,capture_output=True,text=True)
        # No target file is changed until download, conversion and all tests pass.
        target.mkdir(parents=True,exist_ok=True)
        names=set()
        for entry in manifest['dates'].values():
            name=entry['file'];shutil.copyfile(staged/name,target/name);names.add(name)
        shutil.copyfile(staged/'manifest.json',target/'manifest.json')
        for old in target.glob('sncf-*.json'):
            if re.fullmatch(r'sncf-20\d{2}-\d{2}-\d{2}\.json',old.name) and old.name not in names:old.unlink()
        return {'updated':True,'sourceVersion':manifest['sourceVersion'],'dates':sorted(manifest['dates'])}

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--root',type=Path,default=Path(__file__).resolve().parents[1]);parser.add_argument('--archive',type=Path)
    args=parser.parse_args();print(json.dumps(refresh(args.root.resolve(),args.archive),ensure_ascii=False))
