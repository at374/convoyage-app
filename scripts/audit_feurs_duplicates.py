#!/usr/bin/env python3
"""Read-only audit of existing regional GTFS routes and stop sequences."""
import csv
import io
import json
import re
import unicodedata
import zipfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def norm(s):
    return re.sub(r"[^a-z0-9]+"," ", "".join(c for c in unicodedata.normalize("NFKD",s.lower()) if not unicodedata.combining(c))).strip()
def rows(z,name):
    if name not in z.namelist():
        return []
    return list(csv.DictReader(io.TextIOWrapper(z.open(name),encoding="utf-8-sig")))
result=[]
for p in sorted((ROOT/"data/gtfs").glob("*.zip")):
    with zipfile.ZipFile(p) as z:
        stops=rows(z,"stops.txt")
        local={}
        for s in stops:
            try:
                lat,lon=float(s["stop_lat"]),float(s["stop_lon"])
            except (KeyError,ValueError,TypeError):
                continue
            if 45.70<=lat<=45.79 and 4.15<=lon<=4.27:
                local[s["stop_id"]]=s
        if not local:
            continue
        routes={r["route_id"]:r for r in rows(z,"routes.txt")}
        trips={t["trip_id"]:t["route_id"] for t in rows(z,"trips.txt")}
        by_trip={}
        for t in rows(z,"stop_times.txt"):
            if t["stop_id"] in local:
                by_trip.setdefault(t["trip_id"],[]).append(local[t["stop_id"]]["stop_name"])
        by_route={}
        for tid,names in by_trip.items():
            rid=trips.get(tid)
            if rid is not None:
                by_route.setdefault(rid,set()).update(names)
        for rid,names in by_route.items():
            r=routes.get(rid,{})
            result.append({"archive":p.name,"route_id":rid,"short_name":r.get("route_short_name"),"long_name":r.get("route_long_name"),"local_stops":sorted(names),"font_or_candidate":any("font de l or" in norm(n) for n in names)})
print(json.dumps(result,ensure_ascii=False,indent=2))
