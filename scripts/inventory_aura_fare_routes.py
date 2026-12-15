import csv, io, json, pathlib, zipfile
root=pathlib.Path("data/gtfs")
out={}
for p in sorted(root.glob("cars-region-*.zip")):
    with zipfile.ZipFile(p) as z:
        def rows(name):
            matches=[n for n in z.namelist() if n.rsplit("/",1)[-1]==name]
            if len(matches)!=1: return []
            return list(csv.DictReader(io.TextIOWrapper(z.open(matches[0]),encoding="utf-8-sig")))
        out[p.stem]={"agencies":rows("agency.txt"),"routes":[{k:r.get(k,"") for k in ("route_id","agency_id","route_short_name","route_long_name","route_type","route_desc")} for r in rows("routes.txt")],"fare_files":[n for n in z.namelist() if "fare_" in n]}
print(json.dumps(out,ensure_ascii=False,indent=2))
pathlib.Path("aura-fare-routes.json").write_text(json.dumps(out,ensure_ascii=False,indent=2),encoding="utf-8")
