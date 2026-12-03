// Turning ADS-B records into smoothly moving aircraft.
import { toWorld, FT, KT, snapToRunway } from "./geo.js";

// ICAO airline prefix -> name and a simple livery (body, tail, stripe).
export const AIRLINES = {
  IGO: { name: "IndiGo", body: "#f4f5f8", tail: "#1f2a8a", stripe: "#1f2a8a" },
  AIC: { name: "Air India", body: "#f6f2ee", tail: "#c8102e", stripe: "#d4a017" },
  AXB: { name: "Air India Express", body: "#f6f2ee", tail: "#ea5b25", stripe: "#7b2d8e" },
  IAD: { name: "Air India Express", body: "#f6f2ee", tail: "#ea5b25", stripe: "#7b2d8e" },
  AKJ: { name: "Akasa Air", body: "#fbf7f2", tail: "#ff6a13", stripe: "#7a2f8f" },
  SEJ: { name: "SpiceJet", body: "#f7f7f7", tail: "#e2231a", stripe: "#f6b31b" },
  LLR: { name: "Alliance Air", body: "#f7f7f7", tail: "#c0392b", stripe: "#c0392b" },
  FLG: { name: "Fly91", body: "#f7f7f7", tail: "#0099a8", stripe: "#0099a8" },
  UAE: { name: "Emirates", body: "#f7f7f7", tail: "#d71920", stripe: "#d71920" },
  QTR: { name: "Qatar Airways", body: "#e9e6e8", tail: "#5c0632", stripe: "#5c0632" },
  ETD: { name: "Etihad", body: "#e8dcc6", tail: "#b38b59", stripe: "#8a6d3b" },
  SIA: { name: "Singapore Airlines", body: "#f7f7f7", tail: "#0b2f6b", stripe: "#f2a900" },
  BAW: { name: "British Airways", body: "#f7f7f7", tail: "#ce2333", stripe: "#1b3f8b" },
  DLH: { name: "Lufthansa", body: "#f7f7f7", tail: "#05164d", stripe: "#05164d" },
  AFR: { name: "Air France", body: "#f7f7f7", tail: "#002157", stripe: "#e2001a" },
  KLM: { name: "KLM", body: "#00a1de", tail: "#00a1de", stripe: "#ffffff" },
  THA: { name: "Thai Airways", body: "#f7f7f7", tail: "#5b2a86", stripe: "#d4a017" },
  MAS: { name: "Malaysia Airlines", body: "#f7f7f7", tail: "#0a2d6e", stripe: "#d0021b" },
  ALK: { name: "SriLankan", body: "#f7f7f7", tail: "#0a3a7a", stripe: "#e46a1b" },
  OMA: { name: "Oman Air", body: "#f7f7f7", tail: "#6b5b2c", stripe: "#6b5b2c" },
  GFA: { name: "Gulf Air", body: "#f7f7f7", tail: "#7a5c2e", stripe: "#7a5c2e" },
  SVA: { name: "Saudia", body: "#f7f7f7", tail: "#0d6b4f", stripe: "#0d6b4f" },
  JAL: { name: "Japan Airlines", body: "#f7f7f7", tail: "#ffffff", stripe: "#cc0000" },
  FDX: { name: "FedEx", body: "#f7f7f7", tail: "#4d148c", stripe: "#ff6600" },
  BDA: { name: "Blue Dart", body: "#f7f7f7", tail: "#1b3b8b", stripe: "#f2c500" },
};

const DEFAULT_LIVERY = { name: "", body: "#f2f2f2", tail: "#8a94a6", stripe: "#8a94a6" };

export function airlineFor(callsign) {
  const code = (callsign || "").trim().slice(0, 3).toUpperCase();
  return AIRLINES[code] ? { code, ...AIRLINES[code] } : { code: "", ...DEFAULT_LIVERY };
}

/** Rough size class from the ICAO type designator. */
export function sizeClass(type = "") {
  const t = type.toUpperCase();
  if (/^(A38|B74|B77|B78|A35|A33|A34|B76|IL7|C5)/.test(t)) return { scale: 1.45, wide: true };
  if (/^(AT[4-7]|DH8|Q4|CRJ|E1|E7|E9|DO2|C2|BE|PC)/.test(t)) return { scale: 0.72, wide: false };
  return { scale: 1, wide: false };
}

/** Normalise one adsb.lol / ADSBExchange v2 aircraft record. Returns null if
 *  it has no usable position. `nowMs` is when the document was fetched. */
