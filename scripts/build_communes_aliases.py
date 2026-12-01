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

if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--source", required=True, help="Official INSEE communes CSV")
    p.add_argument("--out", default="data/communes-aliases.json")
    args = p.parse_args()
    with open(args.source, encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        required = {"COM", "TYPECOM", "COMPARENT", "LIBELLE", "DEP"}
        if not required.issubset(reader.fieldnames or []):
            raise ValueError("Invalid INSEE COG schema")
        rows = list(reader)
    aliases = build(rows)
    if len(rows) < 30000 or not aliases:
        raise ValueError("Incomplete COG input")
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(aliases, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(len(aliases), "delegated or associated municipality aliases")
