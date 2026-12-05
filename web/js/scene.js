// Static scenery, drawn from the OpenStreetMap layout (layout.js): runways,
// taxiways, aprons, terminals, buildings, roads, water. Everything is in
// world metres (see geo.js). Flat layers are prebuilt as Path2D once and
// stroked/filled under a single iso transform each frame.
import { RUNWAYS, project, groundTransform, scale, rng } from "./geo.js";
import { signedArea, pointInRing } from "./layout.js";

// Buildings are drawn taller than life so they read at airport scale.
const BUILDING_LIFT = 1.6;

const ROAD_COLORS = { motorway: "#5f5c59", trunk: "#615e5a", primary: "#68655f", secondary: "#6f6c66", tertiary: "#77736c", unclassified: "#7c786f", service: "#837f76" };

let built = null;

function ringPath(rings, path = new Path2D()) {
  for (const r of rings) {
    if (r.length < 3) continue;
    path.moveTo(r[0][0], r[0][1]);
    for (let i = 1; i < r.length; i++) path.lineTo(r[i][0], r[i][1]);
    path.closePath();
  }
  return path;
}

function linePath(lines, path = new Path2D()) {
  for (const l of lines) {
    if (l.length < 2) continue;
    path.moveTo(l[0][0], l[0][1]);
    for (let i = 1; i < l.length; i++) path.lineTo(l[i][0], l[i][1]);
  }
  return path;
}

