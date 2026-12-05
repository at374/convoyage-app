#!/usr/bin/env python3
"""Collect official tourism stop navigation coordinates in parallel; never activate."""
import concurrent.futures, html.parser, json, re, unicodedata, urllib.request, urllib.parse
from pathlib import Path
root=Path(__file__).resolve().parents[1]
names=json.loads((root/"data/gtfs-sources/saisies-winter-review-2026.json").read_text())["uniqueStopNames"]
base="https://www.lessaisies.com"
seeds=["/offres/plan-du-pre-les-saisies-fr-4068868/","/offres/les-drabons-bisanne-1500-fr-4206283/","/offres/entre-deux-nants-hauteluce-fr-4069592/","/offres/le-chozal-hauteluce-fr-4068935/","/offres/la-combe-hauteluce-fr-4068586/","/offres/le-planay-bisanne-1500-fr-4206255/","/offres/la-rache-bisanne-1500-fr-4206293/"]
def norm(x):
    return re.sub(r"[^a-z0-9]+"," ","".join(c for c in unicodedata.normalize("NFKD",x.lower()) if not unicodedata.combining(c))).strip()
class Links(html.parser.HTMLParser):
    def __init__(self):
        super().__init__(); self.links=[]
    def handle_starttag(self,tag,attrs):
        if tag=="a":
            href=dict(attrs).get("href","")
            if href:self.links.append(href)
def fetch(path):
    u=urllib.parse.urljoin(base,path)
    try:
        req=urllib.request.Request(u,headers={"User-Agent":"Mozilla/5.0 ConvoyageUltra-stop-audit/1.0"})
        with urllib.request.urlopen(req,timeout=20) as r: body=r.read().decode("utf-8","replace")
        p=Links();p.feed(body)
        coords=set()
        for link in p.links:
            q=urllib.parse.urlsplit(link)
            if q.hostname!="maps.apple.com":continue
            for key,vals in urllib.parse.parse_qs(q.query).items():
                if key not in ("q","ll","daddr"):continue
                for val in vals:
                    m=re.fullmatch(r"\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*",val)
                    if m:
                        lat,lon=map(float,m.groups())
                        if 45.70<=lat<=45.83 and 6.45<=lon<=6.77:coords.add((lat,lon))
        links={urllib.parse.urlsplit(urllib.parse.urljoin(base,l)).path for l in p.links if urllib.parse.urlsplit(urllib.parse.urljoin(base,l)).hostname=="www.lessaisies.com" and re.match(r"^/offres/[^/]+-fr-\d+/$",urllib.parse.urlsplit(urllib.parse.urljoin(base,l)).path)}
        return path,sorted(coords),links,None
    except Exception as e:return path,[],set(),str(e)
def matches(path,name):
    slug=norm(re.sub(r"-fr-\d+/$","",path.split("/offres/")[-1]))
    for suffix in (" bisanne 1500"," les saisies"," hauteluce"):
        if slug.endswith(suffix):slug=slug[:-len(suffix)]
    n=norm(name)
    aliases={"hauteluce la combe":"la combe","hauteluce le chozal":"le chozal","bisanne 1500 le planay":"le planay","grand panorama":"le grand panorama","chalets d emeraude":"les chalets d emeraude","chalet du lac":"les chalets du lac","portes des saisies":"les portes des saisies","calgary":"le calgary","les saisies le signal":"le signal"}
    return slug==aliases.get(n,n) or slug==n or slug.replace("demeraude","d emeraude")==aliases.get(n,n) or (slug.startswith("arret navette ") and slug[14:]==n)
result={n:[] for n in names}
errors=[]
seen=set()
discovered=set()
todo=set(seeds)
with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
    for _ in range(3):
        batch=sorted(todo-seen);seen.update(batch);todo=set()
        for path,coords,links,err in pool.map(fetch,batch):
            if err:errors.append({"path":path,"error":err})
            for n in names:
                if matches(path,n):
                    for lat,lon in coords:result[n].append({"lat":lat,"lon":lon,"source":base+path,"requiresPlatformReview":True})
            discovered.update(links)
            todo.update(l for l in links if any(matches(l,n) for n in names))
print(json.dumps({"source":"Official tourism navigation links","pages_checked":len(seen),"discovered_offer_paths":sorted(discovered),"errors":errors,"candidates":result,"matched_names":sum(bool(v) for v in result.values()),"total_names":len(names)},ensure_ascii=False,indent=2))
