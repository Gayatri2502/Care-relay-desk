"""Step 3: turns the raw roads into web/care/data/roads.json. The page works out each drive
from it, from any exact point near the clinics. Run it after build.py.

    pip install shapely
    python3 scripts/real-map/roads.py raw/

It keeps the junctions, and between two of them one stretch of road: its length, its time at
the plain speeds in SPEEDS, and its shape. All positions are metres east and north of the
middle of Satara. Nothing about a patient is in this file.
"""

import json
import math
import sys
from pathlib import Path

from shapely.geometry import LineString

HERE = Path(__file__).parent
RAW = Path(sys.argv[1])
DATA = HERE.parents[1] / "web" / "care" / "data"
AREA_M = 25_000  # Roads this near to a clinic. A little more than the 20 km that the site covers.
# Kilometres an hour, with no traffic. Low on purpose: a late answer is worse than a long one.
SPEEDS = {"motorway": 60, "trunk": 40, "primary": 38, "secondary": 34, "tertiary": 28, "unclassified": 22,
          "road": 18, "residential": 18, "service": 12, "living_street": 10}


def read(name):
    return json.loads((RAW / f"{name}.json").read_text())


named = [e for e in read("places")["elements"] if e["type"] == "node"]
centre = next(e for e in named if e["id"] == 245641635)
K = math.radians(1) * 6_371_008.8
WIDE = K * math.cos(math.radians(centre["lat"]))
at = lambda p: ((p["lon"] - centre["lon"]) * WIDE, (p["lat"] - centre["lat"]) * K)
clinics = [(c["x"], c["y"]) for c in json.loads((DATA / "clinics.json").read_text())["clinics"]]
near = lambda p: any(math.dist(p, c) <= AREA_M for c in clinics)

# ---- Every step between two road points ----
steps, spots = {}, {}
for way in read("main")["elements"] + read("minor")["elements"]:
    tags = way["tags"]
    if tags.get("access") in ("no", "private") or tags.get("motor_vehicle") == "no":
        continue
    speed = SPEEDS[tags["highway"].removesuffix("_link")]
    oneway = tags.get("oneway") == "yes" or tags["highway"] == "motorway" or tags.get("junction") == "roundabout"
    points = [at(p) for p in way["geometry"]]
    spots.update(zip(way["nodes"], points))
    for a, b in zip(way["nodes"], way["nodes"][1:]):
        if a != b and (near(spots[a]) or near(spots[b])):
            steps.setdefault(a, {})[b] = steps.setdefault(b, {})[a] = (speed, a if oneway else None)

# ---- Keep only the part that joins up with the first clinic ----
start = min(steps, key=lambda n: math.dist(spots[n], clinics[0]))
joined, todo = {start}, [start]
while todo:
    for other in steps[todo.pop()]:
        if other not in joined:
            joined.add(other)
            todo.append(other)

# ---- One stretch from junction to junction ----
corner = {n for n in joined if len(steps[n]) != 2 or len({(s, bool(o)) for s, o in steps[n].values()}) > 1}
corner |= {min(joined, key=lambda n: math.dist(spots[n], c)) for c in clinics}
ids = {n: i for i, n in enumerate(sorted(corner, key=lambda n: (round(spots[n][1] / 500), spots[n][0])))}
stretches, seen = [], set()
for a in ids:
    for first in steps[a]:
        if (a, first) in seen:
            continue
        path, last, node = [a, first], a, first
        while node not in corner:
            last, node = node, next(n for n in steps[node] if n != last)
            path.append(node)
        seen |= {(path[0], path[1]), (path[-1], path[-2])}
        if a == node:
            continue  # A loop back to the same corner is never on the way.
        speed, oneway = steps[a][first]
        if oneway is not None and oneway != a:
            path.reverse()
        line = LineString([spots[n] for n in path])
        shape = [(round(x), round(y)) for x, y in line.simplify(9).coords[1:-1]]
        x, y = (round(v) for v in spots[path[0]])
        moves = []
        for px, py in shape:
            moves += [px - x, py - y]
            x, y = px, py
        stretches.append([ids[path[0]], ids[path[-1]], round(line.length), round(line.length / speed * 3.6), int(oneway is not None), *moves])

xs, ys = ([round(spots[n][axis]) for n in ids] for axis in (0, 1))
steps_of = lambda values: [b - a for a, b in zip([0, *values], values)]
places = sorted({(e["tags"].get("name:en") or e["tags"]["name"], *(round(v) for v in at(e))) for e in named if near(at(e))})
result = {
    "note": "Roads near the demo clinics, from OpenStreetMap. Metres east and north of the middle of Satara. x and y are the junctions, each as the step from the one before. A stretch is: from, to, metres, seconds, one way, then the steps between its bends.",
    "credit": "© OpenStreetMap contributors",
    "licence": "Open Database License 1.0, https://www.openstreetmap.org/copyright",
    "map_date": read("main")["osm3s"]["timestamp_osm_base"][:10],
    "middle": {"lat": centre["lat"], "lon": centre["lon"], "metres_per_lat": round(K, 2), "metres_per_lon": round(WIDE, 2)},
    "area_m": AREA_M,
    "places": [list(p) for p in places],
    "x": steps_of(xs), "y": steps_of(ys),
    "stretches": stretches,
}
out = DATA / "roads.json"
out.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n")
print(f"{out.name}: {out.stat().st_size // 1024} KB, {len(ids)} junctions, {len(stretches)} stretches, {len(places)} named places")
