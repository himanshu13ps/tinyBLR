// Static scenery: the airfield, roads, fields, trees, buildings and the
// little Bengaluru in-jokes. Everything is in world metres (see geo.js).
import { RUNWAYS, AIRPORT, AIRFIELD, taxiwayY, project, groundTransform, scale, rng } from "./geo.js";

export const ROADS = {
  // From the terminal forecourt west between the runways, round the trumpet,
  // then south towards Hebbal and, eventually, Silk Board.
  airport: [
    { x: 1000, y: 320 },
    { x: -1000, y: 320 },
    { x: -2700, y: 320 },
    { x: -3500, y: 450 },
    { x: -4100, y: 1300 },
    { x: -4300, y: 3000 },
    { x: -4300, y: 6100 },
  ],
};

export const SILK_BOARD = { x: -4300, y: 6420 };
export const LAKE = { x: 900, y: 3300, rx: 1000, ry: 560 };
export const COFFEE = { x: 700, y: 360 };
export const PARKING = { x: -850, y: 400, w: 600, h: 240 };

const fieldRng = rng(1717);
const FIELDS = Array.from({ length: 90 }, () => {
  const w = 300 + fieldRng() * 900;
  const h = 300 + fieldRng() * 900;
  return {
    x: -7500 + fieldRng() * 15000,
    y: -5500 + fieldRng() * 13000,
    w,
    h,
    c: ["#8db35e", "#9bbd62", "#a8b86a", "#7ea956", "#b5a66a", "#94b05c"][Math.floor(fieldRng() * 6)],
  };
}).filter((f) => !nearAirfield(f.x + f.w / 2, f.y + f.h / 2, 600));

function nearAirfield(x, y, pad = 0) {
  return x > AIRFIELD.x0 - pad && x < AIRFIELD.x1 + pad && y > AIRFIELD.y0 - pad && y < AIRFIELD.y1 + pad;
}

function nearRoad(x, y, pad) {
  for (const pts of Object.values(ROADS)) {
    for (let i = 0; i < pts.length - 1; i++) {
      if (segDist(x, y, pts[i], pts[i + 1]) < pad) return true;
    }
  }
  return false;
}

export function segDist(px, py, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const L = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / L));
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

const treeRng = rng(4242);
export const TREES = [];
for (let i = 0; i < 1400 && TREES.length < 700; i++) {
  const x = -7000 + treeRng() * 14000;
  const y = -5000 + treeRng() * 12500;
  if (nearAirfield(x, y, 60) || nearRoad(x, y, 90)) continue;
  if (((x - LAKE.x) / (LAKE.rx + 60)) ** 2 + ((y - LAKE.y) / (LAKE.ry + 60)) ** 2 < 1) continue;
  TREES.push({ x, y, r: 22 + treeRng() * 26, h: 25 + treeRng() * 25, c: ["#3f7d3a", "#4a8b40", "#2f6b34", "#5b9a45"][Math.floor(treeRng() * 4)] });
}
// Rain trees along the forecourt (KIA's "terminal in a garden").
for (let i = 0; i < 26; i++) TREES.push({ x: -1000 + i * 80, y: 270 + (i % 2) * 110, r: 20, h: 30, c: "#3c8a45" });

const houseRng = rng(99);
export const HOUSES = [];
for (let i = 0; i < 700 && HOUSES.length < 160; i++) {
  // Villages and layouts towards the city in the south and west.
  const x = -7000 + houseRng() * 9500;
  const y = 1900 + houseRng() * 5200;
  if (nearAirfield(x, y, 150) || nearRoad(x, y, 120) || Math.hypot((x - LAKE.x) / 1.8, y - LAKE.y) < 750) continue;
  HOUSES.push({
    x,
    y,
    w: 40 + houseRng() * 60,
    d: 40 + houseRng() * 60,
    h: 10 + Math.floor(houseRng() * 5) * 8,
    c: ["#e8d5b5", "#f0c6a4", "#d7e3ee", "#f4e3a1", "#e6b8c2", "#cfe7c9"][Math.floor(houseRng() * 6)],
  });
}

function poly(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
}

function strokePath(ctx, pts, width, color, dash) {
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.setLineDash(dash || []);
  ctx.lineJoin = "round";
  ctx.lineCap = dash ? "butt" : "round";
  poly(ctx, pts);
  ctx.stroke();
  ctx.setLineDash([]);
}

