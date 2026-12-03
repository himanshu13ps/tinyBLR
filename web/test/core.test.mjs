// Run with: node --test web/test/
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { toWorld, toLatLon, makeCamera, project, unproject, istParts, snapToRunway, RUNWAYS, KIA } from "../js/geo.js";
import { normalize, Tracker, airlineFor, sizeClass, lerpAngle, phaseOf } from "../js/flights.js";
import { simulateAircraft, along } from "../js/sim.js";
import { departures, trainsAt } from "../js/metro.js";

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
  assert.equal(snapToRunway(0, r.y + 120).y, r.y);
  assert.equal(snapToRunway(0, 0), null);
});

test("simulation emits valid adsb.lol-style records with arrivals and departures", () => {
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
});

test("path interpolation", () => {
  const path = [{ x: 0, y: 0, z: 0, v: 10 }, { x: 100, y: 0, z: 0, v: 10 }, { x: 100, y: 0, z: 0, v: 0, hold: 5 }];
  const s = along(path, 5);
  assert.equal(s.x, 50);
  assert.equal(Math.round(s.track), 90);
  assert.equal(along(path, 12).done, false);
  assert.equal(along(path, 16).done, true);
});

test("metro schedule: trains run in service hours only", () => {
  const cfg = JSON.parse(readFileSync(new URL("../data/metro.json", import.meta.url)));
  const purple = cfg.lines.find((l) => l.id === "purple");
  const deps = departures(purple, cfg);
  assert.equal(deps[0], 5 * 3600);
  assert.ok(deps.at(-1) <= 23 * 3600);
  const rush = trainsAt(purple, cfg, 9 * 3600);
  const late = trainsAt(purple, cfg, 1 * 3600);
  assert.ok(rush.length > 20, `rush ${rush.length}`);
  assert.equal(late.length, 0);
  for (const t of rush) assert.ok(t.pos >= 0 && t.pos <= purple.stations.length - 1);
  // Interchanges exist between lines.
  const green = cfg.lines.find((l) => l.id === "green");
  assert.ok(purple.stations.includes("Majestic") && green.stations.includes("Majestic"));
});
