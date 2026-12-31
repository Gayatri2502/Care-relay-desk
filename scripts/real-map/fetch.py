"""Step 1: downloads real map data around Satara, Maharashtra, from OpenStreetMap.

    python3 scripts/real-map/fetch.py raw/      (raw/ is any empty folder)

Data: © OpenStreetMap contributors, Open Database License 1.0,
https://www.openstreetmap.org/copyright. Run it rarely: the Overpass servers are free and shared.
"""

import json
import subprocess
import sys
from pathlib import Path

SERVER = "https://maps.mail.ru/osm/tools/overpass/api/interpreter"  # A public Overpass server.
NEAR = "(17.48,73.60,18.02,74.40)"  # Every place within 20 km of the three starting places.
WIDE = "(17.30,73.38,18.18,74.62)"  # A wider area, so the drawn map has no edge on screen.
AREAS = '(way{0}{1};relation{0}{1};);out geom qt;'
QUERIES = {
    "hospitals": f'nwr["amenity"="hospital"]["name"]{NEAR};out center tags meta;',
    "places": f'node["place"~"^(city|town|village)$"]["name"]{NEAR};out;',
    "main": f'way["highway"~"^(motorway|trunk|primary|secondary|tertiary)(_link)?$"]{WIDE};out geom qt;',
    "minor": f'way["highway"~"^(unclassified|residential|living_street|road|service)$"]{NEAR};out geom qt;',
    "rivers": f'way["waterway"="river"]{WIDE};out geom qt;',
    "lakes": AREAS.format('["natural"="water"]', WIDE),
    "woods": f'(way["natural"="wood"]{WIDE};way["landuse"="forest"]{WIDE};relation["landuse"="forest"]{WIDE};relation["natural"="wood"]{WIDE};);out geom qt;',
}

folder = Path(sys.argv[1])
folder.mkdir(parents=True, exist_ok=True)
for name, query in QUERIES.items():
    if (folder / f"{name}.json").exists():
        continue  # If the server was busy, run this again: it goes on where it stopped.
    answer = subprocess.run(
        ["curl", "-sS", "--fail", "-m", "280", "-A", "clinic-journey-demo map build", "--data-urlencode",
         f"data=[out:json][timeout:250];{query}", SERVER], capture_output=True, check=True).stdout
    data = json.loads(answer)
    (folder / f"{name}.json").write_bytes(answer)
    print(name, len(data["elements"]), data["osm3s"]["timestamp_osm_base"])
