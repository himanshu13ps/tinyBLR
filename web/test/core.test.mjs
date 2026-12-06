// Run with: node --test web/test/
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { toWorld, toLatLon, makeCamera, project, unproject, istParts, snapToRunway, runwayY, RUNWAYS, KIA } from "../js/geo.js";
import { normalize, Tracker, airlineFor, sizeClass, lerpAngle, phaseOf } from "../js/flights.js";
import { simulateAircraft, along } from "../js/sim.js";
import { setLayout, taxiRoute, pointInRing, signedArea } from "../js/layout.js";
import { Traffic } from "../js/traffic.js";
import { setFlightInfo, flightLabel, matchesQuery, looksLikeFlightNumber } from "../js/flightinfo.js";

const KIA_JSON = JSON.parse(readFileSync(new URL("../data/kia.json", import.meta.url)));

test("lat/lon <-> world round trip, KIA is the origin", () => {
  assert.deepEqual(toWorld(KIA.lat, KIA.lon), { x: 0, y: -0 });
  const w = toWorld(13.25, 77.6);
  const back = toLatLon(w.x, w.y);
  assert.ok(Math.abs(back.lat - 13.25) < 1e-9 && Math.abs(back.lon - 77.6) < 1e-9);
  assert.ok(w.y < 0, "north is negative y");
  assert.ok(w.x < 0, "west is negative x");
});

test("project/unproject are inverse at z=0", () => {
  const cam = makeCamera(1200, 800);
  Object.assign(cam, { cx: 300, cy: -200, zoom: 2.3 });
  for (const [x, y] of [[0, 0], [1234, -567], [-4000, 3000]]) {
    const p = project(cam, x, y);
    const w = unproject(cam, p.sx, p.sy);
    assert.ok(Math.abs(w.x - x) < 1e-6 && Math.abs(w.y - y) < 1e-6);
  }
  assert.ok(project(cam, 0, 0, 100).sy < project(cam, 0, 0, 0).sy, "height lifts upwards");
});

test("IST clock is UTC+5:30", () => {
  const p = istParts(Date.UTC(2026, 11, 4, 3, 45, 0));
  assert.equal(p.hours, 9);
  assert.equal(p.minutes, 15);
});

test("normalize handles ground and airborne adsb.lol records", () => {
  const now = 1_000_000;
  const g = normalize({ hex: "800C1B", flight: "IGO6E21 ", lat: KIA.lat, lon: KIA.lon, alt_baro: "ground", gs: 12, track: 90, seen_pos: 2 }, now);
  assert.equal(g.hex, "800c1b");
  assert.equal(g.callsign, "IGO6E21");
  assert.equal(g.onGround, true);
  assert.equal(g.z, 0);
  assert.equal(g.tObs, now - 2000);
  const a = normalize({ hex: "abc", lat: 13.3, lon: 77.7, alt_baro: 13000, gs: 250, track: 180 }, now);
  assert.equal(a.onGround, false);
  assert.ok(a.z > 3000 * 0.3048 - 1);
  assert.equal(normalize({ hex: "x" }, now), null, "no position -> dropped");
});

test("tracker dead-reckons and expires aircraft", () => {
  const t = new Tracker();
  t.update([{ hex: "a1", lat: KIA.lat, lon: KIA.lon, alt_baro: 10000, gs: 200, track: 0 }], 0);
  for (let i = 1; i <= 100; i++) t.step(i * 100, 0.1); // 10 s
  const p = t.list()[0];
  assert.ok(p.y < -500, `moved north (y=${p.y})`);
  assert.ok(Math.abs(p.x) < 1);
  t.update([], 40_000);
  assert.equal(t.list().length, 0);
});

test("airlines, size classes and angle lerp", () => {
  assert.equal(airlineFor("IGO123").name, "IndiGo");
  assert.equal(airlineFor("ZZZ1").name, "");
  assert.equal(sizeClass("B77W").wide, true);
  assert.ok(sizeClass("AT76").scale < 1);
  assert.equal(lerpAngle(350, 10, 0.5), 0);
});

test("ground aircraft rolling near a runway snap to its centreline", () => {
  const r = RUNWAYS[0];
  assert.equal(snapToRunway(0, runwayY(r, 0) + 120).y, runwayY(r, 0));
  assert.equal(snapToRunway(0, 0), null);
});

test("runways match the OpenStreetMap layout", () => {
  for (const r of RUNWAYS) {
    assert.ok(Math.abs(r.length - 4000) < 20, `${r.id} is ${r.length} m`);
    const osm = KIA_JSON.runways.find((o) => o.ref === r.id);
    assert.ok(osm, r.id);
    for (const [x, y] of osm.pts) assert.ok(Math.abs(runwayY(r, x) - y) < 25, `${r.id} off at x=${x}`);
  }
});

test("layout: gates at the jet bridges, inside the airport, off the terminals", () => {
  const L = setLayout(KIA_JSON);
  assert.ok(L.gates.length >= 15, `${L.gates.length} gates`);
  for (const g of L.gates) {
    assert.ok(pointInRing(g.x, g.y, L.boundary), `gate ${g.id} inside the aerodrome`);
    for (const t of L.terminals) assert.ok(!pointInRing(g.x, g.y, t.ring), `gate ${g.id} not inside ${t.name}`);
  }
  assert.ok(L.terminals.some((t) => t.ref === "T1"));
  assert.ok(L.tower && L.tower.h > 30);
});

