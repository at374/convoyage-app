"""GeoNames postal data; attribution https://www.geonames.org/ .
Postal centroids are not exact street coordinates."""
import argparse
import io
import json
import urllib.request
import urllib.error
import zipfile
from pathlib import Path
from build_communes_europe import COUNTRIES

def parse(lines, country):
    rows = set()
    for line in lines:
        f = line.decode("utf-8").rstrip("\r\n").split("\t")
        if len(f) < 12 or f[0] != country or not f[1] or not f[2]:
            continue
        rows.add((f[1], f[2], f[4], f[6], f[8]))
    return sorted(rows)

def build(country, out):
    with urllib.request.urlopen(f"https://download.geonames.org/export/zip/{country}.zip", timeout=120) as r:
        with zipfile.ZipFile(io.BytesIO(r.read())) as z:
            with z.open(country + ".txt") as lines:
                rows = parse(lines, country)
    if not rows:
        raise ValueError(f"Empty postal data: {country}")
    target = out / (country + ".json")
    tmp = target.with_suffix(".tmp")
    tmp.write_text(json.dumps(rows, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    tmp.replace(target)
    return len(rows)

if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--out", default="data/codes-postaux-europe")
    p.add_argument("--countries", nargs="+", choices=COUNTRIES, default=COUNTRIES)
    args = p.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    manifest = {}
    for country in args.countries:
        try:
            manifest[country] = {"count": build(country, out)}
        except urllib.error.HTTPError as error:
            if error.code != 404:
                raise
            manifest[country] = {"unavailable": True}
    (out / "manifest.json").write_text(json.dumps({"source": "https://www.geonames.org/export/zip/", "countries": manifest}, indent=2), encoding="utf-8")
