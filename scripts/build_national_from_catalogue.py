#!/usr/bin/env python3
"""Prepare regional national-operator GTFS slices from audited public resources, server-side only.
Never invent fares, schedules or feeds. Failed operators are reported, not silently omitted.
"""
import argparse
from datetime import date
import json
import os
import subprocess
import sys
import tempfile
import urllib.request
import urllib.parse

from build_national_gtfs_aura import REGIONS

OPERATORS = ('sncf', 'blablacarBus', 'flixbus', 'alsa')
# 02/01/2027 (Laurent : « intègre la recherche de cars ALSA à la place de BlaBlaCar ») : ALSA n'est pas au catalogue
# français ; son GTFS officiel vient du point d'accès national espagnol (NAP, MITMA), copie publique hébergée par
# la Mobility Database (flux mdb-2825). Adresse stable d'abord, puis la dernière copie datée vue le 02/01/2027.
FIXED_FEEDS = {'alsa': [
    {'id': 'mdb-2825-latest', 'url': 'https://files.mobilitydatabase.org/mdb-2825/latest.zip'},
    {'id': 'mdb-2825-202701020052', 'url': 'https://files.mobilitydatabase.org/mdb-2825/mdb-2825-202701020052/mdb-2825-202701020052.zip'},
]}
MAX_DOWNLOAD = 250 * 1024 * 1024


ALLOWED_SOURCE_HOSTS = {
    'eu.ftp.opendatasoft.com', 'drive.google.com', 'gtfs.gis.flix.tech', 'files.mobilitydatabase.org'
}


def trusted_download_url(url, redirect=False):
    if not isinstance(url, str):
        return False
    parsed = urllib.parse.urlsplit(url)
    host = (parsed.hostname or '').lower()
    if parsed.scheme != 'https' or parsed.username or parsed.password:
        return False
    if host in ALLOWED_SOURCE_HOSTS:
        return True
    # Google Drive may redirect through docs.google.com before a temporary
    # googleusercontent.com download URL. Restrict this exception to redirects.
    if redirect and host == 'storage.googleapis.com':
        return True
    return redirect and (host in ('docs.google.com', 'drive.usercontent.google.com',
                                  'googleusercontent.com') or
                         host.endswith('.googleusercontent.com'))


class SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not trusted_download_url(newurl, redirect=True):
            raise ValueError('Untrusted national GTFS redirect host')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(url, destination):
    if not trusted_download_url(url):
        raise ValueError('Untrusted national GTFS download host')
    request = urllib.request.Request(url, headers={'User-Agent': 'ConvoyageUltra-GTFS/1.0'})
    opener = urllib.request.build_opener(SafeRedirectHandler())
    with opener.open(request, timeout=60) as response:
        if not trusted_download_url(response.url, redirect=True):
            raise ValueError('Untrusted national GTFS final download URL')
        size = 0
        with open(destination, 'wb') as output:
            while True:
                chunk = response.read(1024 * 1024)
                if not chunk:
                    break
                size += len(chunk)
                if size > MAX_DOWNLOAD:
                    raise ValueError('National archive exceeds 250 MiB download cap')
                output.write(chunk)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--audit', default='docs/audit-national-operators.json')
    parser.add_argument('--region', choices=REGIONS, default='aura')
    parser.add_argument('--out', default='data/gtfs')
    parser.add_argument('--operator', choices=OPERATORS, help='Build only this operator')
    args = parser.parse_args()
    with open(args.audit, encoding='utf-8') as source:
        audit = json.load(source)
    if not isinstance(audit, dict):
        parser.error('Audit must be a JSON object')
    if audit.get('source') != 'https://transport.data.gouv.fr/api/datasets' and args.operator != 'alsa':
        parser.error('Audit provenance does not match the public catalogue')
    # ALSA ne se construit que sur la France entière, à la demande explicite (--operator alsa).
    operators = (args.operator,) if args.operator else tuple(o for o in OPERATORS if o != 'alsa')
    report = {'sourceAudit': args.audit, 'results': {}}
    # 31/12/2026 (Laurent) : BlaBlaCar Bus s'arrête le 6/01/2027 ; on ne le reconstruit plus ensuite (pas d'alerte quotidienne).
    if date.today() > date(2027, 1, 6):
        operators = [o for o in operators if o != 'blablacarBus']
    for operator in operators:
        feeds = audit.get('operators', {}).get(operator, {}).get('feeds', [])
        if operator == 'alsa':
            if args.region != 'france':
                report['results'][operator] = {'status': 'skipped', 'reason': 'ALSA : France entière seulement'}
                continue
            # Flux ALSA publié au point d'accès français (s'il existe) d'abord, puis le GTFS espagnol.
            feeds = [f for f in (feeds if isinstance(feeds, list) else []) if isinstance(f, dict)] + FIXED_FEEDS['alsa']
        if not isinstance(feeds, list):
            report['results'][operator] = {'status': 'invalid-audit', 'attempts': 0, 'errors': ['Feeds must be an array']}
            continue
        # Only the nationwide SNCF archive can represent SNCF national coverage.
        # Never silently label Transilien, Bretagne or a shuttle as nationwide SNCF.
        if operator == 'sncf':
            feeds = [feed for feed in feeds if isinstance(feed, dict) and
                     'Export_OpenData_SNCF_GTFS_NewTripId.zip' in str(feed.get('url', ''))]
            if not feeds:
                report['results'][operator] = {
                    'status': 'unavailable', 'attempts': 0,
                    'errors': [{'error': 'National SNCF GTFS resource absent; regional feeds are not a substitute'}]}
                continue
        errors = []
        for feed in feeds:
            if not isinstance(feed, dict):
                errors.append({'resourceId': None, 'error': 'Malformed feed record'})
                continue
            url = feed.get('url')
            if not isinstance(url, str) or not url.startswith('https://'):
                errors.append({'resourceId': feed.get('id'), 'error': 'Missing HTTPS resource URL'})
                continue
            try:
                with tempfile.TemporaryDirectory() as directory:
                    archive = os.path.join(directory, 'source.zip')
                    fetch(url, archive)
                    command = [sys.executable, os.path.join(os.path.dirname(__file__), 'build_national_gtfs_aura.py'),
                               '--input', archive, '--operator', operator, '--region', args.region, '--out', args.out, '--source-url', url]
                    output = subprocess.run(command, capture_output=True, text=True, timeout=900 if operator == 'alsa' else 180)
                    if output.returncode:
                        raise RuntimeError(output.stderr.strip() or output.stdout.strip() or 'GTFS slice failed')
                    report['results'][operator] = {'status': 'built', 'data': json.loads(output.stdout)}
                    break
            except Exception as error:
                errors.append({'resourceId': feed.get('id'), 'error': str(error)[:300]})
        else:
            report['results'][operator] = {'status': 'unavailable', 'attempts': len(feeds), 'errors': errors}
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if any(x['status'] not in ('built', 'skipped') for x in report['results'].values()):
        raise SystemExit(2)


if __name__ == '__main__':
    main()
