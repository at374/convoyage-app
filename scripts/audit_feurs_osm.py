#!/usr/bin/env python3
"""Read-only OSM candidate discovery. Never assigns coordinates automatically."""
import json
import urllib.parse
import urllib.request
from pathlib import Path
import unicodedata
import re

root = Path(__file__).resolve().parents[1]
source = json.loads((root / "data/gtfs-sources/feurs-urban-timetable.json").read_text())
names = sorted({s for g in source["groups"] for s in g["stops"]})
query = """[out:json][timeout:60];(
node["highway"="bus_stop"](45.70,4.15,45.79,4.27);
nwr["public_transport"~"^(platform|stop_position)$"](45.70,4.15,45.79,4.27);
);out center tags;"""
errors = []
for endpoint in ("https://overpass-api.de/api/interpreter",
                 "https://overpass.kumi.systems/api/interpreter"):
    try:
        req = urllib.request.Request(endpoint,
            data=urllib.parse.urlencode({"data":query}).encode(),
            headers={"User-Agent":"ConvoyageUltra-stop-audit/1.0"})
        with urllib.request.urlopen(req,timeout=90) as response:
            payload = json.load(response)
        if payload.get("remark"):
            raise RuntimeError(payload["remark"])
        break
    except (OSError, ValueError, RuntimeError) as exc:
        errors.append(str(exc))
else:
    raise RuntimeError("; ".join(errors))
if payload.get("remark"):
    raise RuntimeError(payload["remark"])
def norm(s):
    s = unicodedata.normalize("NFKD", s.lower())
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+"," ",s).strip().replace("bd ","boulevard ")
results = {n: [] for n in names}
for e in payload.get("elements",[]):
    tags = e.get("tags",{})
    label = tags.get("name","")
    point = e if e["type"]=="node" else e.get("center",{})
    if "lat" not in point or "lon" not in point:
        continue
    for name in names:
        if norm(name) and (norm(name) in norm(label) or (len(norm(label)) >= 5 and norm(label) in norm(name))):
            results[name].append({"osm_type":e["type"],"osm_id":e["id"],"name":label,
              "lat":point["lat"],"lon":point["lon"],"tags":tags,
              "requires_review":True,"position_kind":"node" if e["type"]=="node" else "geometry-center"})
print(json.dumps({"source":"OpenStreetMap via Overpass","candidates":results,
    "matched_names":sum(bool(v) for v in results.values()),"total_names":len(names)},ensure_ascii=False,indent=2))
