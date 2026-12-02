#!/usr/bin/env python3
"""Daily unweighted mean of available, recently reported French pump prices."""
import datetime as dt
import io
import json
import pathlib
import statistics
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from zoneinfo import ZoneInfo

SOURCE = "https://donnees.roulez-eco.fr/opendata/instantane_ruptures"
FUELS = {"1": "gazole", "2": "sp95", "3": "e85", "4": "gplc", "5": "e10", "6": "sp98"}
MIN_COUNTS = {"gazole": 1000, "sp95": 100, "e85": 100, "gplc": 50, "e10": 1000, "sp98": 1000}

def collect(xml, now):
    values = {fuel: {} for fuel in FUELS.values()}
    for station in ET.fromstring(xml).iter("pdv"):
        sid = station.get("id")
        if not sid:
            continue
        unavailable = {r.get("id") for r in station.findall("rupture")}
        unavailable_names = {r.get("nom", "").casefold() for r in station.findall("rupture")}
        for p in station.findall("prix"):
            fid = p.get("id")
            if fid not in FUELS or fid in unavailable or p.get("nom", "").casefold() in unavailable_names:
                continue
            try:
                price = float(p.get("valeur", ""))
                # The XML uses thousandths of euros in historical versions.
                if price >= 100:
                    price /= 1000
                stamp = dt.datetime.fromisoformat(p.get("maj", ""))
                stamp = stamp.replace(tzinfo=now.tzinfo) if stamp.tzinfo is None else stamp.astimezone(now.tzinfo)
            except (ValueError, TypeError):
                continue
            if not 0.3 <= price <= 5 or not dt.timedelta(hours=-1) <= now - stamp <= dt.timedelta(days=30):
                continue
            bucket = values[FUELS[fid]]
            if sid not in bucket or stamp > bucket[sid][0]:
                bucket[sid] = (stamp, price)
    result = {}
    for fuel, rows in values.items():
        if len(rows) < MIN_COUNTS[fuel]:
            raise ValueError(f"Insufficient sample: {fuel}: {len(rows)}")
        result[fuel] = {"eurPerLitre": round(statistics.mean(p for _, p in rows.values()), 3), "stations": len(rows)}
    return {"schemaVersion": 1, "date": now.date().isoformat(), "updatedAt": now.isoformat(),
            "currency": "EUR", "unit": "litre", "source": SOURCE, "method": "unweighted_station_mean_max_age_30_days",
            "prices": result}

def main():
    request = urllib.request.Request(SOURCE, headers={"User-Agent": "ConvoyageUltra/1.0"})
    with urllib.request.urlopen(request, timeout=90) as response:
        payload = response.read(25_000_001)
    if len(payload) > 25_000_000:
        raise ValueError("Unexpected archive size")
    with zipfile.ZipFile(io.BytesIO(payload)) as archive:
        names = [i for i in archive.infolist() if i.filename.lower().endswith(".xml")]
        if len(names) != 1 or names[0].file_size > 100_000_000:
            raise ValueError("Unexpected XML archive")
        data = collect(archive.read(names[0]), dt.datetime.now(ZoneInfo("Europe/Paris")))
    out = pathlib.Path(__file__).resolve().parents[1] / "data" / "fuel-prices.json"
    out.parent.mkdir(exist_ok=True)
    tmp = out.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(out)

if __name__ == "__main__":
    main()
