"""Extract occupied route numbers, not preset routes. Source: OSM, ODbL 1.0.

pip install osmium
python tools/prepare-route-registry.py Moscow.osm.pbf
Only Moscow's city network is included, excluding proposed/disused routes.
"""
import json
from pathlib import Path
import sys
import osmium

db = osmium.FileProcessor(sys.argv[1], osmium.osm.RELATION)
numbers = set()
for relation in db.with_filter(osmium.filter.KeyFilter('route', 'route_master')):
    tags = relation.tags
    mode = tags.get('route', tags.get('route_master'))
    if mode not in ('bus', 'tram', 'trolleybus', 'share_taxi'):
        continue
    if tags.get('network') != 'Московский транспорт':
        continue
    if tags.get('state') in ('proposed', 'disused', 'abandoned'):
        continue
    for ref in tags.get('ref', '').split(';'):
        ref = ref.strip().lower()
        if ref:
            numbers.add(ref)

output = {
    'source': 'OpenStreetMap, network=Московский транспорт',
    'url': 'https://download.bbbike.org/osm/bbbike/Moscow/',
    'date': db.header.get('osmosis_replication_timestamp')[:10],
    'license': 'ODbL-1.0',
    'numbers': sorted(numbers),
}
path = Path('src/data/occupied-routes.json')
path.write_text(json.dumps(output, ensure_ascii=False, indent=2) + '\n')
print(f'{len(numbers)} occupied route refs saved to {path}')