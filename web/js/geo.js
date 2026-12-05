// Geometry for tinyBLR. World coordinates are metres on a flat local plane
// centred on KIA's aerodrome reference point: x grows east, y grows SOUTH
// (so canvas transforms keep text unmirrored), z is height.
//
// The airport itself (terminals, taxiways, aprons, buildings, roads) comes
// from OpenStreetMap via scripts/osm_to_kia.py -> web/data/kia.json and is
// loaded by layout.js. The runways are also here so the flight code works
// without that file; they are the OSM centrelines, end to end.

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

// The two parallel runways, from OpenStreetMap (ways 33494874 and 758478003).
// Ends are the runway thresholds (without stopways); both are 4 km long and
// tilt very slightly (true heading ~089.5°/269.5°).
export const RUNWAYS = [
  { id: "09L/27R", name: "North runway", x0: -2186, y0: -1024, x1: 1805, y1: -990, width: 45 },
  { id: "09R/27L", name: "South runway", x0: -1768, y0: 908, x1: 2237, y1: 942, width: 60 },
].map((r) => ({ ...r, y: (r.y0 + r.y1) / 2, length: Math.hypot(r.x1 - r.x0, r.y1 - r.y0), angle: Math.atan2(r.y1 - r.y0, r.x1 - r.x0) }));

/** Centreline y of runway r at x. */
export function runwayY(r, x) {
  return r.y0 + ((x - r.x0) * (r.y1 - r.y0)) / (r.x1 - r.x0);
}

// Rough airside extent (the OSM aerodrome boundary is in kia.json).
export const AIRFIELD = { x0: -3300, x1: 3300, y0: -1500, y1: 1560 };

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
    const ry = runwayY(r, x);
    if (x >= r.x0 - 300 && x <= r.x1 + 300 && Math.abs(y - ry) <= maxOffset) {
      return { y: ry, runway: r };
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
