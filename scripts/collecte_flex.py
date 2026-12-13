"""Contrôle des sources à la demande du lot 32, sans réservation."""
import csv, hashlib, io, json, zipfile, urllib.request, urllib.error
from pathlib import Path
from urllib.parse import urlsplit
from pan_sample_batch import collect

root=Path('audit/flex')
def fetch(item):
    _,r=item
    row=dict(id=r[1],nom=r[2],url=r[12],date=r[4],etat='À vérifier')
    url=urlsplit(r[12])
    if not r[1].isdigit() or url.scheme!='https' or url.netloc not in ('www.data.gouv.fr','transport.data.gouv.fr'):
        return row
    try:
        req=urllib.request.Request(r[12],headers={'User-Agent':'ConvoyageUltra PAN Flex inventory'})
        with urllib.request.urlopen(req,timeout=18) as response:
            data=response.read(20*1024**2+1)
        if len(data)>20*1024**2:
            return dict(row,etat='Volume à reprendre')
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            if sum(x.file_size for x in z.infolist())>128*1024**2:
                return dict(row,etat='Volume décompressé à reprendre')
            row['tables']=z.namelist()
            if 'stop_times.txt' not in row['tables']:
                return row
        sha=hashlib.sha256(data).hexdigest()
        row.update(sha256=sha,identique=sha==r[13],etat='Récupéré')
        (root/(r[1]+'.zip')).write_bytes(data)
    except urllib.error.HTTPError as e:
        row.update(etat='HTTP '+str(e.code),_retry=e.code in (408,500,502,503,504))
    except OSError:
        row.update(etat='Erreur réseau',_retry=True)
    except zipfile.BadZipFile:
        row['etat']='Archive illisible'
    return row

if __name__=='__main__':
    root.mkdir(exist_ok=True,parents=True)
    with open('docs/REPRISE-90J.csv',encoding='utf-8') as f:
        rows=[r for r in csv.reader(f) if r[3]=='Plages GTFS-Flex à vérifier']
    results=collect(rows,fetch,workers=4)
    (root/'sources.json').write_text(json.dumps(results))
    if not any(r.get('sha256') for r in results):
        raise SystemExit('Aucune archive disponible')
