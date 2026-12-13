import json, sys, unicodedata, re
from pathlib import Path

def norm(s):
    return re.sub(r'[^a-z0-9]+',' ',unicodedata.normalize('NFKD',s).encode('ascii','ignore').decode().lower()).strip()

def match(schedule, osm):
    if not isinstance(osm.get('elements'), list) or not osm['elements']:
        raise ValueError('Missing or empty Overpass elements; stop matching aborted')
    aliases = schedule.get('candidateAliases', {})
    result = {}
    for name in sorted({s for p in schedule['patterns'] for s in p.get('stops',[])}):
        accepted_names = {norm(name): 'exact_name'}
        for alias in aliases.get(name, []):
            accepted_names[norm(alias)] = 'alias_candidate'
        candidates = []
        seen = set()
        for e in osm['elements']:
            t = e.get('tags', {})
            matched_as = accepted_names.get(norm(t.get('name', '')))
            if not matched_as:
                continue
            loc = e.get('center', e)
            if 'lat' not in loc or 'lon' not in loc:
                continue
            key = (e.get('type'), e.get('id'))
            if key in seen:
                continue
            seen.add(key)
            candidates.append({
                'osmType': e['type'], 'osmId': e['id'],
                'lat': loc['lat'], 'lon': loc['lon'],
                'name': t.get('name'), 'platform': t.get('public_transport') == 'platform',
                'positionWarning': t.get('fixme'),
                'matchBasis': matched_as
            })
        result[name] = {
            'candidates': candidates,
            'status': 'review_required' if candidates else 'unmatched',
            'approved': False
        }
    return result

if __name__ == '__main__':
    print(json.dumps(match(json.loads(Path(sys.argv[1]).read_text()), json.loads(Path(sys.argv[2]).read_text())), ensure_ascii=False, indent=2))
