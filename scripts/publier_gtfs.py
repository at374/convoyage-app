#!/usr/bin/env python3
"""Rejoue les données produites par « Build regional GTFS » sur la dernière version de la branche.

La construction dure environ 30 minutes : d'autres ajouts (réseaux, manifeste) peuvent arriver entre-temps.
Un rebase échouait alors sur data/gtfs/manifest.json et rien n'était publié (30/11/2026).

Usage : publier_gtfs.py <commit de départ> <commit produit>, le dossier courant étant placé sur la dernière
version de la branche. Règle : ce qui a changé sur la branche depuis le départ est conservé ; le reste prend
la version produite par la construction."""
import hashlib, json, os, subprocess, sys

MANIFEST = 'data/gtfs/manifest.json'
PATHS = ['data/gtfs', 'docs/VERIFICATION-RESEAUX.md']


def git(*args):
    return subprocess.run(('git',) + args, check=True, capture_output=True).stdout


def read_json(commit):
    try:
        return json.loads(git('show', '%s:%s' % (commit, MANIFEST)).decode('utf-8'))
    except subprocess.CalledProcessError:
        return {'networks': {}}


def merge_manifest(base, ours, theirs):
    """Fusion réseau par réseau : une entrée modifiée, ajoutée ou retirée sur la branche pendant la
    construction l'emporte ; sinon on prend le résultat de la construction."""
    b, o, t = (m.get('networks', {}) for m in (base, ours, theirs))
    networks = {}
    for key in list(o) + [k for k in t if k not in o]:
        entry = t.get(key) if t.get(key) != b.get(key) else o.get(key)
        if entry is not None:
            networks[key] = entry
    return {**ours, 'networks': networks}


def main(start, built):
    changed = git('diff', '--name-only', '--no-renames', start, built, '--', *PATHS).decode('utf-8').split('\n')
    latest = read_json('HEAD')
    for path in filter(None, changed):
        if path == MANIFEST:
            continue
        concurrent = git('diff', '--name-only', start, 'HEAD', '--', path).strip()
        if concurrent:
            print('Conservé (modifié pendant la construction) : ' + path)
            continue
        git('checkout', built, '--', path)
    manifest = merge_manifest(read_json(start), read_json(built), latest)
    # Taille et empreinte toujours recalculées sur le fichier réellement publié.
    for entry in manifest['networks'].values():
        target = os.path.join(os.path.dirname(MANIFEST), os.path.basename(entry.get('file') or ''))
        if os.path.isfile(target):
            with open(target, 'rb') as f:
                data = f.read()
            entry['sha256'], entry['bytes'] = hashlib.sha256(data).hexdigest(), len(data)
    with open(MANIFEST, 'w', encoding='utf-8') as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)
    git('add', '--', MANIFEST)


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    main(sys.argv[1], sys.argv[2])
