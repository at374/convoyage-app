import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "data/staging"
schedule = json.loads((ROOT / "valloire-hiver-2026-2027.json").read_text())
names = sorted({s for p in schedule["patterns"] for s in p.get("stops", [])})
approved_path = ROOT / "valloire-approved-platforms.json"
approved = json.loads(approved_path.read_text()) if approved_path.exists() else {}
missing = []
for name in names:
    stop = approved.get(name, {})
    lat, lon = stop.get("lat"), stop.get("lon")
    if not (stop.get("status") == "verified" and stop.get("source") and
            isinstance(lat, (int, float)) and isinstance(lon, (int, float)) and
            45.12 <= lat <= 45.26 and 6.38 <= lon <= 6.48):
        missing.append(name)
print(json.dumps({"required": len(names), "verified": len(names)-len(missing),
                  "missing": missing, "coordinateGatePassed": not missing}, ensure_ascii=False))
raise SystemExit(1 if missing else 0)
