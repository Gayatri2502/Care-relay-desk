"""Step 2: turns the raw files into web/care/data/satara.json, the map of the care site. It
also puts the starting places, clinic positions and drives into web/care/data/clinics.json.

    pip install shapely
    python3 scripts/real-map/build.py raw/

It keeps each hospital's name and position as OpenStreetMap has them. It adds the straight
distance and the shortest drive over OpenStreetMap roads, at the plain speeds in SPEEDS.
Nothing here says whether a hospital is open, has a slot or takes urgent patients.
"""

import heapq
import json
import math
import re
import sys
from pathlib import Path

from shapely import make_valid
from shapely.geometry import LineString, MultiLineString, Polygon, box
from shapely.ops import linemerge, polygonize, unary_union

RAW = Path(sys.argv[1])
DATA = Path(__file__).parents[2] / "web" / "care" / "data"
OUT = DATA / "satara.json"
LIMIT_M = 20_000
PLACES = [  # OpenStreetMap node, our ID, what it is
    (245641713, "koregaon", "Town in the east"),
    (245641635, "satara", "District town"),
    (912112684, "medha", "Hill village"),
]
START = "satara"
# The demo's four clinics are invented. They stand at these actual road points, chosen so that
# the plan's worked example is true on actual roads: the nearest clinic is too far by road.
CLINICS = {  # OpenStreetMap road node, where it is
    "A": (8011828668, "Vanwaswadi"),
    "B": (8009044809, "North of Satara"),
    "C": (7999408204, "Koregaon road"),
    "D": (11805586728, "East of Koregaon"),
}
# Kilometres an hour, with no traffic. Low on purpose: a late answer is worse than a long one.
SPEEDS = {"motorway": 60, "trunk": 40, "primary": 38, "secondary": 34, "tertiary": 28, "unclassified": 22,
          "road": 18, "residential": 18, "service": 12, "living_street": 10}


def read(name):
    return json.loads((RAW / f"{name}.json").read_text())


def metres(a, b):
    lat1, lat2 = math.radians(a[0]), math.radians(b[0])
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    return 2 * 6_371_008.8 * math.asin(math.sqrt(h))


nodes = {e["id"]: e for e in read("places")["elements"]}
centre = nodes[next(osm for osm, name, _ in PLACES if name == START)]
K = math.radians(1) * 6371.0088


def km(lat, lon):
    """Kilometres east and north of the district town."""
    return (lon - centre["lon"]) * K * math.cos(math.radians(centre["lat"])), (lat - centre["lat"]) * K


def english(tags):
    return tags.get("name:en") or tags["name"]


def line(geometry):
    return [km(p["lat"], p["lon"]) for p in geometry if p]


# ---- Roads as a graph, for the drive times ----
graph, spots = {}, {}
main, minor = read("main"), read("minor")
for way in main["elements"] + minor["elements"]:
    tags = way["tags"]
    if tags.get("access") in ("no", "private") or tags.get("motor_vehicle") == "no":
        continue
    speed = SPEEDS[tags["highway"].removesuffix("_link")]
    oneway = tags.get("oneway") == "yes" or tags["highway"] == "motorway" or tags.get("junction") == "roundabout"
    points = [(p["lat"], p["lon"]) for p in way["geometry"]]
    spots.update(zip(way["nodes"], points))
    for (a, p), (b, q) in zip(zip(way["nodes"], points), list(zip(way["nodes"], points))[1:]):
        length = metres(p, q)
        graph.setdefault(a, []).append((b, length, length / speed * 0.06))
        graph.setdefault(b, [])
        if not oneway:
            graph[b].append((a, length, length / speed * 0.06))


def drive_from(start):
    """Dijkstra: minutes, metres and the step before, for every road point."""
    best, before, queue = {start: (0.0, 0.0)}, {}, [(0.0, 0.0, start)]
    while queue:
        minutes, length, node = heapq.heappop(queue)
        if minutes > best[node][0]:
            continue
        for other, more, time in graph[node]:
            if other not in best or minutes + time < best[other][0]:
                best[other], before[other] = (minutes + time, length + more), node
                heapq.heappush(queue, (minutes + time, length + more, other))
    return best, before


def nearest(point, among):
    return min(among, key=lambda node: (spots[node][0] - point[0]) ** 2 + ((spots[node][1] - point[1]) * 0.953) ** 2)


# ---- Hospitals ----
hospitals = []
for e in read("hospitals")["elements"]:
    at = (e.get("lat") or e["center"]["lat"], e.get("lon") or e["center"]["lon"])
    name = re.sub(r"\s+", " ", re.sub(r"\s*[\[(]\s*Satara\s*[\])]|,?\s*Satara$", "", english(e["tags"]))).strip(" ,-")
    # The same name twice within 500 m is one hospital that was mapped twice.
    if any(name.lower() == h["name"].lower() and metres(at, h["at"]) < 500 for h in hospitals):
        continue
    hospitals.append({"name": name, "at": at, "osm": f"{e['type']}/{e['id']}", "edited": e["timestamp"][:10]})

places = []
clinics = {name: {"x": km(*spots[node])[0], "y": km(*spots[node])[1], "travel_min": {}} for name, (node, _) in CLINICS.items()}
clinic_routes = {}


def road_back(end, before):
    """The road points from the start to this one."""
    path = [spots[end]]
    while end in before:
        end = before[end]
        path.append(spots[end])
    return LineString([km(*p) for p in reversed(path)])


