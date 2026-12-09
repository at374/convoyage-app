#!/usr/bin/env python3
"""Backfill manifest map bounds from already committed GTFS stop coordinates."""
import importlib.util, json, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "gtfs"
MANIFEST = DATA / "manifest.json"
spec = importlib.util.spec_from_file_location("pan_import", ROOT / "scripts" / "import_pan_static_gtfs.py")
pan_import = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pan_import)

def main():
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    updated, skipped, failed = [], [], []
    for key, entry in manifest.get("networks", {}).items():
        if entry.get("bounds"):
            continue
        if not entry.get("importedAt"):
            skipped.append(key)
            continue
        archive = DATA / entry["file"]
        try:
            if not archive.is_file():
                raise FileNotFoundError(entry["file"])
            with zipfile.ZipFile(archive) as z:
                bounds = pan_import.valid_stop_bounds(z)
            entry["bounds"] = bounds
            updated.append({"id": key, "file": entry["file"], "bounds": bounds})
        except Exception as exc:
            failed.append({"id": key, "file": entry.get("file"), "error": str(exc)[:240]})
    if updated:
        manifest["generatedAt"] = __import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat()
        MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    report = {"manifestNetworks": len(manifest.get("networks", {})), "updatedBounds": updated, "updated": len(updated), "skipped": len(skipped), "failed": failed}
    (ROOT / "audit").mkdir(parents=True, exist_ok=True)
    (ROOT / "audit" / "gtfs-map-bounds-backfill.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({k: (len(v) if isinstance(v, list) else v) for k, v in report.items()}, ensure_ascii=False, indent=2))
    if failed:
        raise SystemExit(1)

if __name__ == "__main__":
    main()
