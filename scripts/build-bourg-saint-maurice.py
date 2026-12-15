"""Rebuild Bourg-Saint-Maurice La Ronde from the operator's current winter timetable.

The official page publishes the winter service from 12 December 2026 to 24 April 2027.
Stop IDs and coordinates are reused from the official GTFS archive; missing or ambiguous
stops fail closed so the builder never invents geography or service times.
"""
import csv
import hashlib
import html
from html.parser import HTMLParser
import io
import json
import re
import sys
import urllib.parse
import urllib.request
import unicodedata
import zipfile
from pathlib import Path

SOURCE = "https://www.lesarcs.com/fr/guide-pratique-les-arcs/se-deplacer-et-se-stationner/navettes-bourg-saint-maurice"
START_DATE = "20261212"
END_DATE = "20270424"
BOUNDS = [45.56, 6.72, 45.63, 6.85]
TIME_RE = re.compile(r"^\d{1,2}:\d{2}$")


def normalize(value):
    value = unicodedata.normalize("NFKD", html.unescape(str(value or "")))
    value = "".join(ch for ch in value if not unicodedata.combining(ch)).lower()
    return " ".join(re.sub(r"[^a-z0-9]+", " ", value).split())


class TimetableParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.season = False
        self.route = None
        self.heading = False
        self.heading_text = []
        self.table = None
        self.row = None
        self.cell = None
        self.tables = []

    def handle_starttag(self, tag, attrs):
        if tag in ("h1", "h2", "h3", "h4", "h5"):
            self.heading = True
            self.heading_text = []
        elif tag == "table" and self.season and self.route:
            self.table = []
        elif tag == "tr" and self.table is not None:
            self.row = []
        elif tag in ("th", "td") and self.row is not None:
            self.cell = []

    def handle_data(self, data):
        if self.heading:
            self.heading_text.append(data)
        elif self.cell is not None:
            self.cell.append(data)

    def handle_endtag(self, tag):
        if tag in ("h1", "h2", "h3", "h4", "h5") and self.heading:
            title = normalize(" ".join(self.heading_text))
            self.heading = False
            if "en saison" in title:
                self.season = True
                self.route = None
            elif "bourg saint maurice" in title and "seez" in title:
                self.season = False
                self.route = None
            elif title.startswith("ligne a"):
                self.route = "A" if self.season else None
            elif title.startswith("ligne b"):
                self.route = "B" if self.season else None
        elif tag in ("th", "td") and self.cell is not None:
            self.row.append(" ".join(" ".join(self.cell).split()))
            self.cell = None
        elif tag == "tr" and self.row is not None:
            if any(value for value in self.row):
                self.table.append(self.row)
            self.row = None
        elif tag == "table" and self.table is not None:
            self.tables.append((self.route, self.table))
            self.table = None


def official_tables(page):
    parser = TimetableParser()
    parser.feed(page)
    found = {"A": [], "B": []}
    seen = set()
    for route, rows in parser.tables:
        if route not in found:
            continue
        header = next((row for row in rows if row and not TIME_RE.match(row[0])), None)
        if not header:
            continue
        header = [value.strip() for value in header]
        services = []
        for row in rows:
            if not row or not TIME_RE.match(row[0]):
                continue
            cells = list(row[:len(header)]) + [""] * max(0, len(header) - len(row))
            services.append(cells)
        if len(services) < 10:
            continue
        key = (route, tuple(normalize(x) for x in header), tuple(tuple(x) for x in services))
        if key in seen:
            continue
        seen.add(key)
        found[route].append((header, services))

    a_out = a_in = b_loop = None
    for header, services in found["A"]:
        first, last = normalize(header[0]), normalize(header[-1])
        if "epines" in first and "centre nautique" in last:
            a_out = (header, services)
        elif "centre nautique" in first and "epines" in last:
            a_in = (header, services)
    for header, services in found["B"]:
        if "funiculaire" in normalize(header[0]) and "funiculaire" in normalize(header[-1]):
            b_loop = (header, services)
    if not (a_out and a_in and b_loop):
        raise ValueError(
            "official winter timetable incomplete: "
            f"A outbound={bool(a_out)}, A return={bool(a_in)}, B loop={bool(b_loop)}; "
            f"tables={[(route, len(rows)) for route, rows in parser.tables]}"
        )
    return (("A", 0, *a_out), ("A", 1, *a_in), ("B", 0, *b_loop))


ALIASES = {
    "les epines": ("les epines", "epines"),
    "st michel": ("saint michel", "st michel"),
    "gare": ("gare sncf",),
    "la poste": ("la poste centre ville", "la poste"),
    "jardin du nantet": ("jardins du nantet", "jardin du nantet"),
    "base kayak": ("base de kayak", "base kayak"),
}


def read_source_stops(path):
    with zipfile.ZipFile(path) as archive:
        with archive.open("stops.txt") as raw:
            text = io.TextIOWrapper(raw, encoding="utf-8-sig", newline="")
            return list(csv.DictReader(text))


