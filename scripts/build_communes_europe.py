"""Generate per-country locality indexes from GeoNames (CC BY 4.0).
No population threshold. Localities are not necessarily legal municipalities.
Source: https://download.geonames.org/export/dump/
"""
import argparse
import io
import json
import urllib.request
import zipfile
from pathlib import Path

COUNTRIES = "AD AL AM AT AZ BA BE BG BY CH CY CZ DE DK EE ES FI FO GB GE GG GI GR HR HU IE IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SJ SK SM TR UA VA XK".split()

def build(country, out):
    url = f"https://download.geonames.org/export/dump/{country}.zip"
    with urllib.request.urlopen(url, timeout=180) as response:
        archive = zipfile.ZipFile(io.BytesIO(response.read()))
    rows = []
    with archive.open(country + ".txt") as source:
        for line in source:
            fields = line.decode("utf-8").rstrip("\r\n").split("\t")
            if len(fields) < 19 or fields[8] != country:
                continue
            if fields[6] != "P" or fields[7] in ("PPLQ", "PPLH", "PPLW"):
                continue
            rows.append([fields[0], fields[1], fields[2], fields[3].split(",") if fields[3] else [],
                         float(fields[4]), float(fields[5]), fields[7], fields[10:14]])
    if not rows:
        raise ValueError(f"No localities for {country}")
    target = out / (country + ".json")
    temporary = target.with_suffix(".tmp")
    temporary.write_text(json.dumps(rows, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    temporary.replace(target)
    return len(rows)

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default="data/communes-europe")
    parser.add_argument("--countries", nargs="+", choices=COUNTRIES, default=COUNTRIES)
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    for country in args.countries:
        print(country, build(country, out), flush=True)
