"""Build the storefront address list from an OSM PBF and a Nominatim boundary."""

import json
import re
import sys
import unicodedata
from collections import defaultdict
from pathlib import Path

import osmium
from shapely import intersects_xy, prepare
from shapely.geometry import shape

source, boundary, output = sys.argv[1:]
city = shape(json.loads(Path(boundary).read_text())[0]["geojson"])
prepare(city)
bounds = city.bounds
streets = defaultdict(set)

def clean(text):
    return " ".join(unicodedata.normalize("NFC", text or "").split())

def save(street, numbers, lon, lat):
    if not (bounds[0] <= lon <= bounds[2] and bounds[1] <= lat <= bounds[3]):
        return
    if not intersects_xy(city, lon, lat):
        return
    for number in numbers.split(";"):
        number = clean(number)
        if re.match(r'^\d', number) and len(number) < 40:
            streets[street].add(number)

for entity in osmium.FileProcessor(source).with_locations():
    tags = entity.tags
    street = clean(tags.get("addr:street") or tags.get("addr:place"))
    numbers = tags.get("addr:housenumber")
    if not (street and numbers) or street.casefold() == "новосибирск":
        continue
    if entity.is_node():
        save(street, numbers, entity.lon, entity.lat)
    elif entity.is_way():
        points = [node.location for node in entity.nodes if node.location.valid()]
        if points:
            save(street, numbers,
                 (max(p.lon for p in points) + min(p.lon for p in points)) / 2,
                 (max(p.lat for p in points) + min(p.lat for p in points)) / 2)

def sort_number(label):
    return tuple(int(part) if part.isdecimal() else part.casefold()
                 for part in re.split(r"(\d+)", label))

rows = [json.dumps([name, sorted(numbers, key=sort_number)], ensure_ascii=False, separators=(",", ":"))
        for name, numbers in sorted(streets.items(), key=lambda row: row[0].casefold())]
Path(output).write_text("[\n" + ",\n".join(rows) + "\n]\n", encoding="utf-8")
print(f"{len(rows)} street/place labels, {sum(map(len, streets.values()))} addresses")
