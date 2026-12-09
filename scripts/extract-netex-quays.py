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
    yield from extract_roots([(ET.parse(stream).getroot(), source)])

def extract_roots(documents):
    root = ET.Element('Archive')
    sources = {}
    for document, source in documents:
        root.append(document)
        for node in document.iter():
            if local(node.tag) == 'Quay':
                sources[node] = source
    assignments = {}
    stopplace_assignments = {}
    stopplace_quays = {}
    for place in root.iter():
        if local(place.tag) == 'StopPlace' and place.get('id'):
            members = stopplace_quays.setdefault(place.get('id'), set())
            members.update(q.get('id') for q in place.iter() if local(q.tag) == 'Quay' and q.get('id'))
            quays = child(place, 'quays')
            if quays is not None:
                members.update(q.get('ref') for q in quays if local(q.tag) == 'QuayRef' and q.get('ref'))
    quay_places = {}
    for place, ids in stopplace_quays.items():
        for ident in ids:
            quay_places.setdefault(ident, set()).add(place)
    for node in root.iter():
        if local(node.tag) != 'PassengerStopAssignment':
            continue
        stop = child(node, 'ScheduledStopPointRef')
        quay_ref = child(node, 'QuayRef')
        place_ref = child(node, 'StopPlaceRef')
        if stop is None or not stop.get('ref'):
            continue
        if quay_ref is not None and quay_ref.get('ref'):
            assignments.setdefault(quay_ref.get('ref'), set()).add(stop.get('ref'))
        if place_ref is not None and place_ref.get('ref'):
            stopplace_assignments.setdefault(place_ref.get('ref'), set()).add(stop.get('ref'))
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
        parent_places = quay_places.get(quay.get('id'), set())
        assigned_places = [p for p in parent_places if p in stopplace_assignments]
        exact_place_refs = set()
        for place in assigned_places:
            if len(stopplace_quays[place]) == 1:
                exact_place_refs.update(stopplace_assignments[place])
        yield dict(id=quay.get('id'), name=value(quay,'Name'), publicCode=value(quay,'PublicCode'),
                   lat=lat, lon=lon, source=sources[quay], pedestrianAccessConfirmed=False,
                   scheduledStopPointRefs=sorted(set(assignments.get(quay.get('id'), set())) | exact_place_refs),
                   assignedStopPlaceRefs=sorted(assigned_places),
                   ambiguousStopPlaceRefs=sorted(p for p in assigned_places if len(stopplace_quays[p]) != 1))

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive')
    args = parser.parse_args()
    rows = []
    if zipfile.is_zipfile(args.archive):
        with zipfile.ZipFile(args.archive) as z:
            documents = []
            for name in z.namelist():
                if name.lower().endswith('.xml'):
                    with z.open(name) as stream:
                        documents.append((ET.parse(stream).getroot(), name))
            rows.extend(extract_roots(documents))
    else:
        with open(args.archive, 'rb') as stream:
            rows.extend(extract(stream, args.archive))
    print(json.dumps(rows, ensure_ascii=False, indent=2))

if __name__ == '__main__':
    main()
