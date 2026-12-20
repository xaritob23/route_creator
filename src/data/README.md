## Moscow basemap and transport graph

`moscow.bin` is derived from map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The database is available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The original OSM PBF extract is provided by [BBBike](https://download.bbbike.org/osm/bbbike/Moscow/). Map features, streets, tram tracks and stop positions are extracted together. The database contains no transit schedules or preset routes.

The built-in graph extends the previous Moscow snapshot with a larger BBBike extract provided by the user. It covers southern Butovo and more of New Moscow within that extract; coverage and stop names remain dependent on OSM. The file contains 7,564 grouped stops; some platform-only stops are attached to a nearby usable graph vertex, so their position can be approximate. The expanded format uses 32-bit coordinates, in local metres east and south of (37.62, 55.75). Existing stop, node and edge IDs remain intact, including the storage date used by previously saved Moscow routes and custom stops.

To update the basemap **without breaking existing routes**, keep a backup of the old built-in map and merge, rather than replacing it with a fresh extraction:

```sh
python tools/prepare-map.py Moscow.osm.pbf /tmp/moscow-new.bin
python tools/merge-map.py src/data/moscow.bin /tmp/moscow-new.bin /tmp/moscow-merged.bin
# Verify the merged graph and routes before replacing src/data/moscow.bin.
```

The merger preserves every legacy edge and node index and all old stop IDs. It connects new graph vertices only at unambiguous coincident coordinates of the same transport mode. Ambiguous crossings are kept separate. This is not a turn-by-turn navigation service; changes in OSM may still need manual review.

`occupied-routes.json` is a separate ODbL snapshot of route references for `network=Московский транспорт`, extracted from the BBBike PBF dated 2026-12-05. It is used only for number collision checking, not to instantiate predefined routes. All eligible surface modes are included. Rebuild it with `tools/prepare-route-registry.py`. It is a local reference, not a live official registry; later route changes are not represented.