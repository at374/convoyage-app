"""Build a lightweight name-to-country index from existing GeoNames localities.
Only country codes are stored; ambiguous names keep every matching country.
"""
import json
from pathlib import Path
from build_pays_europe import norm, shard

def norm_name(s):
    return norm(s.replace("œ","oe").replace("Œ","oe").replace("æ","ae").replace("Æ","ae").replace("\\'","'").replace("\\’","’"))

def build(source=Path("data/communes-europe"), out=Path("data/pays-europe-noms")):
    files = sorted(source.glob("??.json"))
    if len(files) < 50:
        raise ValueError("Incomplete European reference")
    out.mkdir(parents=True, exist_ok=True)
    buckets = [{} for _ in range(256)]
    for file in files:
        for row in json.loads(file.read_text(encoding="utf-8")):
            _, name, ascii_name, aliases, *_ = row
            for key in {norm_name(n) for n in [name, ascii_name, *aliases] if n} - {""}:
                buckets[int(shard(key),16)].setdefault(key,set()).add(file.stem)
    for i, bucket in enumerate(buckets):
        (out / f"{i:02x}.json").write_text(json.dumps({k:sorted(v) for k,v in sorted(bucket.items())},ensure_ascii=False,separators=(",",":")),encoding="utf-8")
    print(sum(map(len,buckets)), "locality names in 256 shards")

if __name__ == "__main__":
    build()
