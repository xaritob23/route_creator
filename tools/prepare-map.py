"""Build the local Moscow map from OpenStreetMap (ODbL 1.0).

pip install osmium shapely networkx
curl -O https://download.bbbike.org/osm/bbbike/Moscow/Moscow.osm.pbf
python tools/prepare-map.py Moscow.osm.pbf /tmp/moscow-new.bin

Geometry uses local metres relative to 37.62 E, 55.75 N. Network nodes are
identified by OSM references, not proximity: overpasses are not junctions.
"""

from collections import defaultdict, Counter
import gzip
import json
import math
from pathlib import Path
from struct import pack
import sys

import networkx as nx
import osmium
from shapely.geometry import LineString, Polygon
from shapely.ops import linemerge


def project(location):
    return round((location.lon - 37.62) * 62790), round((55.75 - location.lat) * 111340)


def var(buf, n):
    while n >= 128:
        buf.append((n & 127) | 128)
        n >>= 7
    buf.append(n)


def encode(buf, points):
    var(buf, len(points))
    px = py = 0
    for x, y in points:
        dx, dy = x - px, y - py
        var(buf, (dx << 1) ^ (dx >> 31))
        var(buf, (dy << 1) ^ (dy >> 31))
        px, py = x, y


def simplify(points, tolerance):
    if len(points) <= 4 or len(points) == 5 and points[0] == points[-1]:
        return points
    line = LineString(points).simplify(tolerance, preserve_topology=False)
    return [(round(x), round(y)) for x, y in line.coords]


# The basemap is grouped by paint layer and spatial chunk for viewport culling.
chunks = {}