export function normalize(ac, nowMs) {
  if (typeof ac?.lat !== "number" || typeof ac?.lon !== "number" || !ac.hex) return null;
  const onGround = ac.alt_baro === "ground";
  const altFt = onGround ? 0 : Number(ac.alt_geom ?? ac.alt_baro ?? 0) || 0;
  const seen = Number(ac.seen_pos ?? ac.seen ?? 0) || 0;
  const { x, y } = toWorld(ac.lat, ac.lon);
  const callsign = (ac.flight || "").trim();
  return {
    hex: String(ac.hex).toLowerCase(),
    callsign,
    reg: ac.r || "",
    type: ac.t || "",
    desc: ac.desc || "",
    x,
    y,
    onGround,
    altFt,
    // Height above the airfield, which sits ~3,000 ft above sea level.
    z: onGround ? 0 : Math.max(0, (altFt - 3000) * FT),
    gs: Number(ac.gs) || 0,
    track: Number(ac.track ?? ac.true_heading ?? 0) || 0,
    vrate: Number(ac.baro_rate ?? ac.geom_rate ?? 0) || 0, // ft/min
    squawk: ac.squawk || "",
    tObs: nowMs - seen * 1000,
  };
}

export function phaseOf(p) {
  const d = Math.hypot(p.x, p.y) / 1000;
  if (p.onGround) return p.gs > 40 ? (p.gs > 0 && p.accel < 0 ? "Landing roll" : "Takeoff roll") : p.gs > 3 ? "Taxiing" : "Parked";
  if (p.altFt < 12000 && d < 60) {
    if (p.vrate < -300) return "Arriving";
    if (p.vrate > 300) return "Departing";
  }
  return p.altFt > 20000 ? "Overflying" : "Nearby";
}

/** Keeps the latest observation per aircraft and produces smooth positions. */
export class Tracker {
  constructor() {
    this.planes = new Map();
  }

  update(records, nowMs) {
    const seen = new Set();
    for (const raw of records) {
      const obs = normalize(raw, nowMs);
      if (!obs) continue;
      seen.add(obs.hex);
      const prev = this.planes.get(obs.hex);
      if (prev) {
        obs.accel = prev.obs ? obs.gs - prev.obs.gs : 0;
        prev.obs = obs;
        prev.lastSeen = nowMs;
      } else {
        this.planes.set(obs.hex, { obs, disp: { x: obs.x, y: obs.y, z: obs.z, track: obs.track }, lastSeen: nowMs, born: nowMs });
      }
    }
    for (const [hex, p] of this.planes) {
      if (!seen.has(hex) && nowMs - p.lastSeen > 30_000) this.planes.delete(hex);
    }
  }

  /** Advance display positions to `nowMs`; dtSec is the frame time. */
  step(nowMs, dtSec) {
    const a = Math.min(1, dtSec * 2.5);
    for (const p of this.planes.values()) {
      const o = p.obs;
      const target = predict(o, nowMs);
      const d = p.disp;
      // Snap teleports (first fix, or a big correction) instead of sliding.
      if (Math.hypot(target.x - d.x, target.y - d.y) > 3000) Object.assign(d, target);
      d.x += (target.x - d.x) * a;
      d.y += (target.y - d.y) * a;
      d.z += (target.z - d.z) * a;
      d.track = lerpAngle(d.track, target.track, a);
    }
  }

  list() {
    return [...this.planes.values()].map((p) => ({ ...p.obs, ...p.disp, accel: p.obs.accel || 0 }));
  }
}

/** Dead-reckon an observation forward (max 20 s) along its track. */
export function predict(o, nowMs) {
  const dt = Math.max(0, Math.min(20, (nowMs - o.tObs) / 1000));
  const v = o.gs * KT;
  const rad = (o.track * Math.PI) / 180;
  let x = o.x + Math.sin(rad) * v * dt;
  let y = o.y - Math.cos(rad) * v * dt;
  let z = o.onGround ? 0 : Math.max(0, o.z + ((o.vrate * FT) / 60) * dt);
  if (o.onGround) {
    const snap = snapToRunway(x, y);
    if (snap && o.gs > 40) y = snap.y;
  }
  return { x, y, z, track: o.track };
}

export function lerpAngle(a, b, t) {
  const d = ((((b - a) % 360) + 540) % 360) - 180;
  return (a + d * t + 360) % 360;
}
