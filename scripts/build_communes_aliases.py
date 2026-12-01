"""Build aliases from the official INSEE COG communes CSV (UTF-8).
Source: https://www.insee.fr/fr/information/2560452
Historical abolished communes require a separate historical mapping.
"""
import argparse
import csv
import json
from pathlib import Path

def build(rows):
    current = {r["COM"]: r for r in rows if r["TYPECOM"] == "COM"}
    aliases = set()
    for r in rows:
        if r["TYPECOM"] not in ("COMD", "COMA"):
            continue
        parent = current.get(r["COMPARENT"])
        if not parent:
            continue
        aliases.add((r["LIBELLE"], r["DEP"] or parent["DEP"], r["COM"],
                     parent["LIBELLE"], parent["DEP"], parent["COM"]))
    return sorted(aliases)

def historical_aliases(rows, events):
    """Follow unambiguous chronological COM-to-COM transitions only."""
    current = {r["COM"]: r for r in rows if r["TYPECOM"] == "COM"}
    groups = {}
    for e in events:
        if e["TYPECOM_AV"] != "COM" or e["TYPECOM_AP"] != "COM":
            continue
        key = (e["DATE_EFF"], e["COM_AV"], e["LIBELLE_AV"])
        groups.setdefault(key, set()).add(e["COM_AP"])
    ordered = sorted(groups.items())
    by_code = {}
    for (date, old, name), targets in ordered:
        by_code.setdefault(old, {}).setdefault(date, set()).update(targets)
    aliases = set()
    for (date, old, name), targets in ordered:
        if len(targets) != 1:
            continue
        code = next(iter(targets))
        ambiguous = False
        cursor = date
        while True:
            future = by_code.get(code, {})
            later = min((d for d in future if d > cursor), default=None)
            if later is None:
                break
            successors = future[later]
            if len(successors) != 1:
                ambiguous = True
                break
            code = next(iter(successors))
            cursor = later
        parent = current.get(code)
        if ambiguous or not parent or (old == code and name == parent["LIBELLE"]):
            continue
        dep = old[:3] if old.startswith(("97", "98")) else old[:2]
        aliases.add((name, dep, old, parent["LIBELLE"], parent["DEP"], code))
    return aliases

if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--source", required=True, help="Official INSEE communes CSV")
    p.add_argument("--history", help="INSEE commune movement CSV")
    p.add_argument("--out", default="data/communes-aliases.json")
    args = p.parse_args()
    with open(args.source, encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        required = {"COM", "TYPECOM", "COMPARENT", "LIBELLE", "DEP"}
        if not required.issubset(reader.fieldnames or []):
            raise ValueError("Invalid INSEE COG schema")
        rows = list(reader)
    aliases = build(rows)
    if args.history:
        with open(args.history, encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f)
            required = {"DATE_EFF", "TYPECOM_AV", "TYPECOM_AP", "COM_AV", "COM_AP", "LIBELLE_AV"}
            if not required.issubset(reader.fieldnames or []):
                raise ValueError("Invalid INSEE movement schema")
            aliases = sorted(set(aliases) | historical_aliases(rows, list(reader)))
    if len(rows) < 30000 or not aliases:
        raise ValueError("Incomplete COG input")
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(aliases, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(len(aliases), "delegated or associated municipality aliases")
