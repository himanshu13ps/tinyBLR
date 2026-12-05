"""Convert raw OpenStreetMap layers (from fetch_osm.py) into web/data/kia.json.

Usage: python3 scripts/osm_to_kia.py raw_dir > web/data/kia.json

Coordinates become integer metres on the same flat local plane as
web/js/geo.js: origin at KIA's reference point, x east, y SOUTH. Lines are
simplified (Douglas-Peucker, ~1.5 m) to keep the file small. The taxiway
network is exported as a graph so simulated aircraft can taxi along the real
taxiways. Map data (c) OpenStreetMap contributors, ODbL.
"""
import json
import math
import os
import sys
from collections import defaultdict

LAT0, LON0 = 13.1979, 77.7063  # keep in sync with KIA in web/js/geo.js
M_PER_DEG_LAT = 110_574
M_PER_DEG_LON = 111_320 * math.cos(math.radians(LAT0))

# Everything outside this box (metres) is dropped.
CLIP = (-5500, -4200, 5500, 4200)


def to_xy(p):
    return ((p["lon"] - LON0) * M_PER_DEG_LON, -(p["lat"] - LAT0) * M_PER_DEG_LAT)


def simplify(pts, tol=1.5):
    if len(pts) < 3:
        return pts
    a, b = pts[0], pts[-1]
    dx, dy = b[0] - a[0], b[1] - a[1]
    L = math.hypot(dx, dy)
    best, idx = -1.0, 0
    for i in range(1, len(pts) - 1):
        p = pts[i]
        if L == 0:
            d = math.hypot(p[0] - a[0], p[1] - a[1])
        else:
            d = abs(dy * (p[0] - a[0]) - dx * (p[1] - a[1])) / L
        if d > best:
            best, idx = d, i
    if best <= tol:
        return [a, b]
    return simplify(pts[: idx + 1], tol)[:-1] + simplify(pts[idx:], tol)


def rnd(pts):
    out = []
    for x, y in pts:
        q = [round(x), round(y)]
        if not out or out[-1] != q:
            out.append(q)
    return out


def inside_clip(pts):
    return any(CLIP[0] <= x <= CLIP[2] and CLIP[1] <= y <= CLIP[3] for x, y in pts)


def area(ring):
    return abs(sum(ring[i][0] * ring[i - 1][1] - ring[i - 1][0] * ring[i][1] for i in range(len(ring)))) / 2


def length(pts):
    return sum(math.dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1))


def load(raw, name):
    path = os.path.join(raw, name + ".json")
    if not os.path.exists(path):
        print(f"warning: {path} missing, layer skipped", file=sys.stderr)
        return []
    with open(path) as f:
        return json.load(f)["elements"]


def join_rings(segments):
    """Stitch open member ways of a multipolygon into closed rings."""
    segs = [list(s) for s in segments if len(s) >= 2]
    rings = []
    while segs:
        ring = segs.pop(0)
        changed = True
        while ring[0] != ring[-1] and changed:
            changed = False
            for i, s in enumerate(segs):
                if s[0] == ring[-1]:
                    ring += s[1:]
                elif s[-1] == ring[-1]:
                    ring += s[::-1][1:]
                elif s[-1] == ring[0]:
                    ring = s[:-1] + ring
                elif s[0] == ring[0]:
                    ring = s[::-1][:-1] + ring
                else:
                    continue
                segs.pop(i)
                changed = True
                break
        if len(ring) >= 4:
            rings.append(ring)
    return rings


def polygons(el, role="outer"):
    """Rings (as lists of (x, y)) of a closed way or multipolygon: the outer
    rings, or with role="inner" the holes."""
    if el["type"] == "way":
        g = el.get("geometry") or []
        if role == "outer" and len(g) >= 4 and g[0] == g[-1]:
            return [[to_xy(p) for p in g]]
        return []
    if el["type"] == "relation":
        outer = [
            [(p["lat"], p["lon"]) for p in m.get("geometry") or []]
            for m in el.get("members", [])
            if m.get("type") == "way" and (m.get("role") or "outer") == role
        ]
        return [[to_xy({"lat": a, "lon": b}) for a, b in r] for r in join_rings(outer)]
    return []


def poly_out(ring, tol=1.0):
    r = rnd(simplify(ring, tol))
    if r[0] == r[-1]:
        r = r[:-1]
    return r


def height_of(tags, default):
    for k in ("height", "building:height"):
        try:
            return max(3.0, float(str(tags[k]).split()[0]))
        except (KeyError, ValueError):
            pass
    try:
        return max(3.0, float(tags["building:levels"]) * 3.5)
    except (KeyError, ValueError):
        return default