OVERPASS_ENDPOINTS = (
    # Prefer independently operated mirrors; private.coffee and kumi currently resolve to
    # the same unavailable OSM database backend in GitHub Actions.
    "https://ovp.dresel.systems/api/interpreter",
    "https://lz4.overpass-api.de/api/interpreter",
    "https://z.overpass-api.de/api/interpreter",
    "https://overpass-api.de/api/interpreter",
)


def osm_stop_candidates(label):
    # The archived operator GTFS can omit a stop newly present on its current timetable.
    # Accept only an exact, named public-transport platform inside the operator feed bounds.
    # Overpass mirrors are tried in order because the public primary endpoint often times out
    # in GitHub Actions. A timeout must not turn into a guessed coordinate.
    name_variants = [label]
    normalized_label = normalize(label)
    for article in ("la ", "le ", "les "):
        if normalized_label.startswith(article):
            name_variants.append(label[len(article):])
            break
    allowed_names = {normalize(name) for name in name_variants}
    selectors = []
    transport_tags = (
        '["highway"="bus_stop"]',
        '["public_transport"="platform"]',
        '["public_transport"="stop_position"]',
    )
    for name in name_variants:
        pattern = "^" + re.escape(name) + "$"
        for transport_tag in transport_tags:
            selectors.append(
                'nwr["name"~"' + pattern + '",i]' + transport_tag
                '(45.56,6.72,45.63,6.85);'
            )
    query = '[out:json][timeout:15];(' + "".join(selectors) + ');out center;'
    errors = []
    payload = None
    for endpoint in OVERPASS_ENDPOINTS:
        request = urllib.request.Request(
            endpoint,
            data=("data=" + urllib.parse.quote(query)).encode("ascii"),
            headers={"User-Agent": "ConvoyageUltra-GTFS/1.0", "Content-Type": "application/x-www-form-urlencoded"},
            method="POST",
        )
        raw_body = b""
        response_status = None
        try:
            with urllib.request.urlopen(request, timeout=25) as response:
                response_status = getattr(response, "status", None)
                raw_body = response.read()
            payload = json.loads(raw_body.decode("utf-8"))
            break
        except Exception as error:
            detail = ""
            if raw_body:
                detail = raw_body.decode("utf-8", errors="replace")
            else:
                read_error = getattr(error, "read", None)
                if callable(read_error):
                    try:
                        detail = read_error(8000).decode("utf-8", errors="replace")
                    except Exception:
                        detail = ""
            detail = html.unescape(re.sub(r"<[^>]+>", " ", detail))
            detail = " ".join(detail.split())
            status = f" HTTP {response_status}" if response_status is not None else ""
            errors.append(f"{endpoint}:{status} {error}" + (f" — {detail[-1200:]}" if detail else ""))
    if payload is None:
        raise ValueError(
            f"official GTFS stop missing and all OSM lookups failed for {label!r}: "
            + " | ".join(errors)
        )
    matches = []
    for element in payload.get("elements", []):
        tags = element.get("tags", {})
        if normalize(tags.get("name")) not in allowed_names:
            continue
        lat = element.get("lat", element.get("center", {}).get("lat"))
        lon = element.get("lon", element.get("center", {}).get("lon"))
        if lat is None or lon is None:
            continue
        stop = {
            "stop_id": f"osm-{element['type']}-{element['id']}",
            "stop_name": tags["name"],
            "stop_lat": str(lat),
            "stop_lon": str(lon),
        }
        matches.append((stop, float(lat), float(lon), normalize(tags["name"])))
    return sorted(matches, key=lambda item: item[0]["stop_id"])

def stop_candidates(label, source_stops):
    target = normalize(label)
    aliases = ALIASES.get(target, (target,))
    matches = {}
    for stop in source_stops:
        name = normalize(stop.get("stop_name"))
        if any(name == alias or name.endswith(" " + alias) or alias in name for alias in aliases):
            try:
                lat, lon = float(stop["stop_lat"]), float(stop["stop_lon"])
            except (KeyError, TypeError, ValueError):
                continue
            matches[stop.get("stop_id")] = (stop, lat, lon, name)
    if not matches:
        matches = {item[0]["stop_id"]: item for item in osm_stop_candidates(label)}
    if not matches:
        raise ValueError("official GTFS/OSM stop not found for timetable stop: " + label)
    return sorted(matches.values(), key=lambda item: (len(item[3]), item[0].get("stop_id", "")))


def distance_m(left, right):
    dlat = (left[1] - right[1]) * 111_000
    dlon = (left[2] - right[2]) * 75_000
    return (dlat * dlat + dlon * dlon) ** 0.5


def resolve_header_stops(header, source_stops):
    # The operator's timetable sometimes names a stop that has multiple GTFS IDs
    # (e.g. opposite sides of a road). Resolve the ordered stop sequence as one path,
    # choosing the geographically continuous chain instead of an arbitrary ID.
    columns = [
        (index, stop_candidates(label, source_stops))
        for index, label in enumerate(header) if label
    ]
    if not columns:
        raise ValueError("timetable header contains no resolvable stops")
    states = {candidate_index: (0.0, [candidate_index])
              for candidate_index in range(len(columns[0][1]))}
    previous_candidates = columns[0][1]
    for _, candidates in columns[1:]:
        next_states = {}
        for candidate_index, candidate in enumerate(candidates):
            best = min(
                (cost + distance_m(previous_candidates[previous_index], candidate), path + [candidate_index])
                for previous_index, (cost, path) in states.items()
            )
            next_states[candidate_index] = best
        states = next_states
        previous_candidates = candidates
    _, path = min(states.values(), key=lambda item: item[0])
    resolved = [None] * len(header)
    for (column_index, candidates), candidate_index in zip(columns, path):
        resolved[column_index] = candidates[candidate_index][0]
    return resolved


