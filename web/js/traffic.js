// Road traffic. This is not live data (nobody publishes that openly): it is a
// tiny car-following model with cabs, cars, autos and the odd cow, running on
// the airport's real one-way approach roads from OpenStreetMap.
import { project, scale, rng, istParts } from "./geo.js";

const KINDS = [
  { kind: "cab", w: 3, l: 6, body: "#f2f2f2", top: "#d9d9d9", vmax: 22, p: 0.45 },
  { kind: "car", w: 3, l: 6, body: "#c0392b", top: "#9b2f22", vmax: 24, p: 0.25 },
  { kind: "suv", w: 3.2, l: 6.5, body: "#2c3e50", top: "#22313f", vmax: 24, p: 0.12 },
  { kind: "auto", w: 2.6, l: 4.5, top: "#1f1f1f", body: "#2bb24c", hood: "#f6d02f", vmax: 11, p: 0.13 },
  { kind: "bike", w: 1.4, l: 3, body: "#333", top: "#c0392b", vmax: 16, p: 0.05 },
];

function pickKind(r) {
  let u = r();
  for (const k of KINDS) if ((u -= k.p) <= 0) return k;
  return KINDS[0];
}

function buildPath(pts) {
  pts = pts.map((p) => (Array.isArray(p) ? { x: p[0], y: p[1] } : p));
  const segs = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    segs.push({ a, b, len, start: total });
    total += len;
  }
  return { segs, total };
}

export function pointAt(path, s, laneOffset = 0) {
  s = Math.max(0, Math.min(path.total, s));
  let seg = path.segs[path.segs.length - 1];
  for (const g of path.segs) {
    if (s <= g.start + g.len) {
      seg = g;
      break;
    }
  }
  const f = (s - seg.start) / (seg.len || 1);
  const dx = (seg.b.x - seg.a.x) / (seg.len || 1);
  const dy = (seg.b.y - seg.a.y) / (seg.len || 1);
  // Lane offset to the left of travel (India drives on the left).
  return { x: seg.a.x + dx * f * seg.len + dy * laneOffset, y: seg.a.y + dy * f * seg.len - dx * laneOffset, angle: Math.atan2(dy, dx) };
}

export class Traffic {
  /** paths: one-way roads as [[x, y], ...] in the direction of travel. */
  constructor(paths = [], seed = 11) {
    this.r = rng(seed);
    this.lanes = paths.map((pts) => ({ road: buildPath(pts), dir: 1, offset: 2, cars: [] })).filter((l) => l.road.total > 0);
    for (const lane of this.lanes) {
      for (let s = 30; s < lane.road.total; s += 50 + this.r() * 140) {
        const k = pickKind(this.r);
        lane.cars.push({ s, v: k.vmax * 0.8, k, honk: 0 });
      }
    }
    this.cow = null;
    this.honks = [];
  }

  step(dt, nowMs) {
    dt = Math.min(dt, 0.1);
    const h = istParts(nowMs).hours;
    const rush = (h >= 8 && h < 11) || (h >= 17 && h < 21) ? 0.55 : 1;

    // A cow occasionally wanders across the longest road.
    const main = this.lanes.reduce((a, l) => (!a || l.road.total > a.road.total ? l : a), null);
    if (!main) return;
    if (!this.cow && main.road.total > 1500 && this.r() < dt / 45) this.cow = { lane: main, s: 600 + this.r() * (main.road.total - 1200), t: 0, dur: 14 };
    if (this.cow) {
      this.cow.t += dt;
      if (this.cow.t > this.cow.dur) this.cow = null;
    }

    for (const lane of this.lanes) {
      lane.cars.sort((a, b) => a.s - b.s);
      for (let i = 0; i < lane.cars.length; i++) {
        const c = lane.cars[i];
        const ahead = lane.cars[i + 1];
        let gap = ahead ? ahead.s - c.s - (ahead.k.l + c.k.l) / 2 : Infinity;
        if (this.cow && this.cow.lane === lane && this.cow.s > c.s) gap = Math.min(gap, this.cow.s - c.s - 8);
        const want = c.k.vmax * rush;
        const safe = Math.max(0, (gap - 4) / 1.6);
        const target = Math.min(want, safe);
        c.v += Math.max(-8 * dt, Math.min(2.5 * dt, target - c.v));
        if (gap < 6 && c.v < 1 && this.r() < dt * 0.15) {
          const p = pointAt(lane.road, c.s, lane.offset);
          this.honks.push({ x: p.x, y: p.y, t: 0 });
        }
        c.s += Math.max(0, c.v) * dt;
      }
      // Recycle vehicles that reached the end into the start of the lane.
      for (const c of lane.cars) {
        if (c.s > lane.road.total) {
          c.s -= lane.road.total;
          c.k = pickKind(this.r);
          c.v = c.k.vmax * 0.6;
        }
      }
    }
    for (const hk of this.honks) hk.t += dt;
    this.honks = this.honks.filter((hk) => hk.t < 1.2).slice(-12);
  }

  sprites(cam, view, env) {
    const out = [];
    const s = scale(cam);
    for (const lane of this.lanes) {
      for (const c of lane.cars) {
        const p = pointAt(lane.road, c.s, lane.offset);
        if (!view.contains(p.x, p.y, 50)) continue;
        const angle = p.angle;
        out.push({ depth: p.x + p.y, draw: (ctx) => drawVehicle(ctx, cam, p.x, p.y, angle, c.k, env) });
      }
    }
    if (this.cow) {
      const f = this.cow.t / this.cow.dur;
      const p = pointAt(this.cow.lane.road, this.cow.s, -20 + 40 * f);
      out.push({
        depth: p.x + p.y,
        draw: (ctx) => {
          const q = project(cam, p.x, p.y, 2);
          const r = Math.max(1.5, 4 * s * 8);
          ctx.fillStyle = "#f4f1ea";
          ctx.fillRect(q.sx - r, q.sy - r * 0.6, r * 2, r * 1.1);
          ctx.fillStyle = "#5a4636";
          ctx.fillRect(q.sx + r * 0.6, q.sy - r, r * 0.7, r * 0.7);
        },
        label: { x: p.x, y: p.y, text: "🐄 traffic police" },
      });
    }
    return out;
  }
}

export function drawVehicle(ctx, cam, x, y, angle, k, env) {
  const s = scale(cam);
  // Vehicles are exaggerated 2x so they read at airport scale.
  const L = k.l * 2;
  const W = k.w * 2;
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const corner = (u, v) => project(cam, x + ca * u - sa * v, y + sa * u + ca * v, 0);
  const pts = [corner(-L / 2, -W / 2), corner(L / 2, -W / 2), corner(L / 2, W / 2), corner(-L / 2, W / 2)];
  const h = Math.max(1, 4.5 * s * 2);
  ctx.fillStyle = k.body;
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.sx, p.sy - h) : ctx.moveTo(p.sx, p.sy - h)));
  ctx.closePath();
  ctx.fill();
  if (k.kind === "auto") {
    const c = project(cam, x, y, 0);
    ctx.fillStyle = k.hood;
    ctx.fillRect(c.sx - Math.max(0.8, W * s * 0.4), c.sy - h - Math.max(1, h * 0.5), Math.max(1.6, W * s * 0.8), Math.max(1, h * 0.5));
  }
  if (env.night) {
    const f = project(cam, x + ca * L * 0.6, y + sa * L * 0.6, 0);
    ctx.fillStyle = "rgba(255,240,180,0.9)";
    ctx.fillRect(f.sx - 1, f.sy - h - 1, 2, 2);
  }
}
