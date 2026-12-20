"""Append a newer OSM extract to the shipped graph without renumbering legacy IDs.

python tools/merge-map.py old.bin new.bin output.bin
The old nodes/edges, stops, name indices and storage date stay intact. New OSM
vertices at an unambiguous matching coordinate and transport mode join the old
network. A graph update never silently rewrites old edge or platform IDs.
"""
import gzip
import json
import math
import struct
import sys
from collections import defaultdict
from pathlib import Path


def load(path):
    raw = gzip.decompress(Path(path).read_bytes())
    pos = 0
    def read(fmt):
        nonlocal pos
        value = struct.unpack_from(fmt, raw, pos)
        pos += struct.calcsize(fmt)
        return value
    def var():
        nonlocal pos
        n = shift = 0
        while True:
            b = raw[pos]; pos += 1
            n |= (b & 127) << shift
            if b < 128: return n
            shift += 7
    n, = read('<I')
    meta = json.loads(raw[pos:pos+n]); pos += n
    count, edge_count = read('<II')
    edges, coords = [], [None] * count
    for _ in range(edge_count):
        start = pos
        a, b, name, flags = read('<IIHB')
        points_start = pos
        length = var(); x = y = 0
        for i in range(length):
            dx, dy = var(), var()
            x += (dx >> 1) ^ -(dx & 1); y += (dy >> 1) ^ -(dy & 1)
            if i == 0: coords[a] = (x, y)
        coords[b] = (x, y)
        edges.append((a,b,name,flags,raw[points_start:pos],raw[start:pos]))
    chunk_count, = read('<I')
    chunks = []
    for _ in range(chunk_count):
        layer, = read('<B')
        bounds = read('<iiii' if meta.get('coordBits') == 32 else '<hhhh')
        size, = read('<I')
        chunks.append((layer,bounds,raw[pos:pos+size])); pos += size
    assert pos == len(raw)
    return meta, coords, edges, chunks


def main(oldfile, newfile, output):
    old, old_coords, old_edges, old_chunks = load(oldfile)
    new, new_coords, new_edges, new_chunks = load(newfile)
    names = old['names'][:]
    name_ids = {s:i for i,s in enumerate(names)}
    remap_names = []
    for name in new['names']:
        if name not in name_ids:
            if len(names) >= 65536: raise ValueError('Too many road names')
            name_ids[name] = len(names); names.append(name)
        remap_names.append(name_ids[name])
    old_modes = [None] * len(old_coords)
    new_modes = [None] * len(new_coords)
    for a,b,_,flags,*_ in old_edges:
        old_modes[a] = old_modes[b] = (flags & 7) == 6
    for a,b,_,flags,*_ in new_edges:
        new_modes[a] = new_modes[b] = (flags & 7) == 6
    lookup = defaultdict(list)
    for i,p in enumerate(old_coords):
        if p is not None: lookup[(old_modes[i], *p)].append(i)
    remap_nodes = []
    added = 0
    for i,p in enumerate(new_coords):
        found = lookup.get((new_modes[i], *p), []) if p is not None else []
        # Coincident but distinct old vertices can be bridges or crossings.
        if len(found) == 1: remap_nodes.append(found[0])
        else: remap_nodes.append(len(old_coords) + added); added += 1
    result_edges = bytearray()
    for *_, encoded in old_edges: result_edges.extend(encoded)
    for a,b,name,flags,points,_ in new_edges:
        result_edges.extend(struct.pack('<IIHB', remap_nodes[a], remap_nodes[b], remap_names[name], flags))
        result_edges.extend(points)
    all_coords = old_coords + [None] * added
    for i, mapped in enumerate(remap_nodes):
        if mapped >= len(old_coords): all_coords[mapped] = new_coords[i]
    stations = [s[:] for s in old['stops']]
    for s in stations: s[4] = s[4][:]
    def key(name): return ''.join(c for c in name.lower().replace('ё','е') if c not in ' «»"-\t\n')
    index = defaultdict(list)
    for s in stations: index[(s[2][0], key(s[3]), s[0]//210, s[1]//210)].append(s)
    by_id = {s[2]:s for s in stations}
    def candidates(s):
        return [v for x in range(s[0]//210-1,s[0]//210+2) for y in range(s[1]//210-1,s[1]//210+2)
                for v in index[(s[2][0],key(s[3]),x,y)] if math.hypot(v[0]-s[0],v[1]-s[1]) <= 210]
    for s in new['stops']:
        if s[2] in by_id:
            target = by_id[s[2]]
        else:
            near = candidates(s)
            target = min(near, key=lambda v: math.hypot(v[0]-s[0],v[1]-s[1])) if near else None
        mapped = [remap_nodes[n] for n in s[4]]
        if target is None:
            target = [s[0],s[1],s[2],s[3],[]]
            stations.append(target); by_id[s[2]] = target
            index[(s[2][0], key(s[3]), s[0]//210, s[1]//210)].append(target)
        for n in mapped:
            p = all_coords[n]
            if p is None or any(all_coords[o] and math.dist(p, all_coords[o]) < 12 for o in target[4]): continue
            target[4].append(n)
    meta = dict(old)
    meta.update(coordBits=32, sourceDate=new.get('date'), names=names, stops=stations,
                metro=new['metro'], districts=new['districts'], parks=new['parks'],
                labels=[[l[0], remap_names[l[1]], *l[2:]] for l in new['labels']])
    info = json.dumps(meta,separators=(',', ':'),ensure_ascii=False).encode()
    with gzip.open(output,'wb',compresslevel=8) as f:
        f.write(struct.pack('<I',len(info))); f.write(info)
        f.write(struct.pack('<II',len(all_coords),len(old_edges)+len(new_edges))); f.write(result_edges)
        f.write(struct.pack('<I',len(new_chunks)))
        for layer,bounds,data in new_chunks:
            f.write(struct.pack('<BiiiiI',layer,*bounds,len(data))); f.write(data)
    print('Legacy nodes/edges/stops:', len(old_coords),len(old_edges),len(old['stops']))
    print('New nodes/edges/stops:', added,len(new_edges),len(stations)-len(old['stops']))
    print('Connected shared coordinates:',len(new_coords)-added,'output bytes:',Path(output).stat().st_size)

if __name__ == '__main__': main(*sys.argv[1:])
