#!/usr/bin/env python3
"""Regression tests for PAN realtime dataset-to-static-archive aliases."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'scripts' / 'pair_pan_gtfs_realtime.py'
spec = importlib.util.spec_from_file_location('pair_pan_gtfs_realtime', SCRIPT)
pairing = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pairing)

NAOLIB = '685d9000ec5a7481ab634360'
ALEOP = '632b2c56696ec36c7f4811c8'
EXPECTED_ALEOP = {
    'pdl-aleop-sarthe',
    'pdl-aleop-vendee',
    'pdl-aleop-ler',
    'pdl-aleop-mayenne',
    'pdl-aleop-loire-atlantique',
    'pdl-aleop-maine-et-loire',
}

manifest = {
    'naolib-nantes': {'file': 'naolib-nantes.zip'},
    **{key: {'file': key + '.zip'} for key in EXPECTED_ALEOP},
    'unrelated': {'file': 'unrelated.zip'},
}

static_by_dataset = {}
pairing.add_dataset_aliases(static_by_dataset, manifest)
assert [key for key, _ in static_by_dataset[NAOLIB]] == ['naolib-nantes']
assert {key for key, _ in static_by_dataset[ALEOP]} == EXPECTED_ALEOP

# Applying aliases a second time must not duplicate a static archive.
pairing.add_dataset_aliases(static_by_dataset, manifest)
assert len(static_by_dataset[NAOLIB]) == 1
assert len(static_by_dataset[ALEOP]) == len(EXPECTED_ALEOP)

# Missing manifest entries are ignored rather than fabricated.
partial = {}
pairing.add_dataset_aliases(partial, {'naolib-nantes': manifest['naolib-nantes']})
assert [key for key, _ in partial[NAOLIB]] == ['naolib-nantes']
assert partial[ALEOP] == []

print('PAN realtime dataset alias tests: OK')