/** Prepare paths, scattered trees and fields for a layout. */
export function buildScene(L) {
  const roadsByStyle = new Map();
  for (const r of L.roads) {
    const key = `${r.k}|${r.w.toFixed(1)}`;
    if (!roadsByStyle.has(key)) roadsByStyle.set(key, { w: r.w, k: r.k, lines: [] });
    roadsByStyle.get(key).lines.push(r.pts);
  }
  const taxiByWidth = new Map();
  for (const t of L.taxiways) {
    if (!taxiByWidth.has(t.w)) taxiByWidth.set(t.w, []);
    taxiByWidth.get(t.w).push(t.pts);
  }

  // Occupancy grid (25 m cells) so trees and fields keep off the built-up bits.
  const CELL = 25;
  const G = { x0: -6000, y0: -4600, w: 480, h: 368 };
  const occ = new Uint8Array(G.w * G.h);
  const mark = (x, y, r) => {
    const c0 = Math.floor((x - r - G.x0) / CELL);
    const c1 = Math.floor((x + r - G.x0) / CELL);
    const r0 = Math.floor((y - r - G.y0) / CELL);
    const r1 = Math.floor((y + r - G.y0) / CELL);
    for (let j = Math.max(0, r0); j <= Math.min(G.h - 1, r1); j++) for (let i = Math.max(0, c0); i <= Math.min(G.w - 1, c1); i++) occ[j * G.w + i] = 1;
  };
  const markLine = (pts, r) => {
    for (let k = 0; k < pts.length - 1; k++) {
      const [ax, ay] = pts[k];
      const [bx, by] = pts[k + 1];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / CELL));
      for (let s = 0; s <= n; s++) mark(ax + ((bx - ax) * s) / n, ay + ((by - ay) * s) / n, r);
    }
  };
  const markRing = (ring, pad) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of ring) (x0 = Math.min(x0, x)), (y0 = Math.min(y0, y)), (x1 = Math.max(x1, x)), (y1 = Math.max(y1, y));
    for (let y = y0 - pad; y <= y1 + pad; y += CELL / 2) for (let x = x0 - pad; x <= x1 + pad; x += CELL / 2) if (pad > 0 || pointInRing(x, y, ring)) mark(x, y, 0);
  };
  const free = (x, y) => {
    const i = Math.floor((x - G.x0) / CELL);
    const j = Math.floor((y - G.y0) / CELL);
    return i >= 0 && j >= 0 && i < G.w && j < G.h && !occ[j * G.w + i];
  };
  for (const r of L.roads) markLine(r.pts, r.w / 2 + 8);
  for (const t of L.taxiways) markLine(t.pts, t.w / 2 + 40);
  for (const r of L.runways) markLine(r.pts, 160);
  for (const a of L.aprons) markRing(a, 0);
  for (const b of L.buildings) markRing(b.ring, 10);
  for (const t of L.terminals) markRing(t.ring, 20);
  for (const w of L.water) markRing(w, 0);
  for (const p of L.parking) markRing(p, 0);
  const boundary = L.boundary && L.boundary.length > 2 ? L.boundary : null;
  const airside = (x, y) => boundary && pointInRing(x, y, boundary);

  // Farm plots around the airport (OSM has few mapped), then trees.
  const fr = rng(1717);
  const fields = [];
  for (let i = 0; i < 260 && fields.length < 140; i++) {
    const w = 200 + fr() * 500;
    const h = 200 + fr() * 500;
    const x = -6000 + fr() * 12000;
    const y = -4600 + fr() * 9200;
    if (airside(x + w / 2, y + h / 2) || !free(x + w / 2, y + h / 2)) continue;
    fields.push({ x, y, w, h, c: ["#8db35e", "#9bbd62", "#a8b86a", "#7ea956", "#b5a66a", "#94b05c"][Math.floor(fr() * 6)] });
  }
  const tr = rng(4242);
  const trees = [];
  for (let i = 0; i < 9000 && trees.length < 1500; i++) {
    const x = -6000 + tr() * 12000;
    const y = -4600 + tr() * 9200;
    if (!free(x, y)) continue;
    // Inside the airport fence only the landside gardens get trees.
    if (airside(x, y) && !(y > -170 && y < 560 && x > -2600 && x < 1650)) continue;
    trees.push({ x, y, r: 12 + tr() * 16, h: 14 + tr() * 16, c: ["#3f7d3a", "#4a8b40", "#2f6b34", "#5b9a45"][Math.floor(tr() * 4)] });
  }

  built = {
    L,
    boundary: boundary ? ringPath([boundary]) : null,
    green: ringPath(L.green),
    water: ringPath(L.water),
    parking: ringPath(L.parking),
    aprons: ringPath(L.aprons),
    roads: [...roadsByStyle.values()].sort((a, b) => b.w - a.w).map((s) => ({ ...s, path: linePath(s.lines) })),
    roadCentre: linePath(L.roads.filter((r) => r.w >= 10).map((r) => r.pts)),
    taxi: [...taxiByWidth.entries()].map(([w, lines]) => ({ w, path: linePath(lines) })),
    taxiCentre: linePath(L.taxiways.map((t) => t.pts)),
    stopways: linePath(L.stopways.map((s) => s.pts)),
    fields,
    trees,
    garden: gardenTrees(L),
  };
  return built;
}

function gardenTrees(L) {
  // T2 is "the terminal in a garden": scatter trees on its roof.
  const out = [];
  const t2 = L.terminals.find((t) => t.ref === "T2");
  if (!t2) return out;
  const r = rng(31);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of t2.ring) (x0 = Math.min(x0, x)), (y0 = Math.min(y0, y)), (x1 = Math.max(x1, x)), (y1 = Math.max(y1, y));
  for (let i = 0; i < 400 && out.length < 60; i++) {
    const x = x0 + r() * (x1 - x0);
    const y = y0 + r() * (y1 - y0);
    if (pointInRing(x, y, t2.ring)) out.push({ x, y });
  }
  return out;
}