def minute_of_day(clock):
    hour, minute = map(int, clock.split(":"))
    return hour * 60 + minute


def build_gtfs(timetables, source_stops):
    routes = []
    trips = []
    stop_times = []
    seen_stops = {}
    for route_id, direction, header, rows in timetables:
        if route_id not in routes:
            routes.append(route_id)
        resolved = resolve_header_stops(header, source_stops)
        for item in resolved:
            if item is not None:
                seen_stops[item["stop_id"]] = item
        direction_name = (
            "Centre Nautique" if route_id == "A" and direction == 0 else
            "Les Épines" if route_id == "A" else "Boucle Funiculaire"
        )
        for trip_number, row in enumerate(rows, start=1):
            entries = []
            previous = -1
            for sequence, (stop_name, clock) in enumerate(zip(header, row), start=1):
                clock = clock.strip()
                if not stop_name or not TIME_RE.match(clock):
                    continue
                value = minute_of_day(clock)
                if value < previous:
                    raise ValueError(f"non-monotonic timetable row on route {route_id}: {row}")
                previous = value
                stop = resolved[sequence - 1]
                entries.append((stop, clock, sequence))
            if len(entries) < 2:
                continue
            trip_id = f"bsm-{route_id}-{direction}-{trip_number:03d}"
            trips.append((route_id, trip_id, direction_name, direction))
            for sequence, (stop, clock, _) in enumerate(entries, start=1):
                hh, mm = map(int, clock.split(":"))
                clock = f"{hh:02d}:{mm:02d}:00"
                stop_times.append((trip_id, clock, clock, stop["stop_id"], sequence,
                                   int(sequence == len(entries)), int(sequence == 1)))
    if len(trips) < 70:
        raise ValueError(f"too few official winter trips parsed: {len(trips)}")
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        def table(name, header, rows):
            stream = io.StringIO(newline="")
            writer = csv.writer(stream, lineterminator="\n")
            writer.writerow(header.split(","))
            writer.writerows(rows)
            archive.writestr(name + ".txt", stream.getvalue().encode("utf-8"))
        table("agency", "agency_id,agency_name,agency_url,agency_timezone",
              [("haute-tarentaise", "La Ronde Bourg-Saint-Maurice", SOURCE, "Europe/Paris")])
        table("routes", "route_id,agency_id,route_short_name,route_long_name,route_type",
              [(r, "haute-tarentaise", r, "La Ronde – Bourg-Saint-Maurice", 3) for r in routes])
        table("stops", "stop_id,stop_name,stop_lat,stop_lon",
              [(s["stop_id"], s["stop_name"], s["stop_lat"], s["stop_lon"]) for s in seen_stops.values()])
        table("calendar", "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date",
              [("winter-daily", 1, 1, 1, 1, 1, 1, 1, START_DATE, END_DATE)])
        table("trips", "route_id,service_id,trip_id,trip_headsign,direction_id",
              [(route, "winter-daily", trip_id, headsign, direction) for route, trip_id, headsign, direction in trips])
        table("stop_times", "trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type",
              stop_times)
    return output.getvalue(), len(trips), len(seen_stops)


def main():
    if len(sys.argv) != 4:
        raise SystemExit("usage: build-bourg-saint-maurice.py SOURCE_GTFS.zip OUTPUT_GTFS.zip MANIFEST.json")
    source_path, output_path, manifest_path = map(Path, sys.argv[1:])
    request = urllib.request.Request(SOURCE, headers={"User-Agent": "ConvoyageUltra-GTFS/1.0"})
    with urllib.request.urlopen(request, timeout=30) as response:
        page = response.read().decode("utf-8")
    timetables = official_tables(page)
    source_stops = read_source_stops(source_path)
    data, trips, stops = build_gtfs(timetables, source_stops)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_bytes(data)
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    entry = manifest.setdefault("networks", {}).setdefault("navettes-bourg-saint-maurice", {})
    entry.update({
        "network": "Navettes Bourg-Saint-Maurice – La Ronde (hiver)",
        "file": output_path.name,
        "sha256": hashlib.sha256(data).hexdigest(),
        "bytes": len(data),
        "bounds": BOUNDS,
        "origin": SOURCE,
        "trips": trips,
        "stops": stops,
        "service_start": START_DATE,
        "service_end": END_DATE,
        "service_days": "daily",
    })
    manifest.get("errors", {}).pop("navettes-bourg-saint-maurice", None)
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"La Ronde GTFS: {trips} courses, {stops} arrêts, {START_DATE}–{END_DATE}")


if __name__ == "__main__":
    main()
