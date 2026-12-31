#!/usr/bin/env python3
"""Surveille chaque jour les grilles officielles de péage, les pages de prix des transports et leurs dates de validité.

25/12/2026 (Laurent : « tous les transports et les péages doivent être mis à jour très régulièrement »).
Ce script ne change AUCUN prix : un tarif publié est relu sur sa source avant d'être intégré. Il signale
qu'une source officielle a changé, qu'elle est injoignable, ou qu'une grille arrive à échéance."""
import datetime, hashlib, json, re, sys, urllib.request

STATE = 'data/surveillance-tarifs.json'
REPORT = 'docs/SURVEILLANCE-TARIFS.md'
UA = {'User-Agent': 'Mozilla/5.0 (compatible; ConvoyageUltra-surveillance/1.0)'}


def sources(overlay='peages-overlay.json'):
    with open(overlay, encoding='utf-8') as f:
        urls = json.load(f)['u']
    found = [m.group(0).rstrip('.,;)') for u in urls for m in [re.match(r'https?://\S+', u)] if m]
    return sorted(u for u in set(found) if len(u.split('/')) > 3 and u.split('/', 3)[3])


def grid_sources(path='transport-fare-grids.js'):
    """25/12/2026 : pages officielles des prix de transport citées par les grilles (un changement de prix
    avant la date de fin doit aussi être signalé, pas seulement l'expiration)."""
    with open(path, encoding='utf-8') as f:
        text = f.read()
    found = re.findall(r"""source['"]?\s*:\s*['"](https?://[^'"\s]+)""", text)
    return sorted(set(u.rstrip('.,;)') for u in found))


def fingerprint(body, content_type):
    """Document : empreinte complète. Page web : seulement les prix et les liens de grilles (le reste varie sans cesse)."""
    if 'html' not in content_type:
        return hashlib.sha256(body).hexdigest()
    text = body.decode('utf-8', 'replace')
    prices = re.findall(r'\d{1,3}[,.]\d{2}\s*(?:€|&euro;|EUR)', text)
    links = re.findall(r'href="([^"?#]+\.(?:pdf|txt|xlsx|csv))', text, re.I)
    if not prices and not links:
        return None  # page sans donnée lisible (rendue par script) : non surveillable ainsi
    return hashlib.sha256('\n'.join(sorted(set(prices)) + sorted(set(links))).encode()).hexdigest()


def fetch(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
        return r.read(30 * 1024 * 1024), (r.headers.get('Content-Type') or '').lower()


def expiring(path='transport-fare-grids.js', today=None, days=30):
    today = today or datetime.date.today()
    with open(path, encoding='utf-8') as f:
        text = f.read()
    rows = []
    for m in re.finditer(r"""validUntil['"]?\s*:\s*['"](\d{4}-\d{2}-\d{2})['"](?:[^}]{0,200}?source['"]?\s*:\s*['"]([^'"]*)['"])?""", text):
        end = datetime.date.fromisoformat(m.group(1))
        if (end - today).days <= days:
            rows.append((m.group(1), m.group(2) or 'ligne %d' % (text[:m.start()].count('\n') + 1)))
    return sorted(set(rows))


def check(urls, previous, fetcher=fetch, today=None):
    today = (today or datetime.date.today()).isoformat()
    state, changed, unreachable, unreadable = {}, [], [], []
    for url in urls:
        old = previous.get(url, {})
        try:
            digest = fingerprint(*fetcher(url))
        except Exception as exc:
            unreachable.append((url, str(exc)[:120]))
            if old:
                state[url] = old
            continue
        if digest is None:
            unreadable.append(url)
            continue
        since = old.get('depuis', today) if old.get('empreinte') == digest else today
        if old and old.get('empreinte') != digest:
            changed.append(url)
        # un changement reste affiché tant qu'il n'a pas été relu (champ « a_relire »)
        state[url] = {'empreinte': digest, 'depuis': since,
                      'a_relire': bool(old.get('a_relire') or (old and old.get('empreinte') != digest))}
    return state, changed, unreachable, unreadable


def main():
    try:
        with open(STATE, encoding='utf-8') as f:
            previous = json.load(f)
    except FileNotFoundError:
        previous = {}
    urls = sorted(set(sources()) | set(grid_sources()))
    state, changed, unreachable, unreadable = check(urls, previous)
    old_grids = expiring()
    lines = ['# Surveillance des tarifs officiels', '', 'Exécution du %s. %d sources suivies, %d lues.'
             % (datetime.date.today().strftime('%d/%m/%Y'), len(urls), len(urls) - len(unreachable) - len(unreadable)), '']
    pending = [(u, v['depuis']) for u, v in sorted(state.items()) if v['a_relire']]
    for title, rows in (('Sources modifiées, à relire', ['%s (depuis le %s)' % r for r in pending]),
                        ('Grilles de transport expirées ou à moins de 30 jours', ['%s : %s' % r for r in old_grids]),
                        ('Sources injoignables depuis le serveur', ['%s : %s' % r for r in unreachable]),
                        ('Pages non lisibles automatiquement (à vérifier à la main)', unreadable)):
        lines += ['## ' + title, ''] + (['- ' + r for r in rows] or ['Aucune.']) + ['']
    with open(STATE, 'w', encoding='utf-8') as f:
        json.dump(state, f, ensure_ascii=False, indent=1, sort_keys=True)
    with open(REPORT, 'w', encoding='utf-8') as f:
        f.write('\n'.join(lines))
    print('modifiées : %d · injoignables : %d · non lisibles : %d' % (len(changed), len(unreachable), len(unreadable)))
    if '--alerte' in sys.argv and changed:
        print('\n'.join(changed))
        sys.exit(3)


if __name__ == '__main__':
    main()
