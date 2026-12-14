import io,json,zipfile
from collections import defaultdict
from compare_aura_gtfs import SOURCES,inspect,departures
from collecte_escargot import ROOT,get
old=defaultdict(set)
for key in SOURCES.values():
    with zipfile.ZipFile(ROOT/'data/gtfs'/f'{key}.zip') as z:
        for k,v in departures(z).items(): old[k].update(v)
raw=get('https://transport.data.gouv.fr/resources/83112/download',64*1024*1024,60)
with zipfile.ZipFile(io.BytesIO(raw)) as z:
    structure=inspect(z)
    new=departures(z)
assert not any(structure[k] for k in ('invalid','missing_routes','empty_trips')),structure
report=dict(structure=structure,dated_added=sum(len(v-old.get(k,set())) for k,v in new.items()),dated_total=sum(map(len,new.values())))
print(json.dumps(report))
out=ROOT/'audit/aura-comparison.json'
out.parent.mkdir(parents=True,exist_ok=True)
out.write_text(json.dumps(report))
