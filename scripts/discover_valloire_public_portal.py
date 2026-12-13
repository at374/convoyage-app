"""Inspect public Valloire portal HTML and same-origin JS for transport data references.
Read-only discovery; never authenticate or publish unverified coordinates.
"""
import json
import re
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, urlopen

BASE = "https://valloire-mobilites.3douest.com/"
class Scripts(HTMLParser):
    def __init__(self):
        super().__init__()
        self.urls = []
    def handle_starttag(self, tag, attrs):
        if tag == "script":
            src = dict(attrs).get("src")
            if src:
                self.urls.append(urljoin(BASE, src))

def read(url):
    with urlopen(Request(url, headers={"User-Agent": "ConvoyageUltra public transport discovery"}), timeout=15) as response:
        return response.geturl(), response.read(4_000_000).decode("utf-8", errors="replace")

def main():
    final, html = read(BASE)
    parser = Scripts()
    parser.feed(html)
    report = {"url": final, "scripts": [], "status": "discovery_only"}
    for url in dict.fromkeys(parser.urls):
        if urlsplit(url).netloc != urlsplit(BASE).netloc:
            continue
        try:
            _, js = read(url)
            refs = sorted(set(re.findall(r"""["']([^"'\s]{1,250}(?:gtfs|geojson|api/|arrets|stops|navette|transport)[^"'\s]{0,150})["']""", js, re.I)))
            report["scripts"].append({"url": url, "candidateReferences": refs[:100]})
        except Exception as exc:
            report["scripts"].append({"url": url, "error": str(exc)})
    print(json.dumps(report, ensure_ascii=False, indent=2))

if __name__ == "__main__":
    main()
