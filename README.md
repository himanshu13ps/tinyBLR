# tinyBLR

A tiny live replica of Bengaluru's Kempegowda International Airport (BLR):
real planes landing, taking off and taxiing, on a pixel-art model of the
airport drawn from OpenStreetMap. A **3D** view (top-right toggle) shows the
same airport and planes in three.js, with pan, rotate and tilt.

![tinyBLR](docs/screenshot.png)

Inspired by [Tiny SFO](https://tinysfo.com/).

## What's real and what isn't

| Layer | Source | Live? |
|---|---|---|
| ✈️ Aircraft at and around BLR | [adsb.lol](https://adsb.lol) community ADS-B feed (ODbL), with [adsb.fi](https://adsb.fi) as fallback; 40 nm around VOBL | **Live**, polled every 5 s |
| 🛬 Airport layout | [OpenStreetMap](https://www.openstreetmap.org/) (ODbL): runways, taxiways, aprons, T1, T2, jet bridges, cargo area, tower, roads, lakes | Static, regenerated with a script |
| 🚕 Road traffic | A small car-following model on the real terminal approach roads | Simulated (no open live traffic data exists) |

If the live feed is down or unreachable, the page says **SIMULATED** and shows
a believable schedule of arrivals and departures instead. Every viewer sees the
same simulated sky because it is derived from the clock.

## Run it

You need Rust (any recent stable) and `curl` on the PATH.

```sh
cargo run --release
# open http://localhost:8080
```

That's it: no dependencies, no `npm install`, no build step for the front end.

| Variable | Default | Meaning |
|---|---|---|
| `TINYBLR_PORT` | `8080` | Port to listen on |
| `TINYBLR_WEB_ROOT` | `web` | Directory with the front end |
| `TINYBLR_OFFLINE` | unset | `1` = never call upstream; clients simulate |
| `TINYBLR_SOURCE_URL` | adsb.lol, then adsb.fi, around KIA | Use only this endpoint (adsb.lol / adsb.fi / ADSBExchange v2 format; also `file://` for testing) |
| `TINYBLR_RADIUS_NM` | `40` | Radius around KIA |
| `TINYBLR_POLL_SECS` | `5` | Upstream poll interval (min 2) |

The server polls upstream **once for all viewers** and serves the cached
document at `/api/flights`, so traffic to adsb.lol stays at one request every
few seconds however many people are watching. `/api/health` reports poll
counts and the last error.

### Deploy to Fly.io

`fly.toml` and `.github/workflows/fly.yml` deploy the server (with the front
end) to `https://tinyblr.fly.dev` on every push to `main`. One-time setup:

1. Create a token in the Fly.io dashboard (Account → Access Tokens, an
   organization token for your personal org), or with `fly tokens create org`.
2. Add it to the GitHub repo as the Actions secret `FLY_API_TOKEN`
   (Settings → Secrets and variables → Actions).
3. Run the **fly** workflow (Actions tab → fly → Run workflow), or push to
   `main`. The first run creates the app.

The machine sleeps when nobody is watching and wakes on the next request.

### Static hosting (GitHub Pages)

`web/` also works on its own. `.github/workflows/pages.yml` publishes it to
GitHub Pages on every push to `main` (one-time setup: Settings → Pages →
Source: **GitHub Actions**).

Without a server of its own, the page asks the Fly.io server
(`https://tinyblr.fly.dev/api/flights`, which allows cross-origin reads) for
flights. Browsers can't read adsb.lol directly because it sends no CORS
header. If neither works, it falls back to the simulation.

### URL parameters and keys

- `?at=09:15` shows the scene at that IST time (simulated): morning rush,
  night.
- `?sim=1` forces the simulation, `?night=1` / `?night=0`, `?rain=1`, `?pixel=0`
  turns off the chunky pixel rendering.
- Keys: <kbd>P</kbd> pixels, <kbd>R</kbd> rain, <kbd>N</kbd> night,
  <kbd>S</kbd> live/sim, <kbd>+</kbd>/<kbd>-</kbd> zoom, <kbd>Esc</kbd> stop following.
- Click a plane (or a row in the list) to follow it.

## The airport map

`web/data/kia.json` is generated from OpenStreetMap. To refresh it (for
example after someone improves the map of KIA):

```sh
python3 scripts/fetch_osm.py /tmp/kia-osm          # Overpass API, retries across mirrors
python3 scripts/osm_to_kia.py /tmp/kia-osm > web/data/kia.json
```

The converter projects everything onto the same metre grid as
`web/js/geo.js`, simplifies lines, and exports the taxiway network as a
graph. The simulation uses that graph to taxi aircraft along the real
taxiways between the runways and gates, and puts the gates at the real jet
bridges. If the runways ever change, update `RUNWAYS` in `web/js/geo.js`
(a test checks it against `kia.json`).

## The 3D view

The **Pixel | 3D** toggle (or the <kbd>3</kbd> key, or `?view=3d`) switches
to a three.js rendering of the same scene. Drag to pan, right-drag (or
Shift+drag, or two fingers) to rotate and tilt, scroll or pinch to zoom, and
click a plane to follow it. The choice is remembered.

![tinyBLR in 3D](docs/screenshot-3d.png)

No freely licensed 3D model of the real BLR terminals exists (the ones online
are paid or can't be redistributed), so the 3D buildings are generated from the
OpenStreetMap footprints: extruded to their height, with procedural glass,
concrete, metal and timber textures, roof overhangs on T1 and T2, jet bridges
and the tower. Planes are procedural low-poly airliners in airline colours,
sized by type. The sun follows the real time in Bengaluru (shadows, dusk,
night with runway, taxiway and street lights and lit windows), and rain and
night respond to <kbd>R</kbd> and <kbd>N</kbd>.

three.js (MIT) is vendored as one bundled module, `web/vendor/three.min.js`
(about 200 KB gzipped), and only loads when the 3D view is opened. Rebuild it
with `scripts/build_three.sh [version]`.

## Flight numbers and routes

Aircraft broadcast a radio callsign, not the flight number on your ticket.
For all-digit callsigns the two match once the airline's ICAO code is swapped
for its IATA code (`IGO6526` is **6E 6526**). Some flights use lettered
callsigns (`IGO87MR`) to avoid confusable numbers; those can't be mapped to a
flight number from free data, so the page shows the callsign. Routes (shown
as "≈ BLR → AMD") are crowd-sourced and occasionally out of date.

The data comes from the [Virtual Radar Server standing data](https://github.com/vradarserver/standing-data)
(CC0). Refresh it with:

```sh
python3 scripts/build_flight_data.py > web/data/flights.json
```

The search box in the flight list matches flight numbers (`6E6545`),
callsigns, registrations (`VT-ILW`), airlines and route airports (`AMD`).

## Tests

```sh
cargo test                                         # server
npm test                                           # front end (node:test, no deps)
python3 -m unittest discover -s scripts -p "test_*.py"   # OSM converter
```

To try the live path without network access:

```sh
TINYBLR_SOURCE_URL="file://$PWD/tests/fixtures/adsb-sample.json" cargo run
```

## Layout

```
src/main.rs        server: static files + /api/flights + /api/health
src/upstream.rs    shared poller, cache, JSON sanity check
src/http.rs        a very small HTTP/1.1 server (GET/HEAD, path-traversal safe)
web/js/geo.js      coordinates, iso projection, runways
web/js/layout.js   loads kia.json; gates and taxi routing on the OSM taxiway graph
web/js/flights.js  ADS-B normalising, airline liveries, smoothing/dead-reckoning
web/js/flightinfo.js  callsign -> flight number ("IGO6526" -> "6E 6526"), routes, search
web/js/sim.js      deterministic simulated arrivals/departures/overflights
web/js/scene.js    draws the OSM airport: runways, taxiways, buildings, roads, labels
web/js/traffic.js  cabs, cars, autos and the occasional cow on the approach roads
web/js/planes.js   aircraft rendering (pixel view)
web/js/view3d.js   the 3D view (three.js): generated buildings, planes, sun, lights
web/js/main.js     camera, input, render loop, UI
web/data/kia.json  the airport, generated from OpenStreetMap
web/data/flights.json  airline codes, routes via BLR, airports (VRS standing data)
web/vendor/three.min.js  three.js + MapControls/Sky, bundled by scripts/build_three.sh
scripts/           fetch_osm.py + osm_to_kia.py (map), build_flight_data.py, screenshot.py
```

## Known gaps / ideas

- Building heights: OSM has few `height` tags here, so most buildings get a
  default (and everything is drawn 1.6x taller so it reads at this scale).
- Live aircraft on the ground are drawn where ADS-B says they are; they don't
  follow taxiway centrelines exactly (only runway rolls are snapped).
- The surrounding farmland and trees are decorative, not mapped.
- Feeding adsb.lol from a receiver near the airport improves low-altitude
  coverage (and gets you an API key if they start requiring one).

## Credits and licences

Code: MIT. three.js © three.js authors, MIT. Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright)
contributors, ODbL. Airline, airport and route data: Virtual Radar Server
standing data, CC0. Flight data © adsb.lol contributors, ODbL, when live. Not
affiliated with BIAL. Not for navigation, obviously.
