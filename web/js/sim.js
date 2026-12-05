// A believable stand-in for live data: arrivals and departures on the KIA
// runways plus a few overflights, all derived from the clock so every viewer
// sees the same sky. Output uses the adsb.lol v2 record format so it goes
// through exactly the same pipeline as live data.
import { RUNWAYS, runwayY, toLatLon, FT, KT, rng } from "./geo.js";
import { layout, taxiRoute } from "./layout.js";

const FLEET = [
  ["IGO", ["A20N", "A21N", "A320", "AT76"], 0.42],
  ["AIC", ["A20N", "A21N", "B788", "A359"], 0.16],
  ["AXB", ["B38M", "B738"], 0.1],
  ["AKJ", ["B38M"], 0.08],
  ["SEJ", ["B738", "DH8D"], 0.04],
  ["LLR", ["AT76"], 0.03],
  ["UAE", ["B77W", "A388"], 0.04],
  ["QTR", ["A359", "B788"], 0.03],
  ["SIA", ["A359"], 0.02],
  ["ETD", ["B789"], 0.02],
  ["BAW", ["B789"], 0.01],
  ["DLH", ["A359"], 0.01],
  ["AFR", ["B77W"], 0.01],
  ["FDX", ["B77L"], 0.01],
  ["BDA", ["B752"], 0.01],
];

function pickFlight(r) {
  let u = r();
  let row = FLEET[0];
  for (const f of FLEET) {
    if ((u -= f[2]) <= 0) {
      row = f;
      break;
    }
  }
  const [code, types] = row;
  const num = String(100 + Math.floor(r() * 8900));
  const type = types[Math.floor(r() * types.length)];
  const hex = (0x800000 + Math.floor(r() * 0xffff)).toString(16);
  return { callsign: code + num, type, hex, reg: "VT-" + String.fromCharCode(65 + Math.floor(r() * 26), 65 + Math.floor(r() * 26), 65 + Math.floor(r() * 26)) };
}

// Piecewise-linear path: [{x, y, z, v (m/s)}]; returns state at time t (s).
export function along(path, t) {
  let elapsed = 0;
  let lastTrack = path[0].track ?? 90; // heading kept while stationary
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i];
    const b = path[i + 1];
    const dist = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    // `back` marks a pushback: the aircraft moves tail first.
    const segTrack = Math.hypot(b.x - a.x, b.y - a.y) > 0.5 ? ((Math.atan2(b.x - a.x, -(b.y - a.y)) * 180) / Math.PI + (b.back ? 540 : 360)) % 360 : lastTrack;
    const vAvg = Math.max(1, (a.v + b.v) / 2);
    const dur = b.hold ?? dist / vAvg;
    if (t <= elapsed + dur) {
      const f = dur === 0 ? 1 : (t - elapsed) / dur;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const moving = dist > 0.5;
      return {
        x: a.x + dx * f,
        y: a.y + dy * f,
        z: a.z + (b.z - a.z) * f,
        v: b.hold ? 0 : a.v + (b.v - a.v) * f,
        track: moving ? segTrack : lastTrack,
        vz: dur > 0 ? (b.z - a.z) / dur : 0,
        done: false,
      };
    }
    elapsed += dur;
    lastTrack = segTrack;
  }
  return { ...path[path.length - 1], done: true };
}

export function pathDuration(path) {
  let total = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i];
    const b = path[i + 1];
    total += b.hold ?? Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / Math.max(1, (a.v + b.v) / 2);
  }
  return total;
}

const GLIDE = Math.tan((3 * Math.PI) / 180);

// Points along runway r, `along` metres from its west end.
function onRunway(r, along, z, v) {
  const x = r.x0 + Math.cos(r.angle) * along;
  return { x, y: runwayY(r, x), z, v };
}

const taxiPts = (nodes, v) => nodes.map((n) => ({ x: n.x, y: n.y, z: 0, v }));

/** dir = +1 for eastbound (rwy 09), -1 for westbound (rwy 27). */
function arrivalPath(ri, dir, gate, r) {
  const rwy = RUNWAYS[ri];
  const thrAlong = dir > 0 ? 300 : rwy.length - 300; // touchdown point
  const thr = onRunway(rwy, thrAlong, 0, 140 * KT);
  const far = 32000;
  const jitter = (r() - 0.5) * 6000;
  const path = [
    { x: thr.x - dir * far, y: thr.y + jitter, z: 2700, v: 230 * KT },
    { x: thr.x - dir * 16000, y: thr.y, z: 16000 * GLIDE, v: 170 * KT },
    thr,
  ];
  const route = layout && gate && taxiRoute(layout, ri, dir, gate, "arr");
  if (!route) {
    // No airport layout: roll out and vacate at the far end.
    path.push(onRunway(rwy, thrAlong + dir * 2400, 0, 15 * KT));
    return path;
  }
  const exit = route.exit;
  path.push({ x: exit.x - dir * 60, y: runwayY(rwy, exit.x - dir * 60), z: 0, v: 22 * KT });
  path.push(...taxiPts(route.nodes, 16 * KT));
  path.push({ x: gate.x, y: gate.y, z: 0, v: 3 * KT });
  path.push({ x: gate.x, y: gate.y, z: 0, v: 0, hold: 90 });
  return path;
}