for osm, place, hint in PLACES:
    node = nodes[osm]
    at = (node["lat"], node["lon"])
    x, y = km(*at)
    best, before = drive_from(nearest(at, graph))
    for name, (end, _) in CLINICS.items():
        clinics[name]["travel_min"][place] = math.ceil(best[end][0])
        clinic_routes.setdefault(place, {})[name] = road_back(end, before)
    for h in hospitals:
        straight = metres(at, h["at"])
        if straight > LIMIT_M:
            continue
        end = nearest(h["at"], best)
        gap = metres(h["at"], spots[end])
        entry = {"straight_m": round(straight)}
        if gap < 400:  # Farther from a mapped road than this, the drive is unknown.
            minutes, length = best[end]
            entry |= {"road_m": round(length + gap), "drive_min": math.ceil(minutes + gap / 200)}
            if end in before:
                entry["route"] = road_back(end, before)
        h.setdefault("from", {})[place] = entry
    places.append({"id": place, "name": english(node["tags"]), "hint": hint, "x": round(x, 3), "y": round(y, 3)})
hospitals = [h for h in hospitals if h.get("from")]

# ---- Shapes for drawing ----
FRAME = box(-62, -44, 64, 54)


def draw(shape, tolerance):
    """An SVG path in kilometres, y down."""
    shape = shape.intersection(FRAME).simplify(tolerance)
    text = []
    for part in getattr(shape, "geoms", [shape]):
        if part.is_empty or part.geom_type not in ("LineString", "Polygon"):
            continue
        rings = [part.coords] if part.geom_type == "LineString" else [part.exterior.coords, *(r.coords for r in part.interiors)]
        for ring in rings:
            text.append("M" + "L".join(f"{x:.2f} {-y:.2f}" for x, y in ring))
    return "".join(text)


def lines(elements):
    return linemerge(MultiLineString([line(e["geometry"]) for e in elements if len(e["geometry"]) > 1]))


def areas(name, least_km2):
    shapes = []
    for e in read(name)["elements"]:
        if e["type"] == "way":
            points = line(e["geometry"])
            if len(points) > 3 and points[0] == points[-1]:
                shapes.append(make_valid(Polygon(points)))
            continue
        rings = {"outer": [], "inner": []}
        for member in e.get("members", []):
            if member["type"] == "way" and len(member.get("geometry", [])) > 1:
                rings["inner" if member["role"] == "inner" else "outer"].append(LineString(line(member["geometry"])))
        outer, inner = (unary_union(list(polygonize(unary_union(part)))) if part else Polygon() for part in rings.values())
        shapes.append(outer.difference(inner))
    joined = unary_union(shapes)
    return unary_union([p for p in getattr(joined, "geoms", [joined]) if p.geom_type == "Polygon" and p.area > least_km2])


def kind(*names):
    return [e for e in main["elements"] if e["tags"]["highway"].removesuffix("_link") in names]


shapes = {
    "highway": draw(lines(kind("motorway", "trunk")), 0.03),
    "road": draw(lines(kind("primary", "secondary")), 0.04),
    "lane": draw(lines(kind("tertiary")), 0.07),
    "river": draw(lines(read("rivers")["elements"]), 0.05),
    "lake": draw(areas("lakes", 0.25), 0.06),
    "wood": draw(areas("woods", 0.6), 0.12),
}
towns = [{"name": english(e["tags"]), "x": round(km(e["lat"], e["lon"])[0], 2), "y": round(km(e["lat"], e["lon"])[1], 2)}
         for e in nodes.values() if e["tags"]["place"] in ("city", "town") and english(e["tags"]).isascii()]


def published(h):
    x, y = km(*h["at"])
    seen = {}
    for place, entry in h["from"].items():
        route = entry.pop("route", None)
        seen[place] = entry | ({"route": draw(route, 0.04)} if route else {})
    return {"id": h["osm"], "name": h["name"], "x": round(x, 3), "y": round(y, 3), "edited": h["edited"], "from": seen}


result = {
    "note": "Real places from OpenStreetMap. It does not say whether a hospital is open, has a slot or takes urgent patients.",
    "source": "OpenStreetMap",
    "credit": "© OpenStreetMap contributors",
    "licence": "Open Database License 1.0, https://www.openstreetmap.org/copyright",
    "map_date": main["osm3s"]["timestamp_osm_base"][:10],
    "district": "Satara, Maharashtra",
    "speeds_kmh": SPEEDS,
    "places": sorted(places, key=lambda p: p["id"] != START),
    "towns": towns,
    "shapes": shapes,
    "clinic_routes": {place: {name: draw(route, 0.04) for name, route in routes.items()} for place, routes in clinic_routes.items()},
    "hospitals": [published(h) for h in hospitals],
}
OUT.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n")
demo = json.loads((DATA / "clinics.json").read_text())
demo["areas"] = [{**place, "x": round(place["x"] * 1000), "y": round(place["y"] * 1000)} for place in result["places"]]
for clinic in demo["clinics"]:
    found = clinics[clinic["id"]]
    clinic.update({"place": CLINICS[clinic["id"]][1], "x": round(found["x"] * 1000), "y": round(found["y"] * 1000), "travel_min": found["travel_min"]})
(DATA / "clinics.json").write_text(json.dumps(demo, ensure_ascii=False, indent=2) + "\n")
print(f"{OUT.name}: {OUT.stat().st_size // 1024} KB, {len(hospitals)} hospitals")
for place in result["places"]:
    print(place["id"], sum(place["id"] in h["from"] for h in result["hospitals"]), "within 20 km")
print({name: len(text) // 1024 for name, text in shapes.items()}, "KB")
