"""Extract explicit quay coordinates and identifiers from a local NeTEx ZIP or XML."""
import argparse
import json
import math
import zipfile
import xml.etree.ElementTree as ET

def local(tag):
    return tag.rsplit('}', 1)[-1]

def child(element, name):
    return next((x for x in element if local(x.tag) == name), None)

def value(element, name):
    x = child(element, name)
    return (x.text or '').strip() if x is not None else ''

def extract(stream, source):
    root = ET.parse(stream).getroot()
    assignments = {}
    for node in root.iter():
        if local(node.tag) != 'PassengerStopAssignment':
            continue
        stop = child(node, 'ScheduledStopPointRef')
        quay_ref = child(node, 'QuayRef')
        if stop is not None and quay_ref is not None and stop.get('ref') and quay_ref.get('ref'):
            assignments.setdefault(quay_ref.get('ref'), set()).add(stop.get('ref'))
    for quay in root.iter():
        if local(quay.tag) != 'Quay' or not quay.get('id'):
            continue
        centroid = child(quay, 'Centroid')
        location = child(centroid, 'Location') if centroid is not None else None
        if location is None:
            continue
        try:
            lat, lon = float(value(location, 'Latitude')), float(value(location, 'Longitude'))
        except ValueError:
            continue
        if not (math.isfinite(lat) and math.isfinite(lon) and -90 <= lat <= 90 and -180 <= lon <= 180):
            continue
        yield dict(id=quay.get('id'), name=value(quay,'Name'), publicCode=value(quay,'PublicCode'),
                   lat=lat, lon=lon, source=source, pedestrianAccessConfirmed=False,
                   scheduledStopPointRefs=sorted(assignments.get(quay.get('id'), set())))

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive')
    args = parser.parse_args()
    rows = []
    if zipfile.is_zipfile(args.archive):
        with zipfile.ZipFile(args.archive) as z:
            for name in z.namelist():
                if name.lower().endswith('.xml'):
                    with z.open(name) as stream:
                        rows.extend(extract(stream, name))
    else:
        with open(args.archive, 'rb') as stream:
            rows.extend(extract(stream, args.archive))
    print(json.dumps(rows, ensure_ascii=False, indent=2))

if __name__ == '__main__':
    main()
