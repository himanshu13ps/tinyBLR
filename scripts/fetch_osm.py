"""Download Kempegowda International Airport from OpenStreetMap (Overpass API).

Usage: python3 scripts/fetch_osm.py out_dir

Writes one raw Overpass JSON file per layer into out_dir. Feed that directory
to scripts/osm_to_kia.py to produce web/data/kia.json. Public Overpass
servers are busy and occasionally broken, so every query is retried across
mirrors. Data (c) OpenStreetMap contributors, ODbL.
"""
import json
import os
import sys
import time
import urllib.parse
import urllib.request

MIRRORS = [
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass-api.de/api/interpreter",
]

# south, west, north, east
AIRFIELD = "13.150,77.650,13.250,77.760"
CORE = "13.170,77.665,13.230,77.740"

LAYERS = {
    "aeroway_ways": f'way["aeroway"]({AIRFIELD});',
    "aeroway_rels": f'rel["aeroway"]({AIRFIELD});',
    "aeroway_nodes": f'node["aeroway"]({AIRFIELD});',
    "buildings": f'(way["building"]({CORE});rel["building"]({CORE}););',
    "roads": f'way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|motorway_link|trunk_link|primary_link|secondary_link|service)$"]({CORE});',
    "water": f'(way["natural"="water"]({AIRFIELD});rel["natural"="water"]({AIRFIELD});way["water"]({AIRFIELD}););',
    "parking": f'way["amenity"="parking"]({CORE});',
    "green": f'(way["landuse"~"^(grass|meadow|forest|farmland|orchard|recreation_ground)$"]({CORE});way["leisure"~"^(park|garden|golf_course)$"]({CORE}););',
}


def query(q, attempts=30):
    body = urllib.parse.urlencode({"data": f"[out:json][timeout:120];{q}out geom;"}).encode()
    last = None
    for i in range(attempts):
        # Mostly the first mirror: when one of its backends is broken it fails
        # instantly, so quick retries soon reach a healthy one.
        url = MIRRORS[1] if i % 6 == 5 else MIRRORS[0]
        try:
            req = urllib.request.Request(url, data=body, headers={"User-Agent": "tinyBLR-fetch/1.0"})
            with urllib.request.urlopen(req, timeout=90) as r:
                raw = r.read()
            doc = json.loads(raw)
            if "elements" in doc:
                return doc
            last = "no elements"
        except Exception as e:  # network errors, HTML error pages, timeouts
            last = f"{url}: {e}"
        time.sleep(3)
    raise RuntimeError(last)


def main():
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    only = set(sys.argv[2:])
    failed = []
    for name, q in LAYERS.items():
        if only and name not in only:
            continue
        path = os.path.join(out, name + ".json")
        try:
            doc = query(q)
        except RuntimeError as e:
            print(f"{name}: FAILED ({e})", file=sys.stderr, flush=True)
            failed.append(name)
            continue
        with open(path, "w") as f:
            json.dump(doc, f)
        print(f"{name}: {len(doc['elements'])} elements", file=sys.stderr, flush=True)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
