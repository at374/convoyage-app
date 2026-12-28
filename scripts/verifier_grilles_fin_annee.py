#!/usr/bin/env python3
"""Relit la source officielle de chaque grille qui finit à la date donnée et n'a pas de suite.

Ne change AUCUN prix : écrit un rapport (prix retrouvé sur la page ? mention d'une nouvelle année ?)."""
import html, json, re, subprocess, sys, tempfile, urllib.request

FIN = sys.argv[1] if len(sys.argv) > 1 else '2026-12-31'
NODE = """globalThis.window=globalThis;require('./transport-fare-grids.js');const G=globalThis.CPTransportFareGrids.GRIDS;
const suite=g=>G.some(h=>h!==g&&h.network===g.network&&h.includeLines===g.includeLines&&h.validUntil>g.validUntil);
console.log(JSON.stringify(G.filter(g=>g.validUntil===process.argv[1]&&!suite(g))));"""
UA = {'User-Agent': 'Mozilla/5.0 (compatible; ConvoyageUltra-surveillance/1.0)'}


def texte(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=45) as r:
        corps, genre = r.read(30 * 1024 * 1024), (r.headers.get('Content-Type') or '').lower()
    if 'pdf' in genre or corps[:4] == b'%PDF':
        with tempfile.NamedTemporaryFile(suffix='.pdf') as f:
            f.write(corps)
            f.flush()
            return subprocess.run(['pdftotext', '-layout', f.name, '-'], capture_output=True, text=True).stdout
    t = corps.decode('utf-8', 'replace')
    t = re.sub(r'(?is)<(script|style)\b.*?</\1>', ' ', t)
    return html.unescape(re.sub(r'<[^>]+>', ' ', t))


def motif(montant):
    if montant == 0:
        return r'gratuit'
    entier, dec = ('%.2f' % montant).split('.')
    fin = dec if dec[1] != '0' else dec[0] + '0?'
    if dec == '00':
        return r'(?<![\d,.])%s(?:[,.]00)?\s*(?:€|EUR|euros?)' % entier
    return r'(?<![\d,.])%s\s*(?:[,.€]\s*)%s(?!\d)' % (entier, fin)


def main():
    grilles = json.loads(subprocess.run(['node', '-e', NODE, FIN], capture_output=True, text=True, check=True).stdout)
    pages, lignes = {}, ['# Relecture des grilles finissant le %s' % FIN, '']
    for g in grilles:
        url = g['source'].split()[0]
        if url not in pages:
            try:
                pages[url] = (re.sub(r'\s+', ' ', texte(url)), None)
            except Exception as exc:
                pages[url] = ('', str(exc)[:100])
        t, erreur = pages[url]
        lignes += ['## %s · %s' % (g['network'], g['amount']), '', url, '']
        if erreur:
            lignes += ['ÉTAT : injoignable (%s)' % erreur, '']
            continue
        prix = list(re.finditer(motif(g['amount']), t, re.I))
        lignes.append('ÉTAT : %s (%d caractères lus)' % ('prix retrouvé' if prix else 'PRIX ABSENT', len(t)))
        extraits = [t[max(0, m.start() - 90):m.end() + 60] for m in prix[:2]]
        extraits += [t[max(0, m.start() - 120):m.end() + 120] for m in list(re.finditer(r'2027|(?:à compter|à partir) du 1', t))[:3]]
        lignes += ['- ' + x.replace('\n', ' ') for x in extraits] + ['']
    with open('docs/VERIF-GRILLES-FIN-ANNEE.md', 'w', encoding='utf-8') as f:
        f.write('\n'.join(lignes))
    print(len(grilles), 'grilles,', len(pages), 'sources')


main()
