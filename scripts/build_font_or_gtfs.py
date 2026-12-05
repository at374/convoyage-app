#!/usr/bin/env python3
"""Build a standalone candidate GTFS only from explicitly confirmed service dates."""
import argparse
import csv
import datetime as dt
import io
import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
def build(source, output):
    d = json.loads(Path(source).read_text())
    assert d.get("calendarEvidence"), "Missing official calendar evidence"
    dates = d.get("confirmedServiceDates", [])
    assert dates and len(dates) == len(set(dates)), "Missing or duplicate confirmed dates"
    days = [dt.date.fromisoformat(x) for x in dates]
    assert all(x.isoweekday() <= 5 for x in days), "Unexpected weekend service"
    assert d.get("fare") == 0
    stops = {s["id"]: s for s in d["stops"]}
    assert len(stops) == len(d["stops"])
    assert all(45.70 <= s["lat"] <= 45.79 and 4.15 <= s["lon"] <= 4.27 for s in stops.values())
    tables = {
        "agency.txt": [["agency_id","agency_name","agency_url","agency_timezone"],["forez-est","Forez-Est","https://www.forez-est.fr/","Europe/Paris"]],
        "stops.txt": [["stop_id","stop_name","stop_lat","stop_lon"]]+[[s["id"],s["name"],s["lat"],s["lon"]] for s in stops.values()],
        "routes.txt": [["route_id","agency_id","route_short_name","route_long_name","route_type"],["font-or","forez-est","Font de l'Or","Feurs - ZA Font de l'Or",3]],
        "trips.txt": [["route_id","service_id","trip_id","direction_id"]],
        "stop_times.txt": [["trip_id","arrival_time","departure_time","stop_id","stop_sequence"]],
        "calendar_dates.txt": [["service_id","date","exception_type"]],
        "fare_attributes.txt": [["fare_id","price","currency_type","payment_method","transfers"],["free",0,"EUR",0,""]],
        "fare_rules.txt": [["fare_id","route_id"],["free","font-or"]],
    }
    for t in d["trips"]:
        assert len(t["times"]) == len(t["stopIds"]) and len(t["times"]) >= 2
        assert all(s in stops for s in t["stopIds"])
        assert t["times"] == sorted(t["times"])
        service = [x for x in days if x.isoweekday() in t["days"]]
        if not service:
            continue
        tid = t["id"]
        tables["trips.txt"].append(["font-or",tid,tid,0 if tid=="out" else 1])
        tables["calendar_dates.txt"].extend([tid,x.strftime("%Y%m%d"),1] for x in sorted(service))
        for i,(sid,time) in enumerate(zip(t["stopIds"],t["times"]),1):
            dt.time.fromisoformat(time)
            tables["stop_times.txt"].append([tid,time+":00",time+":00",sid,i])
    assert len(tables["trips.txt"]) > 1
    output = Path(output)
    assert output.resolve().parent != (ROOT/"data/gtfs").resolve(), "Candidate output must stay outside published feeds"
    with zipfile.ZipFile(output,"w",zipfile.ZIP_DEFLATED) as z:
        for name,rows in tables.items():
            f=io.StringIO()
            csv.writer(f).writerows(rows)
            z.writestr(name,f.getvalue())
if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--source",default=ROOT/"data/gtfs-sources/feurs-font-or-timetable-2026.json")
    p.add_argument("--output",required=True)
    a=p.parse_args()
    build(a.source,a.output)
