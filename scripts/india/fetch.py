"""Step 1: downloads the PIN code areas and the hospitals of all India.

    python3 scripts/india/fetch.py raw/      (raw/ is any empty folder. It takes about half an hour)

Data: hospitals © OpenStreetMap contributors (Open Database License 1.0), PIN code areas from
DataMeet (CC BY 4.0). Run it rarely: the Overpass servers are free and shared. If a server is
busy, run it again: it goes on where it stopped.
"""

import struct
import subprocess
import sys
import zipfile
import zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

SERVERS = ["https://maps.mail.ru/osm/tools/overpass/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]
PINS = "https://raw.githubusercontent.com/yashveeeeeeer/india-geodata/main/data/postal/pincodes-datameet/india_pincodes."
# South-west corners of the 4 by 5 degree squares that touch India.
SQUARES = [(6, 73), (6, 78), (6, 93), (10, 68), (10, 73), (10, 78), (10, 93), (14, 73), (14, 78), (14, 83), (18, 68), (18, 73), (18, 78), (18, 83),
           (18, 88), (22, 68), (22, 73), (22, 78), (22, 83), (22, 88), (22, 93), (26, 68), (26, 73), (26, 78), (26, 83), (26, 88), (26, 93), (30, 73),
           (30, 78), (34, 73)]
folder = Path(sys.argv[1])


def get(url, target, *more):
    if target.exists():
        return
    part = target.with_suffix(".part")
    subprocess.run(["curl", "-sSL", "--fail", "-m", "200", "-A", "clinic-journey-demo map build", "-o", str(part), *more, url], check=True)
    part.rename(target)


def hospitals(job):
    (south, west), kind = job
    target = folder / f"hospitals_{south}_{west}_{kind}.json"
    box = f"({south},{west},{south + 4},{west + 5})"
    kinds = ["node"] if kind == "node" else ["way", "relation"]
    query = f'[out:json][timeout:180];({"".join(f"""{k}["amenity"="hospital"]["name"]{box};""" for k in kinds)});out center tags;'
    for server in SERVERS * 3:
        try:
            get(server, target, "--data-urlencode", f"data={query}")
            if '"elements"' in target.read_text():
                return print(target.name, target.stat().st_size, flush=True)
            target.unlink()
        except subprocess.CalledProcessError:
            pass
    print("FAILED", target.name, flush=True)


folder.mkdir(parents=True, exist_ok=True)
parts = ["shp.z01", "shp.z02", "shp.z03", "shp.z04", "shp.z05", "shp.zip"]
for name in [*parts, "dbf.zip", "shx.zip"]:
    get(PINS + name, folder / f"pins.{name}")
for name in ("dbf", "shx"):
    with zipfile.ZipFile(folder / f"pins.{name}.zip") as archive:
        (folder / f"pins.{name}").write_bytes(archive.read(f"india_pincodes.{name}"))
# One zip in six parts. Python cannot open that, so unpack its only file by hand.
joined = b"".join((folder / f"pins.{part}").read_bytes() for part in parts)
start = joined.index(b"PK\x03\x04")
name, extra = struct.unpack("<HH", joined[start + 26:start + 30])
(folder / "pins.shp").write_bytes(zlib.decompressobj(-15).decompress(joined[start + 30 + name + extra:]))
with ThreadPoolExecutor(2) as two:
    list(two.map(hospitals, [(square, kind) for square in SQUARES for kind in ("node", "area")]))
