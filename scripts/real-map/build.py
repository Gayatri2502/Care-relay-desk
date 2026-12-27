"""Step 2: turns the raw files into web/care/data/satara.json, the map of the care site. It
also puts the clinic positions into web/care/data/clinics.json. Step 3, roads.py, makes the
roads that the page works out each drive from.

    pip install shapely
    python3 scripts/real-map/build.py raw/

It keeps each hospital's name and position as OpenStreetMap has them.
Nothing here says whether a hospital is open, has a slot or takes urgent patients.
"""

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
NEAR_M = 40_000  # Hospitals this near to a clinic: 20 km around any place that is 20 km from one.
CENTRE = 245641635  # The OpenStreetMap node of Satara, the district town.
# The demo's four clinics are invented. They stand at these actual road points, chosen so that
# the plan's worked example is true on actual roads: the nearest clinic is too far by road.
CLINICS = {  # OpenStreetMap road node, where it is
    "A": (8011828668, "Vanwaswadi"),
    "B": (8009044809, "North of Satara"),
    "C": (7999408204, "Koregaon road"),
    "D": (11805586728, "East of Koregaon"),
}


def read(name):
    return json.loads((RAW / f"{name}.json").read_text())


def metres(a, b):
    lat1, lat2 = math.radians(a[0]), math.radians(b[0])
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    return 2 * 6_371_008.8 * math.asin(math.sqrt(h))


nodes = {e["id"]: e for e in read("places")["elements"]}
centre = nodes[CENTRE]
K = math.radians(1) * 6371.0088


def km(lat, lon):
    """Kilometres east and north of the district town."""
    return (lon - centre["lon"]) * K * math.cos(math.radians(centre["lat"])), (lat - centre["lat"]) * K


def english(tags):
    return tags.get("name:en") or tags["name"]


def line(geometry):
    return [km(p["lat"], p["lon"]) for p in geometry if p]


main, minor = read("main"), read("minor")
spots = {node: (p["lat"], p["lon"]) for way in main["elements"] + minor["elements"] for node, p in zip(way["nodes"], way["geometry"])}
clinics = {name: km(*spots[node]) for name, (node, _) in CLINICS.items()}


# ---- Hospitals ----
hospitals = []
for e in read("hospitals")["elements"]:
    at = (e.get("lat") or e["center"]["lat"], e.get("lon") or e["center"]["lon"])
    name = re.sub(r"\s+", " ", re.sub(r"\s*[\[(]\s*Satara\s*[\])]|,?\s*Satara$", "", english(e["tags"]))).strip(" ,-")
    # The same name twice within 500 m is one hospital that was mapped twice.
    if any(name.lower() == h["name"].lower() and metres(at, h["at"]) < 500 for h in hospitals):
        continue
    hospitals.append({"name": name, "at": at, "osm": f"{e['type']}/{e['id']}", "edited": e["timestamp"][:10]})

hospitals = [h for h in hospitals if min(math.dist(km(*h["at"]), at) for at in clinics.values()) * 1000 <= NEAR_M]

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
    return {"id": h["osm"], "name": h["name"], "x": round(x, 3), "y": round(y, 3), "edited": h["edited"]}


result = {
    "note": "Real places from OpenStreetMap. It does not say whether a hospital is open, has a slot or takes urgent patients.",
    "source": "OpenStreetMap",
    "credit": "© OpenStreetMap contributors",
    "licence": "Open Database License 1.0, https://www.openstreetmap.org/copyright",
    "map_date": main["osm3s"]["timestamp_osm_base"][:10],
    "district": "Satara, Maharashtra",
    "towns": towns,
    "shapes": shapes,
    "hospitals": [published(h) for h in hospitals],
}
OUT.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n")
demo = json.loads((DATA / "clinics.json").read_text())
for clinic in demo["clinics"]:
    x, y = clinics[clinic["id"]]
    clinic.update({"place": CLINICS[clinic["id"]][1], "x": round(x * 1000), "y": round(y * 1000)})
(DATA / "clinics.json").write_text(json.dumps(demo, ensure_ascii=False, indent=2) + "\n")
print(f"{OUT.name}: {OUT.stat().st_size // 1024} KB, {len(hospitals)} hospitals")
print({name: len(text) // 1024 for name, text in shapes.items()}, "KB")
