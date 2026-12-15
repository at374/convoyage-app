#!/usr/bin/env python3
"""Build a candidate La Rosiere GTFS from official winter timetable transcriptions.
Requires an independently verified stop-coordinate JSON mapping (name -> {lat, lon}).
Never publishes automatically.
"""
import argparse
import csv
import datetime as dt
import io
import json
import math
from pathlib import Path
import re
import zipfile

def build(source, coords, output):
    tables = {k: [] for k in ("agency", "stops", "routes", "trips", "stop_times", "calendar")}
    tables["agency"].append(dict(agency_id="rosiere", agency_name="La Rosière", agency_url="https://www.larosiere.net/", agency_timezone="Europe/Paris"))
    stop_ids = {}
    def stop(name):
        if name not in stop_ids:
            c = coords[name]
            lat, lon = float(c["lat"]), float(c["lon"])
            if not (math.isfinite(lat) and math.isfinite(lon) and 45.55 <= lat <= 45.70 and 6.75 <= lon <= 7.0):
                raise ValueError(f"Invalid coordinate for {name}")
            ident = f"s{len(stop_ids)+1}"
            stop_ids[name] = ident
            tables["stops"].append(dict(stop_id=ident, stop_name=name, stop_lat=lat, stop_lon=lon))
        return stop_ids[name]
    def date(s):
        return dt.date.fromisoformat(s)
    for name in ("ligne1","ligne2","ligne3","ligne4","soiree"):
        d = json.loads((source / f"la-rosiere-{name}-hiver-2026-2027.json").read_text())
        route = name
        tables["routes"].append(dict(route_id=route, agency_id="rosiere", route_short_name=d["line"], route_long_name="", route_type=3))
        groups = d.get("schedules") or [d]
        for gi,g in enumerate(groups):
            periods = g.get("periods") or [{"from":d["validFrom"],"through":d["validThrough"]}]
            for pi,p in enumerate(periods):
                service = f"{route}_{gi}_{pi}"
                start,end = date(p["from"]),date(p["through"])
                if not date(d["validFrom"]) <= start <= end <= date(d["validThrough"]):
                    raise ValueError("Invalid service period")
                days = d.get("weekdays", ["lundi","mardi","mercredi","jeudi","vendredi","samedi","dimanche"])
                cal = dict(service_id=service,start_date=start.strftime("%Y%m%d"),end_date=end.strftime("%Y%m%d"))
                cal.update({en:int(fr in days) for en,fr in zip(("monday","tuesday","wednesday","thursday","friday","saturday","sunday"),("lundi","mardi","mercredi","jeudi","vendredi","samedi","dimanche"))})
                tables["calendar"].append(cal)
                for ri,row in enumerate(g["rows"]):
                    names = d["stops"][row["direction"]] if isinstance(row,dict) else d["stops"]
                    times = row["times"] if isinstance(row,dict) else row
                    if len(names)!=len(times):
                        raise ValueError("Stop/time length mismatch")
                    trip = f"{service}_{ri}"
                    points=[]
                    last=-1
                    for n,t in zip(names,times):
                        if t is None: continue
                        if not re.fullmatch(r"[0-9]{2}:[0-5][0-9]",t):
                            raise ValueError(f"Invalid time {t}")
                        h,m=map(int,t.split(":"))
                        minute=h*60+m
                        if minute<last or h>47:
                            raise ValueError(f"Non-monotonic time {trip}")
                        last=minute
                        points.append(dict(trip_id=trip,arrival_time=t+":00",departure_time=t+":00",stop_id=stop(n),stop_sequence=len(points)+1))
                    if len(points)<2: raise ValueError(f"Too few stops: {trip}")
                    tables["trips"].append(dict(route_id=route,service_id=service,trip_id=trip))
                    tables["stop_times"].extend(points)
    with zipfile.ZipFile(output,"w",compression=zipfile.ZIP_DEFLATED) as z:
        for name,rows in tables.items():
            f=io.StringIO(newline="")
            w=csv.DictWriter(f,fieldnames=list(rows[0]))
            w.writeheader()
            w.writerows(rows)
            z.writestr(name+".txt",f.getvalue())
    return {k:len(v) for k,v in tables.items()}

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--source",type=Path,default=Path(__file__).parent)
    p.add_argument("--coordinates",type=Path,required=True)
    p.add_argument("--output",type=Path,required=True)
    a=p.parse_args()
    print(json.dumps(build(a.source,json.loads(a.coordinates.read_text()),a.output)))
