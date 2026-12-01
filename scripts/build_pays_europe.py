"""Build a sharded country lookup from all available European postal datasets.
The lookup is independent of which countries have already been loaded in the app.
Source: GeoNames postal codes (CC BY 4.0).
"""
import json
import re
import unicodedata
from pathlib import Path

def norm(s):
    s = ''.join(c for c in unicodedata.normalize('NFD', s.lower()) if not '\u0300' <= c <= '\u036f')
    s = re.sub(r"[’'`\-_.]", ' ', s)
    s = re.sub(r'\bst\b', 'saint', s)
    s = re.sub(r'\bste\b', 'sainte', s)
    return ' '.join(s.split())

def postal_key(s):
    return re.sub(r'[\s-]', '', s.upper())

def shard(cp):
    h = 0
    for c in cp:
        h = (h * 31 + ord(c)) & 255
    return f'{h:02x}'

def build(source=Path('data/codes-postaux-europe'), out=Path('data/pays-europe')):
    out.mkdir(parents=True, exist_ok=True)
    buckets = [{} for _ in range(256)]
    for file in sorted(source.glob('??.json')):
        country = file.stem
        for cp, name, *_ in json.loads(file.read_text(encoding='utf-8')):
            cp, name = postal_key(cp), norm(name)
            if not cp or not name:
                continue
            key = cp + '|' + name
            buckets[int(shard(cp), 16)].setdefault(key, set()).add(country)
    for i, bucket in enumerate(buckets):
        (out / f'{i:02x}.json').write_text(json.dumps({k: sorted(v) for k,v in sorted(bucket.items())},ensure_ascii=False,separators=(',',':')),encoding='utf-8')
    print(sum(map(len,buckets)), 'postal-locality pairs in 256 shards')

if __name__ == '__main__':
    build()