/** Everything flat on the ground, drawn in a single iso transform. */
export function drawGround(ctx, cam, env) {
  groundTransform(ctx, cam);
  ctx.fillStyle = "#86ad59";
  ctx.fillRect(-9000, -7000, 18000, 16000);
  for (const f of FIELDS) {
    ctx.fillStyle = f.c;
    ctx.fillRect(f.x, f.y, f.w, f.h);
  }

  // Lake (not Bellandur: no foam).
  ctx.fillStyle = "#4f9cc9";
  ctx.beginPath();
  ctx.ellipse(LAKE.x, LAKE.y, LAKE.rx, LAKE.ry, 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#c9b98a";
  ctx.lineWidth = 25;
  ctx.stroke();

  // Airfield grass and perimeter.
  const af = AIRFIELD;
  ctx.fillStyle = "#9cc46a";
  ctx.fillRect(af.x0, af.y0, af.x1 - af.x0, af.y1 - af.y0);
  ctx.strokeStyle = "#d8d2c4";
  ctx.lineWidth = 8;
  ctx.strokeRect(af.x0, af.y0, af.x1 - af.x0, af.y1 - af.y0);

  // Apron and taxiways.
  const ap = AIRPORT.apron;
  ctx.fillStyle = "#b7b8b3";
  ctx.fillRect(ap.x, ap.y, ap.w, ap.h + 20);
  ctx.fillStyle = "#9d9e9a";
  const ty0 = taxiwayY(RUNWAYS[0]);
  const ty1 = taxiwayY(RUNWAYS[1]);
  for (const x of AIRPORT.crossTaxiways) ctx.fillRect(x - 14, ty0, 28, ty1 - ty0);
  ctx.fillRect(AIRPORT.crossTaxiways[0], AIRPORT.apronLane - 14, AIRPORT.crossTaxiways[1] - AIRPORT.crossTaxiways[0], 28);
  for (const r of RUNWAYS) {
    const ty = taxiwayY(r);
    ctx.fillStyle = "#9d9e9a";
    ctx.fillRect(r.x0, ty - 12, r.x1 - r.x0, 24);
    for (let x = r.x0; x <= r.x1; x += 800) ctx.fillRect(x - 12, Math.min(ty, r.y), 24, Math.abs(ty - r.y));
    // Yellow taxi centrelines.
    ctx.strokeStyle = "#e8c547";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(r.x0, ty);
    ctx.lineTo(r.x1, ty);
    ctx.stroke();
  }
  ctx.strokeStyle = "#e8c547";
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (const x of AIRPORT.crossTaxiways) {
    ctx.moveTo(x, ty0);
    ctx.lineTo(x, ty1);
  }
  ctx.moveTo(AIRPORT.crossTaxiways[0], AIRPORT.apronLane);
  ctx.lineTo(AIRPORT.crossTaxiways[1], AIRPORT.apronLane);
  // Lead-in lines to each gate.
  for (const g of AIRPORT.gates) {
    ctx.moveTo(g.x, AIRPORT.apronLane);
    ctx.lineTo(g.x, g.y);
  }
  ctx.stroke();

  // Runways with markings.
  for (const r of RUNWAYS) {
    const hw = r.width / 2;
    ctx.fillStyle = "#4a4d52";
    ctx.fillRect(r.x0 - 60, r.y - hw - 8, r.x1 - r.x0 + 120, r.width + 16);
    ctx.fillStyle = "#3a3d42";
    ctx.fillRect(r.x0, r.y - hw, r.x1 - r.x0, r.width);
    ctx.fillStyle = "#f2f2ee";
    for (let x = r.x0 + 250; x < r.x1 - 250; x += 90) ctx.fillRect(x, r.y - 1.2, 45, 2.4);
    for (const end of [r.x0 + 10, r.x1 - 60]) {
      for (let i = -3; i <= 3; i++) if (i) ctx.fillRect(end, r.y + i * 7 - 2, 50, 3.5);
    }
    for (const tz of [r.x0 + 400, r.x1 - 460]) {
      ctx.fillRect(tz, r.y - 14, 60, 6);
      ctx.fillRect(tz, r.y + 8, 60, 6);
    }
    // Designators, written along the runway.
    const [a, b] = r.id.split("/");
    ctx.save();
    ctx.font = "bold 24px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.translate(r.x0 + 120, r.y);
    ctx.rotate(Math.PI / 2);
    ctx.fillText(a, 0, 0);
    ctx.restore();
    ctx.save();
    ctx.font = "bold 24px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.translate(r.x1 - 120, r.y);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(b, 0, 0);
    ctx.restore();
  }

  // Roads.
  strokePath(ctx, ROADS.airport, 70, "#6d6a66");
  strokePath(ctx, ROADS.airport, 2, "#f3e9c6", [30, 30]);
  // Namma Metro Blue Line to the airport: forever "coming soon".
  strokePath(ctx, ROADS.airport.slice(1).map((p) => ({ x: p.x + 70, y: p.y + 70 })), 14, "#3b6fd1", [60, 40]);

  // Parking lot in front of T1.
  const pk = PARKING;
  ctx.fillStyle = "#8f8d88";
  ctx.fillRect(pk.x, pk.y, pk.w, pk.h);
  const carRng = rng(7);
  for (let i = 0; i < 56; i++) {
    ctx.fillStyle = ["#e0e0e0", "#c03a2b", "#2c3e50", "#f1c40f", "#7f8c8d", "#ffffff"][Math.floor(carRng() * 6)];
    ctx.fillRect(pk.x + 20 + (i % 14) * 41, pk.y + 20 + Math.floor(i / 14) * 52, 14, 28);
  }

  // Silk Board junction: a roundabout permanently full of cars.
  ctx.fillStyle = "#6d6a66";
  ctx.beginPath();
  ctx.arc(SILK_BOARD.x, SILK_BOARD.y, 260, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#86ad59";
  ctx.beginPath();
  ctx.arc(SILK_BOARD.x, SILK_BOARD.y, 120, 0, Math.PI * 2);
  ctx.fill();

  // Runway edge lights at night.
  if (env.night) {
    for (const r of RUNWAYS) {
      for (let x = r.x0; x <= r.x1; x += 120) {
        ctx.fillStyle = "#fff6c8";
        ctx.fillRect(x - 4, r.y - r.width / 2 - 6, 8, 8);
        ctx.fillRect(x - 4, r.y + r.width / 2 - 2, 8, 8);
      }
      ctx.fillStyle = "#4cff6a";
      for (let i = -3; i <= 3; i++) {
        ctx.fillRect(r.x0 - 6, r.y + i * 9 - 3, 8, 6);
        ctx.fillRect(r.x1 - 2, r.y + i * 9 - 3, 8, 6);
      }
    }
  }
  ctx.setTransform(cam.dpr, 0, 0, cam.dpr, 0, 0);
}

/** An extruded box: x..x+w east, y..y+d south, h tall. */
export function drawBox(ctx, cam, x, y, w, d, h, top, side, front) {
  const p = (px, py, pz) => project(cam, px, py, pz);
  const face = (pts, c) => {
    ctx.fillStyle = c;
    ctx.beginPath();
    pts.forEach((q, i) => (i ? ctx.lineTo(q.sx, q.sy) : ctx.moveTo(q.sx, q.sy)));
    ctx.closePath();
    ctx.fill();
  };
  face([p(x, y + d, 0), p(x + w, y + d, 0), p(x + w, y + d, h), p(x, y + d, h)], front || shade(side, 0.92));
  face([p(x + w, y, 0), p(x + w, y + d, 0), p(x + w, y + d, h), p(x + w, y, h)], side);
  face([p(x, y, h), p(x + w, y, h), p(x + w, y + d, h), p(x, y + d, h)], top);
}

export function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = (v) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
}

/** Depth-sortable sprites for buildings, trees and the tower. */
export function sceneSprites(cam, env, view) {
  const out = [];
  const s = scale(cam);
  for (const t of AIRPORT.terminals) {
    out.push({
      depth: t.x + t.w + t.y + t.d,
      draw: (ctx) => {
        drawBox(ctx, cam, t.x, t.y, t.w, t.d, t.h, t.roof, t.wall);
        // Window band, lit at night.
        const a = project(cam, t.x, t.y + t.d, t.h * 0.45);
        const b = project(cam, t.x + t.w, t.y + t.d, t.h * 0.45);
        ctx.strokeStyle = env.night ? "#ffd98a" : "#5f7f99";
        ctx.lineWidth = Math.max(1, t.h * 0.25 * s);
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
        if (t.garden) {
          const r = rng(31);
          for (let i = 0; i < 28; i++) {
            const q = project(cam, t.x + 40 + r() * (t.w - 80), t.y + 20 + r() * (t.d - 40), t.h);
            ctx.fillStyle = i % 3 ? "#3f8a3c" : "#2f7231";
            ctx.beginPath();
            ctx.arc(q.sx, q.sy - 6 * s * 10, Math.max(1.5, 14 * s), 0, Math.PI * 2);
            ctx.fill();
          }
        }
      },
    });
  }
  const tw = AIRPORT.tower;
  out.push({
    depth: tw.x + tw.y + 30,
    draw: (ctx) => {
      drawBox(ctx, cam, tw.x, tw.y, 24, 24, tw.h, "#ececec", "#c9c9c9");
      drawBox(ctx, cam, tw.x - 12, tw.y - 12, 48, 48, 16, "#3c4c5c", env.night ? "#ffe39a" : "#6fb0d8", env.night ? "#ffd06a" : "#8cc3e3");
      const top = project(cam, tw.x + 12, tw.y + 12, tw.h + 16 + 6);
      const blink = Math.floor(env.time / 600) % 2 === 0;
      ctx.fillStyle = blink ? "#ff3b30" : "#7a1d18";
      ctx.fillRect(top.sx - 1.5, top.sy - 3, 3, 3);
    },
  });
  for (const h of HOUSES) {
    if (!view.contains(h.x, h.y, 200)) continue;
    out.push({ depth: h.x + h.w + h.y + h.d, draw: (ctx) => drawBox(ctx, cam, h.x, h.y, h.w, h.d, h.h, shade(h.c, 1.05), shade(h.c, 0.8)) });
  }
  for (const t of TREES) {
    if (!view.contains(t.x, t.y, 100)) continue;
    out.push({
      depth: t.x + t.y,
      draw: (ctx) => {
        const base = project(cam, t.x, t.y, 0);
        const top = project(cam, t.x, t.y, t.h);
        const r = Math.max(1.2, t.r * s);
        ctx.fillStyle = "#6b4b2a";
        ctx.fillRect(base.sx - Math.max(0.5, r * 0.12), top.sy, Math.max(1, r * 0.24), base.sy - top.sy);
        ctx.fillStyle = env.night ? shade(t.c, 0.7) : t.c;
        ctx.beginPath();
        ctx.arc(top.sx, top.sy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,0.12)";
        ctx.beginPath();
        ctx.arc(top.sx - r * 0.3, top.sy - r * 0.3, r * 0.45, 0, Math.PI * 2);
        ctx.fill();
      },
    });
  }
  // The filter coffee stall, with steam.
  out.push({
    depth: COFFEE.x + COFFEE.y + 20,
    draw: (ctx) => {
      drawBox(ctx, cam, COFFEE.x, COFFEE.y, 16, 12, 8, "#c0392b", "#8e5a2b");
      const p = project(cam, COFFEE.x + 8, COFFEE.y + 6, 12);
      ctx.fillStyle = "rgba(255,255,255,0.7)";
      for (let i = 0; i < 3; i++) {
        const ph = (env.time / 900 + i / 3) % 1;
        ctx.globalAlpha = 1 - ph;
        ctx.fillRect(p.sx + Math.sin(ph * 6 + i) * 2, p.sy - ph * 18, 2, 2);
      }
      ctx.globalAlpha = 1;
    },
  });
  return out;
}

/** Screen-space labels (drawn on the crisp overlay canvas). */
export const LABELS = [
  { x: 400, y: 1250, text: "Kempegowda International Airport", sub: "BLR · VOBL", minZoom: 0 },
  { x: -590, y: 60, text: "T1", minZoom: 1.2, z: 30 },
  { x: 300, y: 60, text: "T2 · terminal in a garden", minZoom: 1.2, z: 40 },
  { x: 1012, y: 72, text: "ATC tower", minZoom: 1.6, z: 110 },
  { x: COFFEE.x, y: COFFEE.y, text: "☕ filter coffee", sub: "₹40 outside, ₹240 inside", minZoom: 2.6, z: 20 },
  { x: LAKE.x, y: LAKE.y, text: "a lake", sub: "not Bellandur · no foam", minZoom: 0.7 },
  { x: SILK_BOARD.x, y: SILK_BOARD.y, text: "Silk Board junction", sub: "not to scale · ETA: yes", minZoom: 0.4 },
  { x: -3800, y: 900, text: "Namma Metro Blue Line", sub: "coming soon™", minZoom: 0.9 },
  { x: -4250, y: 4600, text: "↓ to Hebbal, MG Road", sub: "40 km · 2 hrs · 'meter illa, ₹800 aagutte'", minZoom: 0.7 },
];