test("polygon helpers", () => {
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.equal(signedArea(sq), 100);
  assert.ok(pointInRing(5, 5, sq));
  assert.ok(!pointInRing(15, 5, sq));
});

test("taxi routes follow the taxiway graph from runway to gate", () => {
  const L = setLayout(KIA_JSON);
  let found = 0;
  for (const g of L.gates) {
    for (const ri of [0, 1]) {
      for (const dir of [1, -1]) {
        const arr = taxiRoute(L, ri, dir, g, "arr");
        const dep = taxiRoute(L, ri, dir, g, "dep");
        if (!arr || !dep) continue;
        found++;
        const r = RUNWAYS[ri];
        assert.ok(Math.abs(arr.exit.y - runwayY(r, arr.exit.x)) < 40, "exit is on the runway");
        assert.ok(Math.abs(dep.entry.y - runwayY(r, dep.entry.x)) < 40, "entry is on the runway");
        // Consecutive route nodes are graph neighbours.
        for (let i = 0; i < arr.nodes.length - 1; i++) assert.ok(arr.nodes[i].adj.some((e) => e.v === arr.nodes[i + 1].i));
      }
    }
  }
  assert.ok(found >= L.gates.length, `only ${found} routable gate/runway pairs`);
});

test("simulation emits valid adsb.lol-style records with arrivals and departures", () => {
  setLayout(KIA_JSON);
  const ms = Date.UTC(2026, 11, 4, 6, 0, 0);
  const ac = simulateAircraft(ms);
  assert.ok(ac.length >= 8, `got ${ac.length}`);
  const t = new Tracker();
  t.update(ac, ms);
  const phases = t.list().map(phaseOf);
  assert.ok(phases.some((p) => p === "Arriving"), phases.join(","));
  for (const a of ac) {
    assert.ok(a.hex && typeof a.lat === "number" && typeof a.lon === "number");
    assert.ok(a.alt_baro === "ground" || a.alt_baro > 2900);
  }
  // Deterministic: same clock, same sky.
  assert.deepEqual(simulateAircraft(ms), ac);
  // Over half an hour, someone parks at a gate and someone taxis.
  const seen = new Set();
  for (let k = 0; k < 1800; k += 30) {
    const t2 = new Tracker();
    t2.update(simulateAircraft(ms + k * 1000), ms + k * 1000);
    for (const p of t2.list()) seen.add(phaseOf(p));
  }
  assert.ok(seen.has("Parked") && seen.has("Taxiing") && seen.has("Departing"), [...seen].join(","));
});

test("traffic drives one way along the roads it is given", () => {
  const t = new Traffic(KIA_JSON.traffic.map((x) => x.pts));
  assert.ok(t.lanes.length >= 2);
  const before = t.lanes[0].cars.map((c) => c.s);
  for (let i = 0; i < 50; i++) t.step(0.1, Date.UTC(2026, 11, 4, 6, 0, 0));
  assert.ok(t.lanes[0].cars.some((c, i) => c.s !== before[i]));
  assert.equal(new Traffic([]).lanes.length, 0);
});

test("path interpolation", () => {
  const path = [{ x: 0, y: 0, z: 0, v: 10 }, { x: 100, y: 0, z: 0, v: 10 }, { x: 100, y: 0, z: 0, v: 0, hold: 5 }];
  const s = along(path, 5);
  assert.equal(s.x, 50);
  assert.equal(Math.round(s.track), 90);
  assert.equal(along(path, 12).done, false);
  assert.equal(along(path, 16).done, true);
});

test("flight labels: numeric callsigns become flight numbers, lettered ones don't", () => {
  setFlightInfo(JSON.parse(readFileSync(new URL("../data/flights.json", import.meta.url))));
  assert.equal(flightLabel("IGO6526").flight, "6E 6526");
  assert.equal(flightLabel("IGO0612 ").flight, "6E 612", "leading zeros dropped");
  assert.equal(flightLabel("AXB1471").primary, "IX 1471");
  const lettered = flightLabel("IGO87MR");
  assert.equal(lettered.flight, null);
  assert.equal(lettered.primary, "IGO87MR");
  assert.equal(lettered.iata, "6E");
  assert.equal(flightLabel("VTSRK").primary, "VTSRK", "registrations as callsigns pass through");
  assert.equal(flightLabel("").primary, "");
  const r = flightLabel("IGO6545").route;
  assert.ok(r && r.codes[0] === "BLR", JSON.stringify(r));
});

test("search matches flight numbers, callsigns, registrations and route airports", () => {
  setFlightInfo(JSON.parse(readFileSync(new URL("../data/flights.json", import.meta.url))));
  const p = { callsign: "IGO6545", reg: "VT-ILW", hex: "800abc", type: "A21N" };
  for (const q of ["6E6545", "6e 6545", "IGO6545", "vt-ilw", "VTILW", "indigo", "BLR", ""]) assert.ok(matchesQuery(p, q), q);
  for (const q of ["6E6546", "AI 6545", "XYZ"]) assert.ok(!matchesQuery(p, q), q);
  assert.ok(looksLikeFlightNumber("6E 6545") && looksLikeFlightNumber("ai101"));
  assert.ok(!looksLikeFlightNumber("IGO87MR") && !looksLikeFlightNumber("BLR"));
});
