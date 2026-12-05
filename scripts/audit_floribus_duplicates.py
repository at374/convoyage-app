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
            if 45.00<=lat<=45.10 and 2.95<=lon<=3.18:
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
            result.append({"archive":p.name,"route_id":rid,"short_name":r.get("route_short_name"),"long_name":r.get("route_long_name"),"local_stops":sorted(names),"missing_stop_candidates":[n for n in sorted(names) if any(k in norm(n) for k in ("thuile","florizane","covoiturage","co voiturage"))]})
print(json.dumps(result,ensure_ascii=False,indent=2))
