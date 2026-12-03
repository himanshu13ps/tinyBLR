// Geometry for tinyBLR. World coordinates are metres on a flat local plane
// centred on KIA's aerodrome reference point: x grows east, y grows SOUTH
// (so canvas transforms keep text unmirrored), z is height.
//
// The airport layout below is an artist's impression at roughly the right
// scale. Live aircraft are drawn at their true positions, and aircraft rolling
// on a runway are snapped to its centreline (as Tiny SFO does with taxi lines),
// which hides small layout errors. To calibrate against OpenStreetMap, adjust
// RUNWAYS and AIRPORT only.

export const KIA = { lat: 13.1979, lon: 77.7063, elevationFt: 3000 };

const M_PER_DEG_LAT = 110_574;
const M_PER_DEG_LON = 111_320 * Math.cos((KIA.lat * Math.PI) / 180);

export function toWorld(lat, lon) {
  return { x: (lon - KIA.lon) * M_PER_DEG_LON, y: -(lat - KIA.lat) * M_PER_DEG_LAT };
}

export function toLatLon(x, y) {
  return { lat: KIA.lat - y / M_PER_DEG_LAT, lon: KIA.lon + x / M_PER_DEG_LON };
}

export const FT = 0.3048;
export const KT = 0.514444; // m/s per knot

// Two parallel east–west runways, ~4 km long, 60 m wide.
// The terminal area sits between them and the access road comes in from the west.
export const RUNWAYS = [
  { id: "09L/27R", name: "North runway", y: -1050, x0: -1600, x1: 2400, width: 60 },
  { id: "09R/27L", name: "South runway", y: 1050, x0: -1600, x1: 2400, width: 60 },
];

export const AIRFIELD = { x0: -2200, x1: 3000, y0: -1450, y1: 1450 };

export const AIRPORT = {
  apron: { x: -1100, y: -620, w: 2200, h: 620 },
  // Cross taxiways linking both parallel taxiways around the terminal area.
  crossTaxiways: [-1350, 1350],
  apronLane: -420,
  terminals: [
    { id: "T1", x: -850, y: 10, w: 520, d: 180, h: 26, roof: "#d9d4c7", wall: "#b9b2a1" },
    { id: "T2", x: -200, y: 10, w: 1000, d: 220, h: 34, roof: "#6fa25a", wall: "#a7896a", garden: true },
  ],
  tower: { x: 1000, y: 60, h: 80 },
  // Gates: where taxiing aircraft park (sim) and where you see parked planes.
  gates: [-960, -800, -640, -480, -320, -160, 0, 160, 320, 480, 640, 800, 960].map((x) => ({ x, y: -90 })),
};

export function taxiwayY(r) {
  return r.y + (r.y < 0 ? 220 : -220);
}

// Iso projection with a 2:1 diamond. k = pixels per metre at zoom 1.
export function makeCamera(width, height) {
  return { cx: 0, cy: 0, zoom: 1, k: 0.11, width, height, dpr: 1 };
}

export function scale(cam) {
  return cam.k * cam.zoom;
}

/** World (x east, y south, z up, metres) to CSS pixels. */
export function project(cam, x, y, z = 0) {
  const s = scale(cam);
  const dx = x - cam.cx;
  const dy = y - cam.cy;
  return {
    sx: cam.width / 2 + (dx - dy) * s,
    sy: cam.height / 2 + (dx + dy) * s * 0.5 - z * s * 0.9,
  };
}

/** Inverse of project() for z = 0. */
export function unproject(cam, sx, sy) {
  const s = scale(cam);
  const a = (sx - cam.width / 2) / s; // dx - dy
  const b = (sy - cam.height / 2) / (s * 0.5); // dx + dy
  return { x: cam.cx + (a + b) / 2, y: cam.cy + (b - a) / 2 };
}

/** Canvas transform that draws world-plane (z = 0) shapes in metres. */
export function groundTransform(ctx, cam, z = 0) {
  const s = scale(cam);
  const o = project(cam, 0, 0, z);
  const d = cam.dpr;
  ctx.setTransform(s * d, 0.5 * s * d, -s * d, 0.5 * s * d, o.sx * d, o.sy * d);
}

/** Visual height: true height near the ground, compressed above 1.5 km so
 *  cruising aircraft don't fly off the top of the screen. */
export function visualHeight(zMetres) {
  if (zMetres <= 1500) return Math.max(0, zMetres);
  return 1500 + (zMetres - 1500) * 0.08;
}

/** Screen-space heading for a true track (degrees clockwise from north). */
export function trackToWorldAngle(trackDeg) {
  // In world coords north is -y, east is +x: angle measured from +x axis.
  return ((trackDeg - 90) * Math.PI) / 180;
}

/** If an aircraft is on the ground and close to a runway centreline, return
 *  the snapped y (and runway); otherwise null. */
export function snapToRunway(x, y, maxOffset = 400) {
  for (const r of RUNWAYS) {
    if (x >= r.x0 - 300 && x <= r.x1 + 300 && Math.abs(y - r.y) <= maxOffset) {
      return { y: r.y, runway: r };
    }
  }
  return null;
}

export function distanceKm(x, y) {
  return Math.hypot(x, y) / 1000;
}

/** Deterministic PRNG (mulberry32) so the scenery is the same for everyone. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Wall-clock parts in India Standard Time regardless of the viewer's zone. */
export function istParts(ms = Date.now()) {
  const d = new Date(ms + 5.5 * 3600 * 1000);
  return {
    hours: d.getUTCHours(),
    minutes: d.getUTCMinutes(),
    seconds: d.getUTCSeconds() + d.getUTCMilliseconds() / 1000,
    secondsOfDay: d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds() + d.getUTCMilliseconds() / 1000,
  };
}
