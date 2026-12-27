"""Step 2: makes the files that the site reads, from what fetch.py downloaded.

    pip install pyshp shapely
    python3 scripts/india/build.py raw/

  web/care/data/india/pins/<first two digits>.json    { pin: [lat, lon, post office, district, state, outline] }
  web/care/data/india/hospitals/<lat>_<lon>.json      one file for each square degree
  web/care/data/india/about.json                      dates, counts and credits
"""

import json
import re
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

import shapefile
from shapely import STRtree
from shapely.geometry import Point, shape
from shapely.validation import make_valid

raw, out = Path(sys.argv[1]), Path(__file__).parents[2] / "web/care/data/india"
DEPARTMENTS = json.loads(subprocess.run(["node", "--input-type=module", "-e", "import { DEPARTMENTS } from './web/shared/departments.js'; console.log(JSON.stringify(DEPARTMENTS))"], cwd=Path(__file__).parents[2], capture_output=True, check=True, text=True).stdout)
NOT_FOR_PEOPLE = re.compile(r"veterinar|\b(vet|animals?|pets?|cattle|livestock|pashu\w*)\b", re.I)
PUBLIC = re.compile(r"civil|district|rural|primary health|community health|government|govt|municipal", re.I)  # General, unless the name says more.
NOT_A_HOSPITAL = re.compile(r"blood bank|diagnostic|laborator|\blabs?\b|pharmac|medical stores?\b|chemist", re.I)
STATES = {"Nct Of Delhi": "Delhi", "Orissa": "Odisha", "Pondicherry": "Puducherry", "Uttaranchal": "Uttarakhand"}


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


# PIN codes
pins, areas = defaultdict(dict), []
reader = shapefile.Reader(str(raw / "pins.shp"), encoding="utf-8", encodingErrors="replace")
for item in reader.iterShapeRecords():
    pin = str(item.record["pincode"]).strip()
    if not re.fullmatch(r"[1-9]\d{5}", pin) or not item.shape.points:
        continue
    area = make_valid(shape(item.shape.__geo_interface__))
    areas.append(area)
    middle = area.centroid if area.contains(area.centroid) else area.representative_point()
    parts = [g for g in getattr(area, "geoms", [area]) if g.geom_type == "Polygon"]
    largest = max(parts, key=lambda g: g.area).simplify(0.0015)
    # Whole numbers of 0.0001 degree (11 m), each point as the step from the one before.
    points = [(round(x * 1e4), round(y * 1e4)) for x, y in largest.exterior.coords]
    steps = [n for (x, y), (px, py) in zip(points, [(0, 0), *points]) for n in (x - px, y - py)]
    state = item.record["state"].split(",")[0].strip()
    pins[pin[:2]][pin] = [round(middle.y, 4), round(middle.x, 4), item.record["officename"].strip(), item.record["district"].split(",")[0].strip(), STATES.get(state, state), steps]
for first, items in pins.items():
    write(out / "pins" / f"{first}.json", dict(sorted(items.items())))

# Hospitals
tree, squares, seen, dates = STRtree(areas), defaultdict(list), set(), []
finders = [(item["id"], re.compile(item["map"], re.I)) for item in DEPARTMENTS]
for file in sorted(raw.glob("hospitals_*.json")):
    data = json.loads(file.read_text(encoding="utf-8"))
    dates.append(data["osm3s"]["timestamp_osm_base"][:10])
    for element in data["elements"]:
        tags, key = element["tags"], element["type"][0] + str(element["id"])
        name = re.sub(r"\s+", " ", tags.get("name:en") or tags["name"]).strip()
        words = " ".join([name, tags["name"], tags.get("healthcare:speciality", ""), tags.get("description", "")]).replace("_", " ")
        if key in seen or NOT_FOR_PEOPLE.search(words) or "disused" in tags or (NOT_A_HOSPITAL.search(name) and "hospital" not in name.lower()) or not 2 < len(name) <= 120:
            continue
        lat, lon = (element.get("center") or element)["lat"], (element.get("center") or element)["lon"]
        if not len(tree.query(Point(lon, lat).buffer(0.02), predicate="intersects")):
            continue  # Outside India.
        seen.add(key)
        found = [id_ for id_, finder in finders if finder.search(words)]
        if not found and PUBLIC.search(words):
            found = ["general"]
        phone = re.split(r"[;,/]", tags.get("phone") or tags.get("contact:phone") or "")[0].strip()
        phone = phone if re.fullmatch(r"\+?[\d\s()-]{8,20}", phone) else ""
        squares[int(lat // 1), int(lon // 1)].append([key, name, round(lat, 5), round(lon, 5), found, phone, 1 if tags.get("emergency") == "yes" else 0])
for (lat, lon), items in squares.items():
    write(out / "hospitals" / f"{lat}_{lon}.json", sorted(items))
write(out / "about.json", {
    "map_date": min(dates), "pins": sum(map(len, pins.values())), "hospitals": len(seen), "squares": sorted(f"{a}_{b}" for a, b in squares),
    "credit": "Hospitals © OpenStreetMap contributors, Open Database License 1.0. PIN code areas from DataMeet, CC BY 4.0, 2018.",
})
print(sum(map(len, pins.values())), "PIN codes,", len(seen), "hospitals")