function departurePath(ri, dir, gate) {
  const rwy = RUNWAYS[ri];
  const route = layout && gate && taxiRoute(layout, ri, dir, gate, "dep");
  let startAlong = dir > 0 ? 60 : rwy.length - 60;
  const path = [];
  if (route) {
    const entry = route.entry;
    startAlong = Math.hypot(entry.x - rwy.x0, entry.y - rwy.y0);
    const push = route.nodes[0];
    const noseIn = ((Math.atan2(-gate.nx, gate.ny) * 180) / Math.PI + 360) % 360;
    path.push(
      { x: gate.x, y: gate.y, z: 0, v: 0, track: noseIn },
      { x: gate.x, y: gate.y, z: 0, v: 0, hold: 40 },
      { x: push.x, y: push.y, z: 0, v: 3 * KT, back: true },
      { x: push.x, y: push.y, z: 0, v: 0, hold: 15 },
      ...taxiPts(route.nodes.slice(1), 15 * KT),
    );
  }
  const start = onRunway(rwy, startAlong, 0, 6 * KT);
  const rotateAlong = startAlong + dir * 1900;
  const rot = onRunway(rwy, rotateAlong, 0, 150 * KT);
  path.push(start, { ...start, v: 0, hold: 25 }, rot);
  path.push({ x: rot.x + dir * 9000, y: rot.y + (rwy.y < 0 ? -1500 : 1500), z: 1400, v: 220 * KT });
  path.push({ x: rot.x + dir * 40000, y: rot.y + (rwy.y < 0 ? -12000 : 12000), z: 6000, v: 290 * KT });
  return path;
}

function overflightPath(r) {
  const ang = r() * Math.PI * 2;
  const off = (r() - 0.5) * 30000;
  const L = 90000;
  const cx = Math.cos(ang);
  const cy = Math.sin(ang);
  const z = (33000 + Math.floor(r() * 6) * 1000 - 3000) * FT;
  return [
    { x: -cx * L - cy * off, y: -cy * L + cx * off, z, v: 470 * KT },
    { x: cx * L - cy * off, y: cy * L + cx * off, z, v: 470 * KT },
  ];
}

const SLOT = 110; // seconds between movements of each kind

/** Simulated aircraft at wall-clock `nowMs` in adsb.lol v2 record format. */
export function simulateAircraft(nowMs) {
  const t = nowMs / 1000;
  // Runway direction flips every 3 hours so both ends get used.
  const dir = Math.floor(t / 10800) % 2 === 0 ? -1 : 1;
  const out = [];
  const emit = (f, s) => {
    const ll = toLatLon(s.x, s.y);
    out.push({
      hex: f.hex,
      flight: f.callsign.padEnd(8),
      r: f.reg,
      t: f.type,
      lat: ll.lat,
      lon: ll.lon,
      alt_baro: s.z < 1 ? "ground" : Math.round(s.z / FT + 3000),
      gs: Math.round(s.v / KT),
      track: Math.round(s.track),
      baro_rate: Math.round(((s.vz || 0) / FT) * 60),
      seen_pos: 0,
      sim: true,
    });
  };
  const gates = layout?.gates || [];
  for (const kind of ["arr", "dep"]) {
    const base = Math.floor(t / SLOT);
    for (let k = base - 14; k <= base; k++) {
      const r = rng(k * 7919 + (kind === "arr" ? 1 : 2));
      const f = pickFlight(r);
      const ri = kind === "arr" ? (k % 2 === 0 ? 0 : 1) : k % 2 === 0 ? 1 : 0;
      const gate = gates.length ? gates[(k * 7 + (kind === "arr" ? 0 : Math.floor(gates.length / 2))) % gates.length] : null;
      const path = kind === "arr" ? arrivalPath(ri, dir, gate, r) : departurePath(ri, dir, gate);
      if (kind === "dep" && !gate) continue;
      const rel = t - (k * SLOT + (kind === "dep" ? SLOT / 2 : 0));
      if (rel < 0) continue;
      const s = along(path, rel);
      if (!s.done) emit(f, s);
    }
  }
  const obase = Math.floor(t / 400);
  for (let k = obase - 1; k <= obase; k++) {
    const r = rng(k * 104729 + 3);
    const f = pickFlight(r);
    const path = overflightPath(r);
    const s = along(path, t - k * 400);
    if (!s.done) emit(f, s);
  }
  return out;
}
