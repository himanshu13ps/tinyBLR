"""Build web/data/flights.json: airline codes, routes and airport names.

Usage: python3 scripts/build_flight_data.py > web/data/flights.json

Source: Virtual Radar Server "standing data" (CC0), crowd-sourced from VRS
users: https://github.com/vradarserver/standing-data

What the page uses it for:
- airline ICAO -> IATA code and name, so callsign IGO6526 shows as "6E 6526";
- callsign -> route (only routes touching BLR, to keep the file small), shown
  as "≈ BLR → AMD": crowd-sourced, so occasionally out of date;
- airport ICAO -> IATA code and city.
"""
import csv
import io
import json
import sys
import urllib.error
import urllib.request

BASE = "https://raw.githubusercontent.com/vradarserver/standing-data/main"
HOME = "VOBL"

# Airlines worth looking up routes for: everyone seen at BLR in practice.
ROUTE_AIRLINES = """
IGO AIC AXB IAD AKJ SEJ LLR FLG SDG VTI
UAE QTR ETD SIA BAW DLH AFR KLM THA MAS ALK OMA GFA SVA JAL KAC THY ETH CPA
FDB ABY AXM MXD BTK CSC CES CCA ANA VJC ALK UBA RJA
FDX UPS BDA QAC CLX GEC
""".split()


def get(path):
    req = urllib.request.Request(f"{BASE}/{path}", headers={"User-Agent": "tinyBLR-build/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.read().decode("utf-8-sig")
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise


def rows(text):
    return list(csv.DictReader(io.StringIO(text))) if text else []


def main():
    airlines = {}
    for r in rows(get("airlines/schema-01/airlines.csv")):
        icao, iata = (r.get("ICAO") or "").strip(), (r.get("IATA") or "").strip()
        if len(icao) == 3 and len(iata) == 2:
            airlines[icao] = [iata, r["Name"].strip()]

    routes = {}
    for code in sorted(set(ROUTE_AIRLINES)):
        for r in rows(get(f"routes/schema-01/{code[0]}/{code}-all.csv")):
            cs, path = r["Callsign"].strip(), r["AirportCodes"].strip()
            if HOME in path.split("-"):
                routes[cs] = path

    needed = {a for p in routes.values() for a in p.split("-")}
    airports = {}
    for prefix in sorted({a[:2] for a in needed}):
        for r in rows(get(f"airports/schema-01/{prefix[0]}/{prefix}.csv")):
            icao = r["ICAO"].strip() or r["Code"].strip()
            if icao in needed:
                airports[icao] = [r["IATA"].strip() or icao, r["Location"].strip() or r["Name"].strip()]

    out = {
        "source": "Virtual Radar Server standing data (CC0), https://github.com/vradarserver/standing-data",
        "airlines": dict(sorted(airlines.items())),
        "airports": dict(sorted(airports.items())),
        "routes": dict(sorted(routes.items())),
    }
    json.dump(out, sys.stdout, ensure_ascii=False, separators=(",", ":"))
    sys.stdout.write("\n")
    print(f"{len(airlines)} airlines, {len(routes)} routes via {HOME}, {len(airports)} airports", file=sys.stderr)


if __name__ == "__main__":
    main()
