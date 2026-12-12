"""Inventaire PAN, sans activation automatique de trajets ou tarifs."""
import hashlib, csv, io, json, re, unicodedata, zipfile, urllib.request, urllib.parse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
PAN = 'https://transport.data.gouv.fr/api/datasets'
GROUPS = [
 'auvergne rhone alpes|auvergne|rhone|savoie|isere|drome|ardeche|ain|allier|loire|cantal|puy de dome|annecy|grenoble|chambery|lyon|saint etienne|clermont ferrand|sibra|tcl|annemasse|valence|tignes|valmorel|oura|proxim iti|bourg en bresse|thonon|aurillac|montlucon|vichy|roanne|le puy en velay',
 'jura|saone et loire|nievre|cher|creuse|correze|lot|aveyron|lozere|gard|vaucluse|alpes de haute provence|hautes alpes|gap|avignon|nimes|macon|chalon sur saone|nevers|bourges|gueret|brive|cahors|rodez|mende|manosque|lons le saunier',
 'bourgogne|franche comte|provence|paca|occitanie|centre val de loire|nouvelle aquitaine|zou|mobigo|dijon|besancon|marseille|montpellier|toulouse|nice|bordeaux|limoges|aix en provence|toulon|remi|lio',
 'grand est|ile de france|pays de la loire|alsace|lorraine|paris|nantes|strasbourg|metz|reims|angers|le mans|idfm',
 'hauts de france|bretagne|normandie|corse|lille|rouen|rennes|brest|caen|amiens|ajaccio|bastia']
def norm(s):
    return re.sub('[^a-z0-9]+',' ',unicodedata.normalize('NFKD',str(s).lower()).encode('ascii','ignore').decode()).strip()

def ring(name, area=''):
    for label in (name, area):
        s = norm(label)
        if re.search(r'\b(pays de la loire|centre val de loire|saone et loire|loire atlantique|maine et loire|indre et loire|bouches du rhone|hautes alpes|alpes de haute provence)\b',s):
            s = s.replace('bouches du rhone','provence').replace('loire atlantique','nantes').replace('maine et loire','angers').replace('indre et loire','centre val de loire')
            if 'saone et loire' in s: return 1
            if 'pays de la loire' in s: return 3
            if 'centre val de loire' in s: return 2
        for i, pattern in enumerate(GROUPS):
            if re.search(r'\b('+pattern+r')\b',s): return i
    return 5

def get(url,limit,timeout):
    req=urllib.request.Request(url,headers={'User-Agent':'ConvoyageUltra/1.0 PAN timetable inventory'})
    with urllib.request.urlopen(req,timeout=timeout) as r:
        if int(r.headers.get('Content-Length') or 0)>limit: raise ValueError('volume')
        b=r.read(limit+1)
        if len(b)>limit: raise ValueError('volume')
        return b

