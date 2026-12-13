"""Recharger les flux alpins même lorsque l'URL du fichier local reste stable."""
from collecte_escargot import ROOT, PAN, get, norm, probe
from concurrent.futures import ThreadPoolExecutor
import json
import re

ALPES = r'\b(tignes|valmo\w*|belleville|funiculaire des arcs|bourg saint maurice|aravis|rosiere|val d isere|meribel|courchevel|montgenevre|chamonix|megeve|clusaz|saisies|plagne|chatel|morzine|skibus|alpe d huez|2 alpes|vai|oisans|serre chevalier|briancon|haute maurienne|mont blanc|contamines|valloire|valmeinier|sybelles|les gets|avoriaz|samoens|flaine|grand massif|pralognan|la tania|chamrousse)\b'


def main():
    out = ROOT/'audit/escargot'
    (out/'gtfs').mkdir(parents=True,exist_ok=True)
    rows = []
    for d in json.loads(get(PAN,64*1024*1024,50)):
        name = d.get('title') or ''
        if not re.search(ALPES,norm(name)):
            continue
        for r in d.get('resources') or []:
            fmt = norm(r.get('format')).replace(' ','')
            url = r.get('url') or ''
            if fmt not in ('gtfs','gtfsrt','siri','sirilite','gtfsrealtime') or not url.startswith('https://') or '?' in url or '@' in url:
                continue
            rows.append(dict(id=int(r['id']),nom=name,format=fmt,url=url,etat='référencé'))
    with ThreadPoolExecutor(max_workers=5) as pool:
        list(pool.map(probe,[r for r in rows if r['format']=='gtfs']))
    (out/'alpes.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2))
    for r in rows:
        print(r['id'],r['nom'],r['format'],r['etat'])


if __name__ == '__main__':
    main()
