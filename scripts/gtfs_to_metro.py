#!/usr/bin/env python3
"""Convert a Namma Metro GTFS feed into web/data/metro.json.

    python3 scripts/gtfs_to_metro.py bmrcl.zip > web/data/metro.json

Works with the official feed from DULT's Transport Data Hub or the unofficial
https://github.com/Vonter/bmrcl-gtfs. Standard library only.

For each route it takes the trip with the most stops as the station order,
the median gap between consecutive stop departures as the hop time, and
headways from how many trips start in peak vs off-peak hours.
"""
import csv
import io
import json
import statistics
import sys
import zipfile
from collections import defaultdict

PEAK = [(8, 11), (17, 20)]
DEFAULT_COLORS = {"purple": "#8e44ad", "green": "#27ae60", "yellow": "#e5b800", "pink": "#e75480", "blue": "#2f6fd6"}


def read(z, name):
    try:
        with z.open(name) as f:
            return list(csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig")))
    except KeyError:
        return []


def secs(t):
    h, m, s = (int(x) for x in t.strip().split(":"))
    return h * 3600 + m * 60 + s


def hm(s):
    s %= 86400
    return f"{s // 3600:02d}:{(s % 3600) // 60:02d}"


def is_peak(s):
    h = (s // 3600) % 24
    return any(a <= h < b for a, b in PEAK)


def guess_color(route):
    c = (route.get("route_color") or "").strip()
    if len(c) == 6:
        return "#" + c.lower()
    name = (route.get("route_long_name", "") + " " + route.get("route_short_name", "")).lower()
    for key, val in DEFAULT_COLORS.items():
        if key in name:
            return val
    return "#888888"


def convert(path):
    z = zipfile.ZipFile(path)
    routes = {r["route_id"]: r for r in read(z, "routes.txt")}
    stops = {s["stop_id"]: s["stop_name"].strip() for s in read(z, "stops.txt")}
    trips = {t["trip_id"]: t for t in read(z, "trips.txt")}
    times = defaultdict(list)
    for st in read(z, "stop_times.txt"):
        times[st["trip_id"]].append(st)

    by_route = defaultdict(list)
    for trip_id, sts in times.items():
        t = trips.get(trip_id)
        if not t:
            continue
        sts.sort(key=lambda r: int(r["stop_sequence"]))
        by_route[t["route_id"]].append(sts)

    lines, all_starts = [], []
    for route_id, trip_list in by_route.items():
        route = routes.get(route_id, {})
        longest = max(trip_list, key=len)
        names = [stops.get(s["stop_id"], s["stop_id"]) for s in longest]
        # Normalise direction: use one ordering for the line.
        hops, starts, from_first = [], [], []
        for sts in trip_list:
            deps = [secs(s["departure_time"] or s["arrival_time"]) for s in sts if (s["departure_time"] or s["arrival_time"]).strip()]
            hops += [b - a for a, b in zip(deps, deps[1:]) if 0 < b - a < 900]
            first = [stops.get(s["stop_id"]) for s in sts][:1]
            if deps and first and first[0] in (names[0], names[-1]):
                starts.append(deps[0])
                if first[0] == names[0]:
                    from_first.append(deps[0])
        starts.sort()
        from_first.sort()
        all_starts += starts
        # Headways: median gap between departures from the first terminal.
        gaps = [(a, b - a) for a, b in zip(from_first, from_first[1:]) if b > a]
        peak_gaps = [g for a, g in gaps if is_peak(a)]
        off_gaps = [g for a, g in gaps if not is_peak(a)]
        name = route.get("route_long_name") or route.get("route_short_name") or route_id
        color = guess_color(route)
        lid = next((k for k, v in DEFAULT_COLORS.items() if v == color), route_id.lower())
        lines.append({
            "id": lid,
            "name": name if "line" in name.lower() else f"{name} Line",
            "color": color,
            "hopSeconds": int(statistics.median(hops)) if hops else 130,
            "headway": {
                "peak": int(statistics.median(peak_gaps)) if peak_gaps else 300,
                "offpeak": int(statistics.median(off_gaps)) if off_gaps else 600,
            },
            "stations": names,
        })

    lines.sort(key=lambda l: -len(l["stations"]))
    return {
        "source": f"Generated from GTFS ({path.split('/')[-1]}) by scripts/gtfs_to_metro.py",
        "service": {"start": hm(min(all_starts)) if all_starts else "05:00", "end": hm(max(all_starts)) if all_starts else "23:00"},
        "peakHours": [list(p) for p in PEAK],
        "lines": lines,
    }


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    json.dump(convert(sys.argv[1]), sys.stdout, indent=2, ensure_ascii=False)
    sys.stdout.write("\n")