/** Everything flat on the ground, drawn in a single iso transform. */
export function drawGround(ctx, cam, env) {
  const B = built;
  groundTransform(ctx, cam);
  ctx.fillStyle = "#86ad59";
  ctx.fillRect(-9000, -7500, 18000, 15000);
  for (const f of B.fields) {
    ctx.fillStyle = f.c;
    ctx.fillRect(f.x, f.y, f.w, f.h);
  }
  ctx.fillStyle = "#7fae57";
  ctx.fill(B.green);

  // The airfield: mown grass inside the perimeter wall.
  if (B.boundary) {
    ctx.fillStyle = "#9cc46a";
    ctx.fill(B.boundary);
    ctx.strokeStyle = "#d8d2c4";
    ctx.lineWidth = 6;
    ctx.stroke(B.boundary);
  }
  ctx.fillStyle = "#4f9cc9";
  ctx.fill(B.water);
  ctx.strokeStyle = "#c9b98a";
  ctx.lineWidth = 6;
  ctx.stroke(B.water);

  // Roads, then car parks.
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const r of B.roads) {
    ctx.strokeStyle = ROAD_COLORS[r.k] || "#77736c";
    ctx.lineWidth = r.w;
    ctx.stroke(r.path);
  }
  ctx.strokeStyle = "rgba(243,233,198,0.55)";
  ctx.lineWidth = 0.6;
  ctx.setLineDash([6, 8]);
  ctx.stroke(B.roadCentre);
  ctx.setLineDash([]);
  ctx.fillStyle = "#8f8d88";
  ctx.fill(B.parking);

  // Aprons, taxiways (with yellow centrelines), stopways.
  ctx.fillStyle = "#b9bab5";
  ctx.fill(B.aprons, "evenodd");
  ctx.strokeStyle = "#a3a49f";
  for (const t of B.taxi) {
    ctx.lineWidth = t.w;
    ctx.stroke(t.path);
  }
  ctx.lineCap = "butt";
  ctx.strokeStyle = "#5a5d60";
  ctx.lineWidth = 45;
  ctx.stroke(B.stopways);
  ctx.strokeStyle = "#e8c547";
  ctx.lineWidth = 1.2;
  ctx.stroke(B.taxiCentre);

  // Runways, drawn along their true axis with markings.
  for (const r of RUNWAYS) drawRunway(ctx, r);

  // Runway edge lights at night.
  if (env.night) {
    for (const r of RUNWAYS) {
      runwayFrame(ctx, cam, r);
      ctx.fillStyle = "#fff6c8";
      for (let u = 0; u <= r.length; u += 60) {
        ctx.fillRect(u - 3, -r.width / 2 - 5, 6, 6);
        ctx.fillRect(u - 3, r.width / 2 - 1, 6, 6);
      }
      ctx.fillStyle = "#4cff6a";
      for (let v = -r.width / 2; v <= r.width / 2; v += 7) {
        ctx.fillRect(-5, v - 2, 6, 4);
        ctx.fillRect(r.length - 1, v - 2, 6, 4);
      }
      groundTransform(ctx, cam);
    }
    // Blue taxiway edge glow.
    ctx.strokeStyle = "rgba(90,140,255,0.35)";
    ctx.lineWidth = 3;
    ctx.stroke(B.taxiCentre);
  }
  ctx.setTransform(cam.dpr, 0, 0, cam.dpr, 0, 0);
}

/** Switch the ground transform to runway coordinates: u along, v across. */
function runwayFrame(ctx, cam, r) {
  groundTransform(ctx, cam);
  ctx.translate(r.x0, r.y0);
  ctx.rotate(r.angle);
}

