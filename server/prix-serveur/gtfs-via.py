"""Read-only timetable diagnostic. Never calculates or validates a Mappy price."""
import argparse
import csv
import datetime as dt
import io
import json
import re
import zipfile
from collections import defaultdict

def rows(z, file):
    with z.open(file) as raw:
        yield from csv.DictReader(io.TextIOWrapper(raw, encoding="utf-8-sig", newline=""))

def seconds(s):
    h, m, sec = map(int, s.split(":"))
    return h * 3600 + m * 60 + sec

def minute(s):
    return seconds(s + ":00") // 60

def stamp(s):
    return f"{s//3600:02d}:{s//60%60:02d}:{s%60:02d}"

def active_services(z, day):
    date = day.strftime("%Y%m%d")
    weekday = day.strftime("%A").lower()
    services = set()
    if "calendar.txt" in z.namelist():
        services.update(r["service_id"] for r in rows(z, "calendar.txt")
                        if r["start_date"] <= date <= r["end_date"] and r[weekday] == "1")
    if "calendar_dates.txt" in z.namelist():
        for r in rows(z, "calendar_dates.txt"):
            if r["date"] == date:
                if r["exception_type"] == "1": services.add(r["service_id"])
                elif r["exception_type"] == "2": services.discard(r["service_id"])
    return services

def inspect_timetable(z, day, origin, destination, departure, arrival, include_coach=False):
    services = active_services(z, day)
    if not services:
        raise ValueError("No active services for requested date; feed coverage not established")
    stops = {r["stop_id"]: r for r in rows(z, "stops.txt")}
    def uic(stop_id):
        row = stops.get(stop_id, {})
        for key in (row.get("parent_station", ""), stop_id):
            found = re.findall(r"(?<!\d)\d{8}(?!\d)", key)
            if len(set(found)) == 1: return found[0]
        return None
    allowed = {"2"} | {str(n) for n in range(100, 118)}
    if include_coach: allowed |= {"3"} | {str(n) for n in range(200, 210)} | {str(n) for n in range(700, 717)}
    rail_routes = {r["route_id"] for r in rows(z, "routes.txt") if r["route_type"] in allowed}
    trips = {r["trip_id"]:r for r in rows(z, "trips.txt")
             if r["service_id"] in services and r["route_id"] in rail_routes}
    if not trips: raise ValueError("No active rail trips in feed")
    events = defaultdict(list)
    for r in rows(z, "stop_times.txt"):
        if r["trip_id"] not in trips or not r["arrival_time"] or not r["departure_time"]: continue
        station = uic(r["stop_id"])
        if station is None: continue
        events[r["trip_id"]].append((int(r["stop_sequence"]), station, r["stop_id"],
                                    seconds(r["arrival_time"]), seconds(r["departure_time"]),
                                    r.get("pickup_type","") in ("","0"), r.get("drop_off_type","") in ("","0")))
    first, second = defaultdict(list), defaultdict(list)
    direct = set()
    def train(t): return trips[t].get("trip_short_name") or t
    def record(t, e): return {"trip_id": t, "train": train(t), "station": e[1],
                              "name": stops[e[2]]["stop_name"], "arrival": stamp(e[3]), "departure": stamp(e[4])}
    for t, es in events.items():
        es.sort()
        for i, e in enumerate(es):
            if e[1] == origin and e[5] and e[4]//60 == minute(departure):
                for v in es[i+1:]:
                    if v[3] < e[4] or not v[6] or v[3]//60 > minute(arrival): continue
                    if v[1] == destination and v[3]//60 == minute(arrival): direct.add(t)
                    if v[1] not in (origin,destination): first[v[1]].append((t,v))
            if e[1] == destination and e[6] and e[3]//60 == minute(arrival):
                for v in es[:i]:
                    if v[4] > e[3] or not v[5] or v[4]//60 < minute(departure): continue
                    if v[1] not in (origin,destination): second[v[1]].append((t,v))
    candidates = []
    for via in sorted(first.keys() & second.keys()):
        for t1,a in first[via]:
            for t2,b in second[via]:
                if t1 == t2 or b[4] < a[3]: continue
                candidates.append({"via_uic": via, "first": record(t1,a), "second": record(t2,b),
                                   "transfer_seconds": b[4]-a[3]})
    vias = sorted({c["via_uic"] for c in candidates})
    return {"date": day.isoformat(), "origin_uic": origin, "destination_uic": destination,
            "departure": departure, "arrival": arrival, "active_rail_trips":len(trips),
            "candidate_stations":vias, "candidate_count":len(candidates), "direct_trips":sorted(direct),
            "candidates": candidates, "status": "unique_timetable_station" if len(vias)==1 and not direct else
            "ambiguous" if vias else "no_one_transfer_candidate",
            "source": "SNCF GTFS theoretical timetable", "scope": "rail_and_coach" if include_coach else "rail", "price_verified": False}

def main():
    p = argparse.ArgumentParser()
    p.add_argument("archive")
    p.add_argument("date", type=dt.date.fromisoformat)
    p.add_argument("origin")
    p.add_argument("destination")
    p.add_argument("departure")
    p.add_argument("arrival")
    p.add_argument("--include-coach", action="store_true")
    a = p.parse_args()
    if not all(re.fullmatch(r"\d{8}", s) for s in (a.origin,a.destination)) or a.origin == a.destination:
        p.error("Distinct station UICs required")
    if not all(re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d",s) for s in (a.departure,a.arrival)) or a.departure >= a.arrival:
        p.error("Only same-day chronological HH:MM requests supported")
    with zipfile.ZipFile(a.archive) as z:
        print("GTFS_VIA_RESULT", json.dumps(inspect_timetable(z,a.date,a.origin,a.destination,a.departure,a.arrival,a.include_coach),ensure_ascii=False))

if __name__ == "__main__": main()