def probe(row):
    try:
        if row.get('local'):
            data=(ROOT/'data/gtfs'/row['local']).read_bytes()
        else:
            url=urllib.parse.urlsplit(row['url'])
            if url.scheme!='https' or url.hostname not in ('www.data.gouv.fr','transport.data.gouv.fr','static.data.gouv.fr','proxy.transport.data.gouv.fr'):
                row['etat']='adresse à vérifier'
                return
            data=get(row['url'],64*1024*1024,25)
        if row['format']=='netex':
            zipped=zipfile.is_zipfile(io.BytesIO(data))
            if zipped:
                with zipfile.ZipFile(io.BytesIO(data)) as z:
                    candidates=[n for n in z.namelist() if n.lower().endswith('.xml')]
                    for name in candidates[:12]:
                        with z.open(name) as xml:
                            if b'PublicationDelivery' in xml.read(65536):
                                break
                    else:
                        row['etat']='XML NeTEx à vérifier'
                        return
            elif b'PublicationDelivery' not in data[:65536]:
                row['etat']='réponse NeTEx à vérifier'
                return
            suffix='zip' if zipped else 'xml'
            (ROOT/'audit/escargot/netex'/('%d.%s'%(int(row['id']),suffix))).write_bytes(data)
            row.update(etat='NeTEx récupéré',octets=len(data),sha256=hashlib.sha256(data).hexdigest())
            return
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            names=set(z.namelist())
            row['tarifs']=sorted(names.intersection({'fare_attributes.txt','fare_products.txt','fare_rules.txt','fare_leg_rules.txt'}))
            needed={'agency.txt','routes.txt','trips.txt','stop_times.txt','stops.txt'}
            if not needed<=names or not names.intersection({'calendar.txt','calendar_dates.txt'}):
                row['etat']='structure à revoir'
                return
            for name in sorted(needed):
                with z.open(name) as f:
                    if not f.readline(16384).strip() or not f.readline(16384).strip():
                        row['etat']='table vide '+name
                        return
            row['etat']='extrait local' if row.get('local') else 'GTFS récupéré'
            row['octets']=len(data)
            row['sha256']=hashlib.sha256(data).hexdigest()
            if not row.get('local'):
                (ROOT/'audit/escargot/gtfs'/('%d.zip'%int(row['id']))).write_bytes(data)
    except Exception as exc:
        row['etat']='à reprendre : '+('HTTP '+str(exc.code) if hasattr(exc,'code') else 'volume' if str(exc)=='volume' else type(exc).__name__)

def main():
    out=ROOT/'audit/escargot'
    (out/'gtfs').mkdir(parents=True,exist_ok=True)
    (out/'netex').mkdir(parents=True,exist_ok=True)
    data=json.loads(get(PAN,64*1024*1024,50))
    local={}
    for item in json.loads((ROOT/'data/gtfs/manifest.json').read_text())['networks'].values():
        if item.get('origin') and item.get('file'):
            local.setdefault(item['origin'],item['file'])
    rows=[]
    formats=Counter()
    for d in data:
        title=d.get('title') or ''
        area={k:d.get(k) for k in ('aom','regions','departements','covered_area','territory') if d.get(k)}
        for r in d.get('resources') or []:
            fmt=norm(r.get('format')).replace(' ','')
            formats[fmt]+=1
            if fmt not in {'gtfs','gtfsrt','siri','sirilite','netex','gtfsflex','gtfsrealtime','sirim','siriestimatedtimetable'}: continue
            label=r.get('title') or ''
            if re.search(r'\b(bateaux?|bacs?|ferries|ferry|maritime|fluvial)\b',norm(title+' '+label)): continue
            url=r.get('url') or ''
            if not url.startswith('https://') or '?' in url or '@' in url: url=''
            item=dict(id=r.get('id'),jeu=d.get('id'),nom=title,ressource=label,format=fmt,url=url,
                      page=d.get('page_url'),couronne=ring(title+' '+label,json.dumps(area,ensure_ascii=False)),
                      etat='référencé' if url else 'adresse à vérifier')
            if fmt=='gtfs' and url in local:item['local']=local[url]
            rows.append(item)
    rows.sort(key=lambda i:(i['couronne'],i['nom'],str(i['id'])))
    if not rows: raise ValueError('Catalogue vide')
    with ThreadPoolExecutor(max_workers=10) as pool:
        list(pool.map(probe,[r for r in rows if r['format'] in ('gtfs','netex') and r['url']]))
    stats=dict(formats_catalogue=dict(formats),retenus=dict(Counter(r['format'] for r in rows)),
               netex=dict(Counter(r['etat'] for r in rows if r['format']=='netex')),
               horaires=dict(Counter(r['etat'] for r in rows if r['format']=='gtfs')))
    print(json.dumps(stats,ensure_ascii=False))
    (out/'sources.json').write_text(json.dumps(dict(date=datetime.now(timezone.utc).isoformat(),source=PAN,stats=stats,sources=rows),ensure_ascii=False,indent=1))
if __name__=='__main__':main()
