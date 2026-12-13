import json, sys, unicodedata, re
from pathlib import Path
def norm(s):
    return re.sub(r'[^a-z0-9]+',' ',unicodedata.normalize('NFKD',s).encode('ascii','ignore').decode().lower()).strip()
def match(schedule, osm):
    if not isinstance(osm.get('elements'), list) or not osm['elements']:
        raise ValueError('Missing or empty Overpass elements; stop matching aborted')
    result={}
    for name in sorted({s for p in schedule['patterns'] for s in p.get('stops',[])}):
        candidates=[]
        for e in osm['elements']:
            t=e.get('tags',{})
            if norm(t.get('name','')) != norm(name): continue
            loc=e.get('center',e)
            if 'lat' in loc and 'lon' in loc:
                candidates.append({'osmType':e['type'],'osmId':e['id'],'lat':loc['lat'],'lon':loc['lon'],'name':t['name'],'platform':t.get('public_transport')=='platform','positionWarning':t.get('fixme')})
        result[name]={'candidates':candidates,'status':'review_required' if candidates else 'unmatched'}
    return result
if __name__=='__main__':
    print(json.dumps(match(json.loads(Path(sys.argv[1]).read_text()),json.loads(Path(sys.argv[2]).read_text())),ensure_ascii=False,indent=2))