def draw(layer, points, tolerance=0):
    if tolerance:
        points = simplify(points, tolerance)
    if len(points) < 2:
        return
    xs, ys = zip(*points)
    x, y, right, bottom = min(xs), min(ys), max(xs), max(ys)
    large = right - x > 750 or bottom - y > 750
    key = (layer, None, None) if large else (layer, x // 640, y // 640)
    if key not in chunks:
        chunks[key] = [[x, y, right, bottom], bytearray()]
    bounds, data = chunks[key]
    bounds[:] = min(x, bounds[0]), min(y, bounds[1]), max(right, bounds[2]), max(bottom, bounds[3])
    encode(data, points)


def area_layer(t):
    if 'building' in t and t.get('building') not in ('no', 'roof', 'construction'):
        return 8 if t.get('building') in ('church', 'cathedral', 'museum', 'theatre') else 7
    land, nature, leisure = t.get('landuse'), t.get('natural'), t.get('leisure')
    if nature == 'water' or t.get('waterway') == 'riverbank':
        return 5
    if leisure in ('garden', 'park', 'nature_reserve') or land in ('recreation_ground', 'village_green', 'cemetery'):
        return 1
    if nature in ('wood', 'scrub') or land == 'forest':
        return 2
    if land in ('grass', 'meadow', 'flowerbed') or nature in ('grassland', 'shrubbery') or leisure in ('pitch', 'playground'):
        return 3
    if t.get('area:highway') == 'pedestrian' or t.get('highway') == 'pedestrian' or t.get('place') == 'square':
        return 4
    if t.get('historic') in ('castle', 'fort') or land in ('railway', 'industrial'):
        return 0


def read_area(area):
    layer = area_layer(area.tags)
    if layer is None:
        return
    for outer in area.outer_rings():
        ring = [project(n.location) for n in outer]
        if len(ring) < 4:
            continue
        x, y = ring[0]
        central = abs(x) < 5100 and abs(y) < 5000
        size = abs(sum(x * b - y * a for (x, y), (a, b) in zip(ring, ring[1:]))) / 2
        if size < (38 if central else 180 if layer == 7 else 370):
            continue
        if layer in (1, 2) and size > 9000 and area.tags.get('name'):
            cx, cy = Polygon(ring).representative_point().coords[0]
            parks.append([round(cx), round(cy), area.tags['name'], round(math.sqrt(size))])
        tol = 1 if central else 2.8 if layer in (7, 8) else 4
        draw(layer, ring, tol)
        if layer in (1, 2, 5, 7, 8):
            for inner in area.inner_rings(outer):
                hole = [project(n.location) for n in inner]
                draw(layer, hole, tol)


classes = {
    'service': 0, 'unclassified': 1, 'residential': 1, 'living_street': 1,
    'tertiary': 2, 'busway': 2, 'secondary': 3, 'primary': 4, 'trunk': 5, 'motorway': 5,
}
denied = {'private', 'no', 'customers', 'permit', 'delivery', 'agricultural', 'forestry'}
ways = []
intersections = Counter()
stops, streets = {}, defaultdict(list)
platform_candidates = []
metro, districts, parks = [], [], []
names = {'': 0}


def read_way(w):
    t = w.tags
    rail = t.get('railway')
    highway = t.get('highway', '')
    river = t.get('waterway')
    tram = rail == 'tram' and t.get('service') != 'yard'
    name = t.get('name', '')
    kind = 6 if tram else classes.get(highway.removesuffix('_link'))
    tunnel = t.get('tunnel', 'no') != 'no'
    if kind is None and not (rail == 'rail' or highway in ('pedestrian', 'footway', 'path', 'cycleway')
                             or river in ('river', 'canal') or t.get('historic') == 'citywalls'):
        return
    if t.get('area') == 'yes' or t.get('indoor') == 'yes' or (kind is None and tunnel):
        return
    if highway in ('footway', 'path', 'cycleway') and t.get('footway') in ('sidewalk', 'crossing'):
        return
    points = [project(n.location) for n in w.nodes if n.location.valid()]
    if len(points) < 2 or len(points) != len(w.nodes):
        return
    x, y = points[0]
    central = abs(x) < 5400 and abs(y) < 5300
    if kind is None:
        if rail == 'rail' and 'service' not in t:
            draw(11, points, 2.2)
        elif highway == 'pedestrian':
            draw(10, points, 1)
            if name:
                streets[(1, name)].append(points)
        elif highway and central and (len(points) > 3 or math.dist(points[0], points[-1]) > 24):
            draw(9, points, 2)
        elif river in ('river', 'canal') and name:
            streets[(7, name)].append(points)
        elif t.get('historic') == 'citywalls':
            draw(12, points, 1)
        return
    refs = [n.ref for n in w.nodes]
    bus = t.get('bus', t.get('psv', t.get('motor_vehicle', t.get('vehicle', t.get('access')))))
    if not tram and (bus in denied or kind == 0 and bus not in ('designated', 'yes') and not name and not any((False, r) in stops for r in refs)):
        if central or name or len(points) > 7:
            draw(6, points, 1.8)
        return
    if kind == 0 and t.get('service') in ('driveway', 'parking_aisle', 'drive-through'):
        draw(6, points, 1.8)
        return
    if name and kind < 6 and not highway.endswith('_link'):
        streets[(kind, name)].append(points)
    direction = t.get('oneway:bus', t.get('oneway:psv', t.get('oneway')))
    if direction == '-1':
        refs.reverse()
        points.reverse()
    one = direction in ('yes', '1', 'true', '-1') or (direction is None and (t.get('junction') == 'roundabout' or highway == 'motorway'))
    bridge = t.get('bridge', 'no') != 'no'
    flags = kind | (8 if highway.endswith('_link') else 0) | (16 if bridge else 0) | (32 if tunnel else 0) | (64 if one else 0)
    intersections.update((tram, ref) for ref in refs)
    ways.append((flags, names.setdefault(name, len(names)), refs, points))


def read_node(n):
    t = n.tags
    name = t.get('name')
    if not name:
        return
    x, y = project(n.location)
    if t.get('station') == 'subway':
        metro.append([x, y, name, t.get('colour', 'red')])
    if t.get('place') in ('suburb', 'town'):
        districts.append([x, y, name])
    tram = t.get('railway') == 'tram_stop' or t.get('tram') == 'yes'
    if (t.get('highway') == 'bus_stop' or t.get('public_transport') == 'platform' or t.get('railway') == 'tram_stop'):
        if tram:
            platform_candidates.append((True, n.id, x, y, ' '.join(name.split())))
        if not tram or t.get('bus') == 'yes' or t.get('trolleybus') == 'yes':
            platform_candidates.append((False, n.id, x, y, ' '.join(name.split())))
    if t.get('public_transport') == 'stop_position' or (tram and t.get('railway') == 'tram_stop'):
        if tram:
            stops[(True, n.id)] = (x, y, ' '.join(name.split()))
        if t.get('bus') == 'yes' or t.get('trolleybus') == 'yes':
            stops[(False, n.id)] = (x, y, ' '.join(name.split()))


def street_labels():
    labels = []
    for (kind, name), lines in streets.items():
        if not name or len(name) > 65:
            continue
        merged = linemerge(lines)
        for line in getattr(merged, 'geoms', [merged]):
            length = line.length
            if length < 60:
                continue
            count = 1 + int(length // (500 if kind < 7 else 740))
            for i in range(count):
                d = length * (i + 0.5) / count
                p = line.interpolate(d)
                step = min(115, d, length - d)
                a, b = line.interpolate(d - step), line.interpolate(d + step)
                if a.distance(b) < step * 1.8:
                    continue
                angle = (round(math.degrees(math.atan2(b.y - a.y, b.x - a.x))) + 90) % 180 - 90
                labels.append([kind, names.setdefault(name, len(names)), round(p.x), round(p.y), angle, round(length)])
    return sorted(labels, key=lambda l: (-l[0], -l[-1]))


def network():
    nodes, segments = {}, []
    graph = nx.DiGraph()
    for flags, name, refs, pts in ways:
        tram = flags & 7 == 6
        start = 0
        u = nodes.setdefault((tram, refs[0]), len(nodes))
        for i in range(1, len(refs)):
            key = (tram, refs[i])
            if i != len(refs) - 1 and intersections[key] == 1 and key not in stops:
                continue
            v = nodes.setdefault(key, len(nodes))
            shape = simplify(pts[start:i + 1], 0.9)
            graph.add_edge(u, v)
            if not flags & 64:
                graph.add_edge(v, u)
            segments.append((u, v, name, flags, shape))
            start, u = i, v
    components = sorted(nx.strongly_connected_components(graph), key=len, reverse=True)
    print('Connected networks', [len(c) for c in components[:12]])
    usable = set.union(*(c for c in components if len(c) > 60))
    # Platforms in opposite directions are alternatives at the same named stop.
    by_name = defaultdict(list)
    for key, (x, y, name) in stops.items():
        if key not in nodes or nodes[key] not in usable:
            continue
        tram, ref = key
        groups = by_name[(tram, name)]
        group = next((g for g in groups if math.hypot(g[0] - x, g[1] - y) <= 210), None)
        if not group:
            group = [x, y, ('t' if tram else 's') + str(ref), name, []]
            groups.append(group)
        group[4].append(nodes[key])
    # Platform-only stops are often beside (rather than on) the OSM way.
    # Attach them to a nearby usable vertex of the correct network, never to
    # the opposite mode. Prefer actual stop_position data where already mapped.
    vertices = {}
    for flags, _, refs, pts in ways:
        mode = flags & 7 == 6
        for ref, point in zip(refs, pts):
            node = nodes.get((mode, ref))
            if node is not None and node in usable:
                vertices[node] = (mode, *point)
    cells = defaultdict(list)
    for node, (mode, x, y) in vertices.items():
        cells[(mode, x // 120, y // 120)].append((node, x, y))
    added = 0
    for mode, ref, x, y, name in platform_candidates:
        groups = by_name[(mode, name)]
        if any(math.hypot(g[0] - x, g[1] - y) < 45 for g in groups):
            continue
        options = [item for cx in range(x // 120 - 1, x // 120 + 2)
                   for cy in range(y // 120 - 1, y // 120 + 2)
                   for item in cells.get((mode, cx, cy), ())]
        if not options:
            continue
        node, nx_, ny_ = min(options, key=lambda item: (item[1] - x)**2 + (item[2] - y)**2)
        if math.hypot(nx_ - x, ny_ - y) > 120:
            continue
        group = next((g for g in groups if math.hypot(g[0] - x, g[1] - y) <= 210), None)
        if not group:
            group = [x, y, ('t' if mode else 's') + str(ref), name, []]
            groups.append(group)
        if node not in group[4]:
            group[4].append(node)
            added += 1
    print('Additional platform-only candidates', added)
    stations = [g for groups in by_name.values() for g in groups]
    print('Stations', len(stations), 'tram', sum(s[2][0] == 't' for s in stations), 'platforms', sum(len(s[4]) for s in stations))
    road_data = bytearray(pack('<II', len(nodes), len(segments)))
    for u, v, name, flags, points in segments:
        if u not in usable or v not in usable:
            flags |= 128
        road_data.extend(pack('<IIHB', u, v, name, flags))
        encode(road_data, points)
    print('Roads', len(nodes), 'vertices', len(segments), 'edges', len(road_data), 'bytes')
    return road_data, stations


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit('Usage: python tools/prepare-map.py INPUT.osm.pbf OUTPUT.bin (do not overwrite the legacy map)')
    if Path(sys.argv[2]).resolve() == Path('src/data/moscow.bin').resolve():
        raise SystemExit('Do not overwrite the legacy map: build separately, then merge with tools/merge-map.py')
    db = osmium.FileProcessor(sys.argv[1]).with_areas().with_filter(osmium.filter.KeyFilter(
        'highway', 'railway', 'public_transport', 'place', 'leisure', 'landuse', 'natural', 'building', 'waterway', 'historic', 'area:highway'
    ))
    for obj in db:
        if obj.is_node():
            read_node(obj)
        elif obj.is_way():
            read_way(obj)
        elif obj.is_area():
            read_area(obj)
    print('Read', len(ways), 'ways,', len(chunks), 'basemap chunks,', len(stops), 'stop positions')
    graph_data, stations = network()
    labels = street_labels()
    info = json.dumps({
        'copyright': 'Map data (c) OpenStreetMap contributors. ODbL 1.0 https://openstreetmap.org/copyright',
        'source': db.header.get('generator'), 'date': db.header.get('osmosis_replication_timestamp'),
        'coordBits': 32, 'metro': metro, 'districts': sorted(districts, key=lambda p: p[2]), 'stops': stations,
        'parks': sorted(parks, key=lambda p: -p[3]), 'labels': labels, 'names': list(names),
    }, separators=(',', ':'), ensure_ascii=False).encode()
    path = Path(sys.argv[2])
    with gzip.open(path, 'wb', compresslevel=8) as output:
        output.write(pack('<I', len(info)))
        output.write(info)
        output.write(graph_data)
        output.write(pack('<I', len(chunks)))
        sizes = Counter()
        for (layer, *_), (bounds, data) in sorted(chunks.items(), key=lambda item: item[0][0]):
            output.write(pack('<BiiiiI', layer, *bounds, len(data)))
            output.write(data)
            sizes[layer] += len(data)
    print('Layer sizes:', sizes)
    print('Map database', path.stat().st_size, 'bytes')