function drawRunway(ctx, r) {
  const t = ctx.getTransform();
  ctx.translate(r.x0, r.y0);
  ctx.rotate(r.angle);
  const L = r.length;
  const hw = r.width / 2;
  ctx.fillStyle = "#4a4d52";
  ctx.fillRect(-10, -hw - 8, L + 20, r.width + 16);
  ctx.fillStyle = "#35383d";
  ctx.fillRect(0, -hw, L, r.width);
  ctx.fillStyle = "#f2f2ee";
  // Centreline dashes, threshold piano keys, touchdown and aiming-point marks.
  for (let u = 260; u < L - 260; u += 90) ctx.fillRect(u, -0.6, 36, 1.2);
  const keys = Math.round(r.width / 4.5) & ~1;
  for (const u of [6, L - 36]) {
    for (let i = 0; i < keys; i++) {
      const v = -hw + 3 + ((r.width - 6) * (i + 0.5)) / keys;
      if (Math.abs(v) < 2.5) continue;
      ctx.fillRect(u, v - 0.9, 30, 1.8);
    }
  }
  for (const [u, l] of [[400, 45], [L - 445, 45], [150 + 300 + 150, 22], [L - 622, 22]]) {
    ctx.fillRect(u, -hw * 0.55 - 3, l, 5);
    ctx.fillRect(u, hw * 0.55 - 2, l, 5);
  }
  ctx.fillRect(0, -hw, L, 0.9);
  ctx.fillRect(0, hw - 0.9, L, 0.9);
  // Designators, read from the approach end.
  const [a, b] = r.id.split("/");
  ctx.font = `bold ${Math.round(r.width * 0.42)}px monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.save();
  ctx.translate(90, 0);
  ctx.rotate(Math.PI / 2);
  ctx.fillText(a, 0, 0);
  ctx.restore();
  ctx.save();
  ctx.translate(L - 90, 0);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText(b, 0, 0);
  ctx.restore();
  ctx.setTransform(t);
}

/** An extruded box: x..x+w east, y..y+d south, h tall. */
export function drawBox(ctx, cam, x, y, w, d, h, top, side, front) {
  drawPrism(ctx, cam, [[x, y], [x + w, y], [x + w, y + d], [x, y + d]], h, top, side, front);
}

/** An extruded polygon. Only walls facing the viewer (south/east) are drawn. */
export function drawPrism(ctx, cam, ring, h, top, side, front, z0 = 0) {
  const sgn = signedArea(ring) > 0 ? 1 : -1;
  const walls = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const nx = sgn * dy;
    const ny = -sgn * dx;
    if (nx + ny <= 0) continue; // faces away from the camera
    walls.push({ a, b, depth: a[0] + a[1] + b[0] + b[1], c: nx > ny ? side : front || shade(side, 0.9) });
  }
  walls.sort((p, q) => p.depth - q.depth);
  for (const w of walls) {
    const p0 = project(cam, w.a[0], w.a[1], z0);
    const p1 = project(cam, w.b[0], w.b[1], z0);
    const p2 = project(cam, w.b[0], w.b[1], z0 + h);
    const p3 = project(cam, w.a[0], w.a[1], z0 + h);
    ctx.fillStyle = w.c;
    ctx.beginPath();
    ctx.moveTo(p0.sx, p0.sy);
    ctx.lineTo(p1.sx, p1.sy);
    ctx.lineTo(p2.sx, p2.sy);
    ctx.lineTo(p3.sx, p3.sy);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = top;
  ctx.beginPath();
  ring.forEach(([x, y], i) => {
    const p = project(cam, x, y, z0 + h);
    if (i) ctx.lineTo(p.sx, p.sy);
    else ctx.moveTo(p.sx, p.sy);
  });
  ctx.closePath();
  ctx.fill();
}

/** Scale a colour's brightness. Accepts #rrggbb or rgb(r,g,b). */
export function shade(color, f) {
  let r, g, b;
  if (color[0] === "#") {
    const n = parseInt(color.slice(1), 16);
    [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255];
  } else [r, g, b] = color.match(/\d+/g).map(Number);
  const c = (v) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${c(r)},${c(g)},${c(b)})`;
}

const BUILDING_COLORS = {
  industrial: ["#c9c4b8", "#b0a99a"],
  warehouse: ["#c9c4b8", "#b0a99a"],
  hotel: ["#e8d5b5", "#c9b08a"],
  office: ["#d7e3ee", "#a9bccc"],
  apartments: ["#f0c6a4", "#cfa07c"],
  construction: ["#d8cfa8", "#b9ae80"],
};
const HOUSE_COLORS = ["#e8d5b5", "#f0c6a4", "#d7e3ee", "#f4e3a1", "#e6b8c2", "#cfe7c9"];

