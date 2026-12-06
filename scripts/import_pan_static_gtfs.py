#!/usr/bin/env python3
"""Import validated static GTFS candidate archives into data/gtfs and update the app manifest.
Only archives produced by pan-static-audit are considered. No schedules are synthesized.
"""
import csv, datetime, hashlib, importlib.util, io, json, os, re, sys, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
AUDIT = ROOT / "audit" / "static-samples"
DATA = ROOT / "data" / "gtfs"
REPORT = AUDIT / "report.json"
PAN = ROOT / "audit" / "pan.json"
MAX_OUT = 12 * 1024 * 1024
spec = importlib.util.spec_from_file_location("regional", ROOT / "scripts" / "build_regional_gtfs.py")
regional = importlib.util.module_from_spec(spec)
spec.loader.exec_module(regional)

def slug(s):
    s = regional.norm(str(s or ""))
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s[:54].strip("-") or "reseau"

def norm(s):
    return regional.norm(str(s or "")).strip()

def read_rows(z, name):
    if name not in z.namelist():
        return []
    with z.open(name) as f:
        return list(csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig", newline="")))

def valid_stop_bounds(z):
    """Return [min_lat, min_lon, max_lat, max_lon] from real boarding stops/stations."""
    stops = read_rows(z, "stops.txt")
    if not stops:
        raise ValueError("stops.txt vide")
    coords = []
    for row in stops:
        # Only boarding stops/platforms and stations; ignore entrances and generic nodes.
        if (row.get("location_type") or "0") not in ("0", "1", ""):
            continue
        try:
            lat, lon = float(row["stop_lat"]), float(row["stop_lon"])
        except (KeyError, TypeError, ValueError):
            raise ValueError("coordonnée absente: " + str(row.get("stop_name") or row.get("stop_id")))
        if not (-90 <= lat <= 90 and -180 <= lon <= 180 and (lat != 0 or lon != 0)):
            raise ValueError("coordonnée invalide: " + str(row.get("stop_name") or row.get("stop_id")))
        coords.append((lat, lon))
    if not coords:
        raise ValueError("aucun arrêt/quai avec coordonnées valides")
    return [min(p[0] for p in coords), min(p[1] for p in coords), max(p[0] for p in coords), max(p[1] for p in coords)]

def valid_coordinates(z):
    """Validate GTFS stop coordinates and return the total stop row count."""
    valid_stop_bounds(z)
    return len(read_rows(z, "stops.txt"))

def main():
    DATA.mkdir(parents=True, exist_ok=True)
    manifest_path = DATA / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest.setdefault("networks", {})
    manifest.setdefault("errors", {})
    known_agencies = {norm(a) for entry in manifest["networks"].values() for a in entry.get("agencies", [])}
    known_names = {norm(entry.get("network")) for entry in manifest["networks"].values()}
    known_hashes = {entry.get("sha256") for entry in manifest["networks"].values()}
    meta = json.loads(PAN.read_text(encoding="utf-8"))["resources"]
    by_url = {r.get("url"): r for r in meta if r.get("url")}
    report = json.loads(REPORT.read_text(encoding="utf-8"))
    result = {"source_candidates": report.get("attempted", 0), "imported": [], "skipped_existing": [], "review": [], "failed": []}

    for index, row in enumerate(report.get("results", [])):
        if row.get("status") != "candidate":
            continue
        archive = AUDIT / (f"{index:03}.zip")
        if not archive.is_file():
            result["failed"].append({"dataset": row.get("dataset"), "reason": "archive candidate absente"})
            continue
        source = by_url.get(row.get("url"), {})
        try:
            with zipfile.ZipFile(archive) as source_zip:
                regional.validate(source_zip)
                agencies = read_rows(source_zip, "agency.txt")
                if not agencies:
                    raise ValueError("agency.txt vide")
                # An agency is the app's network unit. Splitting a multi-agency feed prevents
                # loading a nationwide aggregate as one oversized phone dataset.
                source_routes = read_rows(source_zip, "routes.txt")
                for agency in agencies:
                    agency_name = agency.get("agency_name") or agency.get("agency_id") or row.get("dataset") or "Réseau sans nom"
                    agency_id = agency.get("agency_id") or ""
                    # Exclure les ferries même lorsqu'ils sont inclus dans un GTFS multimodal.
                    # GTFS route_type 4 = ferry; extended route_type 4000–4999 = water transport.
                    agency_routes = [
                        route for route in source_routes
                        if (route.get("agency_id") or "") == agency_id
                        or (len(agencies) == 1 and not (route.get("agency_id") or ""))
                    ]
                    route_ids = set()
                    for route in agency_routes:
                        try:
                            route_type = int(route.get("route_type", "-1"))
                        except (TypeError, ValueError):
                            route_type = -1
                        if route_type == 4 or 4000 <= route_type < 5000:
                            continue
                        route_ids.add(route.get("route_id"))
                    route_ids.discard(None)
                    if not route_ids:
                        result["review"].append({"dataset": row.get("dataset"), "agency": agency_name, "reason": "aucune ligne terrestre/ferroviaire après exclusion des ferries"})
                        continue
                    agency_norm = norm(agency_name)
                    network_name = agency_name if len(agencies) > 1 else (row.get("dataset") or agency_name)
                    if agency_norm in known_agencies or norm(network_name) in known_names:
                        result["skipped_existing"].append({"dataset": row.get("dataset"), "agency": agency_name, "reason": "agence déjà présente au manifeste"})
                        continue
                    selector = agency_id if agency_id else agency_name
                    pattern = "^" + re.escape(norm(selector)) + "$"
                    data, info = regional.extract(source_zip, {"pattern": pattern, "route_ids": route_ids, "horizon_days": 60})
                    if data is None:
                        result["review"].append({"dataset": row.get("dataset"), "agency": agency_name, "reason": info})
                        continue
                    if len(data) > MAX_OUT:
                        result["review"].append({"dataset": row.get("dataset"), "agency": agency_name, "reason": f"extrait trop volumineux ({len(data)} octets)"})
                        continue
                    digest = hashlib.sha256(data).hexdigest()
                    if digest in known_hashes:
                        result["skipped_existing"].append({"dataset": row.get("dataset"), "agency": agency_name, "reason": "empreinte identique à un fichier publié"})
                        continue
                    with zipfile.ZipFile(io.BytesIO(data)) as check:
                        trips, stop_times = regional.validate(check)
                        bounds = valid_stop_bounds(check)
                        stops = valid_coordinates(check)
                        routes = regional.count_rows(check, "routes.txt")
                        services = {t["service_id"] for t in read_rows(check, "trips.txt")}
                        active = regional.active_services(check, services, 60)
                        if not active:
                            raise ValueError("aucun calendrier actif dans les 60 prochains jours")
                    base = slug(network_name)
                    key = base
                    if key in manifest["networks"]:
                        key = slug(row.get("dataset")) + "-" + slug(agency_name)
                    suffix = 2
                    while key in manifest["networks"]:
                        key = f"{base}-{suffix}"
                        suffix += 1
                    filename = key + ".zip"
                    target = DATA / filename
                    if target.exists():
                        raise ValueError("nom de fichier déjà utilisé sans entrée manifeste: " + filename)
                    target.write_bytes(data)
                    entry = {
                        "network": network_name, "file": filename, "sha256": digest, "bytes": len(data),
                        "origin": row.get("url"), "dataset": row.get("dataset"), "resource": row.get("resource"),
                        "publisher": source.get("publisher"), "license": source.get("license"),
                        "agencies": [agency_name], "agency_ids": [agency_id] if agency_id else [],
                        "bounds": bounds,
                        "routes": routes, "trips": trips, "stop_times": stop_times, "stops": stops,
                        "source_updated_at": source.get("updatedAt"),
                        "importedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                        "active_services_60d": len(active)
                    }
                    manifest["networks"][key] = entry
                    known_agencies.add(agency_norm)
                    known_names.add(norm(network_name))
                    known_hashes.add(digest)
                    result["imported"].append({"id": key, "network": network_name, "file": filename, "routes": routes, "trips": trips, "stops": stops, "bytes": len(data)})
        except Exception as exc:
            result["failed"].append({"dataset": row.get("dataset"), "resource": row.get("resource"), "reason": str(exc)[:300]})

    manifest["generatedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    (DATA / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    (ROOT / "audit" / "static-import-result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({k: (len(v) if isinstance(v, list) else v) for k, v in result.items()}, ensure_ascii=False, indent=2))
    for item in result["imported"]:
        print("IMPORTED", item["id"], item["trips"], "trips", item["stops"], "stops")
    for item in result["failed"][:30]:
        print("FAILED", item)
    for item in result["review"][:30]:
        print("REVIEW", item)
    print("MANIFEST_NETWORKS", len(manifest["networks"]))

if __name__ == "__main__":
    main()
