"""Optional build tool; no Python dependency at runtime.
Usage: node --input-type=module -e 'import {AIRPORT_RECORDS} from "./airport-catalog.mjs"; console.log(JSON.stringify(AIRPORT_RECORDS))' > airports.json
python scripts/build-airport-landmass.py airports.json /path/to/naturalearth_lowres.shp
Requires pyogrio, shapely and geopandas. Natural Earth data is public domain.
"""
import json
import sys
from pathlib import Path
import pyogrio
import shapely
from shapely.geometry import Point
from shapely.ops import unary_union
from shapely.strtree import STRtree

rows = json.loads(Path(sys.argv[1]).read_text())
frame = pyogrio.read_dataframe(sys.argv[2]).to_crs('EPSG:4326')
land = unary_union([shapely.make_valid(g) for g in frame.geometry if g is not None])
polys = [p for p in getattr(land, 'geoms', [land]) if p.geom_type == 'Polygon']
polys.sort(key=lambda p: (-p.area, p.bounds))
tree = STRtree(polys)
groups = {}
for r in rows:
    if len(r) < 7 or not all(isinstance(x, (int, float)) for x in r[5:7]):
        continue
    hits = tree.query(Point(r[6], r[5]), predicate='within')
    if len(hits) == 1:
        groups.setdefault(str(int(hits[0])), []).append(r[0])
header = '''// Approximate land polygon components, derived offline from Natural Earth 1:110m
// admin-0 land polygons (public domain), dissolved across country borders.
// Airport coordinates: bundled OurAirports catalog. Not a road or rail network.
// Coastal/small-island airports not covered by a polygon remain unknown.
// https://www.naturalearthdata.com/about/terms-of-use/
'''
Path('airport-landmass.mjs').write_text(header + 'const groups=' + json.dumps(list(groups.values()), separators=(',', ':')) + ';\nexport const airportLandmass = Object.freeze(Object.fromEntries(groups.flatMap((codes,id)=>codes.map(code=>[code,id]))));\n')