/** Depth-sortable sprites for buildings, trees, jet bridges and the tower. */
export function sceneSprites(cam, env, view) {
  const B = built;
  const L = B.L;
  const out = [];
  const s = scale(cam);
  const windows = env.night ? "#ffd98a" : "#5f7f99";

  for (const t of L.terminals) {
    if (!view.contains(t.c.x, t.c.y, 900)) continue;
    const pax = t.passenger;
    const roof = t.ref === "T2" ? "#7aa865" : pax ? "#dedad0" : "#c9c4b8";
    const wall = pax ? "#9fb6c8" : "#b0a99a";
    out.push({
      depth: t.c.x + t.c.y,
      draw: (ctx) => {
        drawPrism(ctx, cam, t.ring, t.h * BUILDING_LIFT, roof, env.night && pax ? "#e8c27a" : wall, env.night && pax ? "#f2cf86" : pax ? "#b6cad9" : null);
        if (t.ref === "T2") {
          for (const g of B.garden) {
            const q = project(cam, g.x, g.y, t.h * BUILDING_LIFT);
            ctx.fillStyle = (g.x + g.y) % 3 < 1 ? "#2f7231" : "#3f8a3c";
            ctx.beginPath();
            ctx.arc(q.sx, q.sy - 4 * s * 4, Math.max(1.2, 9 * s), 0, Math.PI * 2);
            ctx.fill();
          }
        }
      },
    });
  }
  for (const b of L.buildings) {
    if (!view.contains(b.c.x, b.c.y, 200)) continue;
    const pal = BUILDING_COLORS[b.k];
    const c = pal ? pal[0] : HOUSE_COLORS[Math.abs(Math.round(b.c.x * 7 + b.c.y * 13)) % HOUSE_COLORS.length];
    const side = pal ? pal[1] : shade(c, 0.8);
    out.push({ depth: b.c.x + b.c.y, draw: (ctx) => drawPrism(ctx, cam, b.ring, b.h * BUILDING_LIFT, shade(c, 1.04), env.night ? shade(side, 0.8) : side) });
  }
  // Jet bridges: raised walkways from the terminal to the aircraft door.
  for (const jb of L.jetBridges) {
    const e = jb[jb.length - 1];
    if (!view.contains(e[0], e[1], 100)) continue;
    out.push({
      depth: groundDepth(e[0], e[1], e[0] + e[1] - 5),
      draw: (ctx) => {
        ctx.strokeStyle = "#d7d9db";
        ctx.lineWidth = Math.max(1, 3.5 * s);
        ctx.lineCap = "butt";
        ctx.beginPath();
        jb.forEach(([x, y], i) => {
          const q = project(cam, x, y, 6);
          if (i) ctx.lineTo(q.sx, q.sy);
          else ctx.moveTo(q.sx, q.sy);
        });
        ctx.stroke();
      },
    });
  }
  const tw = L.tower;
  if (tw) {
    const h = tw.h;
    out.push({
      depth: tw.x + tw.y + 10,
      draw: (ctx) => {
        drawBox(ctx, cam, tw.x - 6, tw.y - 6, 12, 12, h - 10, "#ececec", "#c9c9c9");
        drawBox(ctx, cam, tw.x - 12, tw.y - 12, 24, 24, 9, "#3c4c5c", env.night ? "#ffe39a" : "#6fb0d8", env.night ? "#ffd06a" : "#8cc3e3");
        // Cab sits on the shaft.
        const top = project(cam, tw.x, tw.y, h + 4);
        const blink = Math.floor(env.time / 600) % 2 === 0;
        ctx.fillStyle = blink ? "#ff3b30" : "#7a1d18";
        ctx.fillRect(top.sx - 1.5, top.sy - 3, 3, 3);
      },
    });
  }
  for (const t of B.trees) {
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
  const cf = coffeeSpot(L);
  if (cf && view.contains(cf.x, cf.y, 50)) {
    out.push({
      depth: cf.x + cf.y + 20,
      draw: (ctx) => {
        drawBox(ctx, cam, cf.x, cf.y, 10, 8, 6, "#c0392b", "#8e5a2b");
        const p = project(cam, cf.x + 5, cf.y + 4, 9);
        ctx.fillStyle = "rgba(255,255,255,0.7)";
        for (let i = 0; i < 3; i++) {
          const ph = (env.time / 900 + i / 3) % 1;
          ctx.globalAlpha = 1 - ph;
          ctx.fillRect(p.sx + Math.sin(ph * 6 + i) * 2, p.sy - ph * 18, 2, 2);
        }
        ctx.globalAlpha = 1;
      },
    });
  }
  return out;
}

function segmentsCross(ax, ay, bx, by, cx, cy, dx, dy) {
  const d = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
  if (!d) return false;
  const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / d;
  const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / d;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}

/** Depth for something small on the ground at (x, y). Terminals are long, so
 *  sorting them by centre is not enough: if the line of sight from (x, y)
 *  towards the camera (+x, +y) passes through a terminal, the object is
 *  behind it; otherwise it is drawn in front of any terminal it is near. */
export function groundDepth(x, y, depth) {
  if (!built) return depth;
  for (const t of built.L.terminals) {
    if (Math.abs(t.c.x - x) > 900 || Math.abs(t.c.y - y) > 900) continue;
    const td = t.c.x + t.c.y;
    const r = t.ring;
    let behind = false;
    for (let i = 0; i < r.length && !behind; i++) {
      const a = r[i];
      const b = r[(i + 1) % r.length];
      behind = segmentsCross(x, y, x + 1500, y + 1500, a[0], a[1], b[0], b[1]);
    }
    if (behind) depth = Math.min(depth, td - 1);
    else if (Math.abs(depth - td) < 900) depth = Math.max(depth, td + 1);
  }
  return depth;
}

function coffeeSpot(L) {
  const t1 = L.terminals.find((t) => t.ref === "T1");
  if (!t1) return null;
  // On the kerb in front of T1 (landside is to the south).
  let ymax = -Infinity;
  for (const [, y] of t1.ring) ymax = Math.max(ymax, y);
  return { x: t1.c.x - 60, y: ymax + 14 };
}

/** Screen-space labels (drawn on the crisp overlay canvas). */
export function sceneLabels(L) {
  const out = [{ x: 250, y: 1300, text: "Kempegowda International Airport", sub: "BLR · VOBL · map © OpenStreetMap", minZoom: 0 }];
  for (const t of L.terminals) {
    if (t.ref === "T1") out.push({ x: t.c.x, y: t.c.y, text: "Terminal 1", minZoom: 1.0, z: 50 });
    else if (t.ref === "T2") out.push({ x: t.c.x, y: t.c.y, text: "Terminal 2", sub: "the terminal in a garden", minZoom: 1.0, z: 55 });
    else if (/cargo/i.test(t.name)) out.push({ x: t.c.x, y: t.c.y, text: t.name, minZoom: 3.2, z: 25 });
  }
  if (L.tower) out.push({ x: L.tower.x, y: L.tower.y, text: "ATC tower", sub: `${Math.round(L.tower.h)} m`, minZoom: 1.8, z: L.tower.h + 15 });
  for (const r of RUNWAYS) {
    const [a, b] = r.id.split("/");
    out.push({ x: r.x0 - 120, y: r.y0, text: a, minZoom: 0.6 });
    out.push({ x: r.x1 + 120, y: r.y1, text: b, minZoom: 0.6 });
  }
  const cf = coffeeSpot(L);
  if (cf) out.push({ x: cf.x, y: cf.y, text: "☕ filter coffee", sub: "₹40 outside, ₹240 inside", minZoom: 3.5, z: 12 });
  return out;
}