def chains(ways):
    """Join one-way road ways end-to-end (same name) into longer polylines."""
    by_start = defaultdict(list)
    for w in ways:
        by_start[w["nodes"][0]].append(w)
    used = set()
    out = []
    # Start from ways nothing leads into.
    ends = {w["nodes"][-1] for w in ways}
    order = sorted(ways, key=lambda w: w["nodes"][0] in ends)
    for w in order:
        if w["id"] in used:
            continue
        used.add(w["id"])
        nodes, geom = list(w["nodes"]), [to_xy(p) for p in w["geometry"]]
        while True:
            nxt = [n for n in by_start.get(nodes[-1], []) if n["id"] not in used]
            if not nxt:
                break
            n = nxt[0]
            used.add(n["id"])
            nodes += n["nodes"][1:]
            geom += [to_xy(p) for p in n["geometry"]][1:]
        out.append(geom)
    return out


def main():
    raw = sys.argv[1]
    ways = load(raw, "aeroway_ways")
    rels = load(raw, "aeroway_rels")
    nodes = load(raw, "aeroway_nodes")
    out = {
        "attribution": "© OpenStreetMap contributors, ODbL",
        "runways": [],
        "stopways": [],
        "taxiways": [],
        "aprons": [],
        "terminals": [],
        "buildings": [],
        "jetBridges": [],
        "roads": [],
        "traffic": [],
        "water": [],
        "green": [],
        "parking": [],
        "boundary": [],
        "tower": None,
        "graph": {"nodes": [], "edges": []},
    }

    # ------------------------------------------------------------ aeroways
    graph_nodes = {}  # osm node id -> index
    graph_xy = []
    edges = set()

    def gnode(nid, xy):
        if nid not in graph_nodes:
            graph_nodes[nid] = len(graph_xy)
            graph_xy.append([round(xy[0]), round(xy[1])])
        return graph_nodes[nid]

    terminal_ids = set()
    for el in ways + rels:
        t = el.get("tags", {})
        a = t.get("aeroway")
        if t.get("disused") == "yes" or t.get("abandoned") == "yes":
            continue
        if el["type"] == "way":
            pts = [to_xy(p) for p in el.get("geometry") or []]
            if not pts or not inside_clip(pts):
                continue
        if a == "runway" and el["type"] == "way":
            out["runways"].append({"ref": t.get("ref", ""), "width": float(t.get("width", 45)), "pts": rnd(simplify(pts, 0.5))})
        elif a == "stopway" and el["type"] == "way":
            out["stopways"].append({"width": 45, "pts": rnd(pts)})
        elif a == "taxiway" and el["type"] == "way":
            ref = t.get("ref") or t.get("name") or ""
            lane = "lane" in ref.lower() or not ref
            w = t.get("width")
            try:
                w = float(w)
            except (TypeError, ValueError):
                w = 18 if lane else 23
            out["taxiways"].append({"ref": ref, "w": w, "pts": rnd(simplify(pts))})
        elif a in ("taxiway", "parking_position") and el["type"] == "way":
            pass
        elif a == "apron":
            # Holes (grass islands) are kept: the page fills with even-odd.
            for ring in polygons(el) + polygons(el, "inner"):
                out["aprons"].append(poly_out(ring))
        elif a == "jet_bridge" and el["type"] == "way":
            out["jetBridges"].append(rnd(pts))
        elif a == "terminal" or (t.get("building") == "terminal"):
            for ring in polygons(el):
                name = t.get("name") or t.get("ref") or ""
                big = name.startswith("Terminal") or t.get("ref") in ("T1", "T2")
                out["terminals"].append({
                    "name": name,
                    "ref": t.get("ref", ""),
                    # Passenger terminals have tall, airy halls: at least ~22 m.
                    "h": max(22.0, height_of(t, 24)) if big else height_of(t, 10),
                    "ring": poly_out(ring),
                    "passenger": big,
                })
            terminal_ids.add(el["id"])
        elif a in ("tower", "control_tower") or t.get("man_made") == "tower" and t.get("service") == "aircraft_control":
            for ring in polygons(el):
                cx = sum(p[0] for p in ring) / len(ring)
                cy = sum(p[1] for p in ring) / len(ring)
                out["tower"] = {"x": round(cx), "y": round(cy), "h": height_of(t, 60), "name": t.get("name", "ATC tower")}
            terminal_ids.add(el["id"])
        elif a == "aerodrome":
            for ring in polygons(el):
                out["boundary"] = poly_out(ring, 3)

        # Taxi graph: taxiways, taxilanes and parking lines, plus runways
        # (marked so routes only use them to enter or leave).
        if el["type"] == "way" and a in ("taxiway", "runway", "parking_position"):
            ids = el["nodes"]
            g = el["geometry"]
            for i in range(len(ids) - 1):
                u = gnode(ids[i], to_xy(g[i]))
                v = gnode(ids[i + 1], to_xy(g[i + 1]))
                if u != v:
                    edges.add((min(u, v), max(u, v), 1 if a == "runway" else 0))

    for el in nodes:
        t = el.get("tags", {})
        if t.get("aeroway") in ("control_tower", "tower") and not out["tower"]:
            x, y = to_xy(el)
            out["tower"] = {"x": round(x), "y": round(y), "h": height_of(t, 60), "name": t.get("name", "ATC tower")}

    out["graph"] = {"nodes": graph_xy, "edges": sorted([list(e) for e in edges])}

    # ------------------------------------------------------------ buildings
    for el in load(raw, "buildings"):
        if el["id"] in terminal_ids:
            continue
        t = el.get("tags", {})
        name = t.get("name", "")
        for ring in polygons(el):
            if not inside_clip(ring) or area(ring) < 25:
                continue
            is_t2 = "Terminal 2" in name or t.get("ref") == "T2"
            is_t1 = "Terminal 1" in name or t.get("ref") == "T1"
            if is_t1 or is_t2:
                out["terminals"].append({"name": name, "ref": "T2" if is_t2 else "T1", "h": height_of(t, 28 if is_t2 else 24), "ring": poly_out(ring), "passenger": True})
                continue
            if t.get("building") in ("roof", "construction") and area(ring) < 400:
                continue
            out["buildings"].append({
                "h": round(height_of(t, 7 if area(ring) < 600 else 12), 1),
                "k": t.get("building", "yes"),
                "name": name if area(ring) > 2000 else "",
                "ring": poly_out(ring, 0.8),
            })

    # ------------------------------------------------------------ roads
    road_ways = load(raw, "roads")
    width = {"motorway": 26, "trunk": 22, "primary": 16, "secondary": 12, "tertiary": 9, "unclassified": 7, "service": 6}
    for el in road_ways:
        t = el.get("tags", {})
        hw = t.get("highway", "")
        base = hw.replace("_link", "")
        if t.get("service") in ("parking_aisle", "driveway") or t.get("access") == "private" and hw == "service":
            continue
        pts = [to_xy(p) for p in el.get("geometry") or []]
        if not inside_clip(pts):
            continue
        w = width.get(base, 6) * (0.8 if hw.endswith("_link") else 1)
        if t.get("oneway") == "yes" and base in ("trunk", "primary", "secondary"):
            w *= 0.7
        out["roads"].append({"w": w, "k": base, "pts": rnd(simplify(pts))})
    # Roads drawn wide first, so junctions look right.
    out["roads"].sort(key=lambda r: -r["w"])

    # Traffic: the one-way terminal approach roads ("KIAL Entry Road" and
    # friends), joined end to end into long chains.
    kial = [el for el in road_ways if el.get("tags", {}).get("oneway") == "yes" and el.get("tags", {}).get("name", "").startswith("KIAL")]
    for c in sorted(chains(kial), key=length, reverse=True)[:6]:
        if length(c) > 600:
            out["traffic"].append({"pts": rnd(simplify(c, 2))})

    # ------------------------------------------------------------ land cover
    for el in load(raw, "water"):
        for ring in polygons(el):
            if inside_clip(ring) and area(ring) > 400:
                out["water"].append(poly_out(ring, 3))
    for el in load(raw, "green"):
        for ring in polygons(el):
            if inside_clip(ring) and area(ring) > 2000:
                out["green"].append(poly_out(ring, 3))
    for el in load(raw, "parking"):
        for ring in polygons(el):
            if inside_clip(ring) and area(ring) > 300:
                out["parking"].append(poly_out(ring, 1.5))

    json.dump(out, sys.stdout, separators=(",", ":"))
    sys.stdout.write("\n")
    counts = {k: len(v) for k, v in out.items() if isinstance(v, list)}
    print(f"{counts} graph={len(graph_xy)} nodes/{len(edges)} edges tower={out['tower']}", file=sys.stderr)


if __name__ == "__main__":
    main()
