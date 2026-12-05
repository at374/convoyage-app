#!/usr/bin/env python3
"""Read-only stop candidate audit; no coordinates are automatically accepted."""
import csv
import io
import json
import re
import unicodedata
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
source = json.loads((ROOT / "data/gtfs-sources/belley-timetable-2026.json").read_text())
names = sorted({s for g in source["groups"] for s in g["stops"]})

def norm(s):
    s = unicodedata.normalize("NFKD", s.lower())
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", " ", s).strip()

def match(name, label):
    n, l = norm(name), norm(label)
    n = re.sub(r"^bd ", "boulevard ", n)
    l = re.sub(r"\bbd ", "boulevard ", l)
    return bool(re.search(r"(?<!\w)" + re.escape(n) + r"(?!\w)", l))

results = {n: [] for n in names}
for archive in sorted((ROOT / "data/gtfs").glob("*.zip")):
    with zipfile.ZipFile(archive) as z:
        if "stops.txt" not in z.namelist():
            continue
        with z.open("stops.txt") as f:
            for row in csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig")):
                try:
                    lat, lon = float(row["stop_lat"]), float(row["stop_lon"])
                except (KeyError, ValueError, TypeError):
                    continue
                # Broad search area, not a validated network boundary.
                if not (45.68 <= lat <= 45.82 and 5.62 <= lon <= 5.76):
                    continue
                for n in names:
                    if match(n, row.get("stop_name", "")):
                        results[n].append({"archive": archive.name, "id": row["stop_id"],
                            "name": row["stop_name"], "lat": lat, "lon": lon})
print(json.dumps(results, ensure_ascii=False, indent=2))
print(f"Candidate matches: {sum(bool(v) for v in results.values())}/{len(names)}")
