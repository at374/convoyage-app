#!/usr/bin/env python3
"""Read existing GTFS stop coordinates; candidates only, no automatic assignment."""
import csv, io, json, re, unicodedata, zipfile
from pathlib import Path
root=Path(__file__).resolve().parents[1]
names=json.loads((root/"data/gtfs-sources/saisies-winter-review-2026.json").read_text())["uniqueStopNames"]
def norm(s):
    return re.sub(r"[^a-z0-9]+"," ","".join(c for c in unicodedata.normalize("NFKD",s.lower()) if not unicodedata.combining(c))).strip()
result={n:[] for n in names}
for p in sorted((root/"data/gtfs").glob("*.zip")):
    with zipfile.ZipFile(p) as z:
        if "stops.txt" not in z.namelist(): continue
        with z.open("stops.txt") as f:
            for s in csv.DictReader(io.TextIOWrapper(f,encoding="utf-8-sig")):
                try: lat,lon=float(s["stop_lat"]),float(s["stop_lon"])
                except (KeyError,ValueError,TypeError): continue
                if not (45.70<=lat<=45.83 and 6.45<=lon<=6.77): continue
                label=s.get("stop_name","")
                a=norm(label)
                if not a: continue
                for n in names:
                    b=norm(n)
                    if a==b or (min(len(a),len(b))>=5 and (a in b or b in a)):
                        result[n].append({"archive":p.name,"stop_id":s["stop_id"],"name":label,"lat":lat,"lon":lon,"exact_name":a==b,"requires_review":True})
print(json.dumps({"source":"Existing local GTFS archives","candidates":result,"matched_names":sum(bool(v) for v in result.values()),"total_names":len(names)},ensure_ascii=False,indent=2))
