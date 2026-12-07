// The 3D view: the same OpenStreetMap airport and the same live aircraft,
// rendered with three.js instead of pixel art. Loaded on demand (see main.js)
// so the pixel view stays light.
//
// World coordinates are the usual tinyBLR metres (x east, y SOUTH, z up). In
// three.js that becomes X = x, Y = z, Z = y: north is -Z.
//
// No 3D model of the real terminals is freely licensed, so the buildings are
// generated: OSM footprints extruded to their height, with procedural glass,
// concrete, metal and timber textures, roof overhangs, jet bridges and the
// tower. Planes are procedural low-poly airliners in the airline's colours.
import * as THREE from "../vendor/three.min.js";
import { RUNWAYS, KIA, rng } from "./geo.js";
import { airlineFor, sizeClass } from "./flights.js";
import { signedArea, pointInRing } from "./layout.js";
import { pointAt } from "./traffic.js";

const { MapControls, Sky, mergeGeometries } = THREE;
const V3 = (x, y, z = 0) => new THREE.Vector3(x, z, y);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const DEG = Math.PI / 180;

// ------------------------------------------------------------------ textures

function makeCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function texture(canvas, { repeat = true, srgb = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  return t;
}

function noise(ctx, w, h, n, colors, size = [1, 3], alpha = 0.18, seed = 7) {
  const r = rng(seed);
  ctx.globalAlpha = alpha;
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = colors[Math.floor(r() * colors.length)];
    const s = size[0] + r() * (size[1] - size[0]);
    ctx.fillRect(r() * w, r() * h, s, s);
  }
  ctx.globalAlpha = 1;
}

/** Facade textures: a colour map and a night-time emissive map with some
 *  windows lit. Each covers `cols` bays and `floors` storeys. */
function facade(kind, seed = 3) {
  const W = 256;
  const H = 256;
  const color = makeCanvas(W, H);
  const glow = makeCanvas(W, H);
  const c = color.getContext("2d");
  const g = glow.getContext("2d");
  g.fillStyle = "#000";
  g.fillRect(0, 0, W, H);
  const r = rng(seed);
  const lit = () => (r() < 0.55 ? ["#ffd9a0", "#ffe8c0", "#fff2d8", "#cfe3ff"][Math.floor(r() * 4)] : null);

  if (kind === "glass" || kind === "fins") {
    // Curtain wall: 4 bays x 2 floors, tinted panels reflecting the sky.
    for (let fl = 0; fl < 2; fl++) {
      for (let b = 0; b < 4; b++) {
        const x = b * 64;
        const y = fl * 128;
        const grad = c.createLinearGradient(x, y, x + 64, y + 128);
        const t = 0.85 + r() * 0.2;
        grad.addColorStop(0, `rgb(${Math.round(120 * t)},${Math.round(150 * t)},${Math.round(170 * t)})`);
        grad.addColorStop(1, `rgb(${Math.round(70 * t)},${Math.round(95 * t)},${Math.round(115 * t)})`);
        c.fillStyle = grad;
        c.fillRect(x, y, 64, 128);
        const l = lit();
        if (l) {
          g.fillStyle = l;
          g.fillRect(x + 3, y + 14, 58, 110);
        }
      }
    }
    c.fillStyle = "#d9dde0"; // mullions and transoms
    for (let x = 0; x <= W; x += 64) c.fillRect(x - 2, 0, 4, H);
    for (let x = 32; x < W; x += 64) c.fillRect(x - 1, 0, 2, H);
    for (let y = 0; y <= H; y += 128) c.fillRect(0, y - 6, W, 12);
    for (let y = 64; y < H; y += 128) c.fillRect(0, y - 1, W, 2);
    if (kind === "fins") {
      // T2: timber (bamboo-look) fins in front of the glass.
      for (let x = 4; x < W; x += 16) {
        c.fillStyle = r() < 0.5 ? "#b07a45" : "#9c6a3a";
        c.fillRect(x, 0, 6, H);
        g.fillStyle = "#000";
        g.fillRect(x, 0, 6, H);
      }
    }
  } else if (kind === "office") {
    // Rendered concrete with ribbon windows: 4 bays x 2 floors.
    c.fillStyle = "#e9e5dc";
    c.fillRect(0, 0, W, H);
    noise(c, W, H, 1500, ["#d8d3c8", "#f5f2ea"], [1, 3], 0.5, seed);
    for (let fl = 0; fl < 2; fl++) {
      for (let b = 0; b < 4; b++) {
        const x = b * 64 + 8;
        const y = fl * 128 + 34;
        c.fillStyle = "#4d5e6b";
        c.fillRect(x, y, 48, 60);
        c.fillStyle = "rgba(170,195,215,0.35)";
        c.fillRect(x, y, 48, 24);
        const l = lit();
        if (l && r() < 0.7) {
          g.fillStyle = l;
          g.fillRect(x, y, 48, 60);
        }
      }
    }
  } else if (kind === "house") {
    c.fillStyle = "#f1ece3";
    c.fillRect(0, 0, W, H);
    noise(c, W, H, 1200, ["#ddd5c6", "#faf6ef"], [1, 4], 0.5, seed);
    for (let fl = 0; fl < 2; fl++) {
      for (let b = 0; b < 2; b++) {
        const x = b * 128 + 40;
        const y = fl * 128 + 40;
        c.fillStyle = "#3e4650";
        c.fillRect(x, y, 48, 52);
        c.fillStyle = "#8a5a3a";
        c.fillRect(x - 4, y - 6, 56, 6);
        const l = lit();
        if (l) {
          g.fillStyle = l;
          g.fillRect(x, y, 48, 52);
        }
      }
    }
  } else if (kind === "metal") {
    // Corrugated cladding for hangars, cargo sheds and warehouses.
    c.fillStyle = "#c9ced3";
    c.fillRect(0, 0, W, H);
    for (let x = 0; x < W; x += 8) {
      c.fillStyle = "#b2b8bf";
      c.fillRect(x, 0, 3, H);
      c.fillStyle = "#dfe3e7";
      c.fillRect(x + 4, 0, 1, H);
    }
    c.fillStyle = "#7f8a94";
    c.fillRect(0, 226, W, 30);
    noise(c, W, H, 400, ["#9aa2aa"], [1, 3], 0.4, seed);
    for (let b = 0; b < 4; b++) {
      if (r() < 0.25) {
        g.fillStyle = "#ffe3a8";
        g.fillRect(b * 64 + 20, 30, 24, 10);
      }
    }
  }
  return { map: texture(color), emissive: texture(glow) };
}

function roofTexture(base, seed, opts = {}) {
  const W = 256;
  const cv = makeCanvas(W, W);
  const c = cv.getContext("2d");
  c.fillStyle = base;
  c.fillRect(0, 0, W, W);
  noise(c, W, W, 2500, ["#000", "#fff"], [1, 3], 0.05, seed);
  if (opts.seams) {
    c.fillStyle = "rgba(0,0,0,0.12)";
    for (let x = 0; x < W; x += 16) c.fillRect(x, 0, 1, W);
  }
  if (opts.units) {
    const r = rng(seed);
    for (let i = 0; i < 6; i++) {
      const x = r() * (W - 40);
      const y = r() * (W - 30);
      c.fillStyle = "#9da3a8";
      c.fillRect(x, y, 26 + r() * 20, 16 + r() * 10);
      c.fillStyle = "rgba(0,0,0,0.25)";
      c.fillRect(x + 2, y + 16, 26, 4);
    }
  }
  if (opts.skylights) {
    for (let y = 20; y < W; y += 64) {
      c.fillStyle = "#6f8796";
      c.fillRect(0, y, W, 10);
      c.fillStyle = "#cfe0ea";
      c.fillRect(0, y, W, 2);
    }
  }
  if (opts.garden) {
    const r = rng(seed + 1);
    for (let i = 0; i < 14; i++) {
      c.fillStyle = ["#4e7d3a", "#5f8f42", "#3f6d35", "#76a04f"][Math.floor(r() * 4)];
      c.beginPath();
      c.arc(r() * W, r() * W, 8 + r() * 16, 0, Math.PI * 2);
      c.fill();
    }
  }
  return texture(cv);
}

function glowSprite() {
  const cv = makeCanvas(64, 64);
  const c = cv.getContext("2d");
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,255,255,0.8)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  c.fillStyle = g;
  c.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function ringSprite() {
  const cv = makeCanvas(128, 128);
  const c = cv.getContext("2d");
  c.strokeStyle = "#ffe066";
  c.lineWidth = 7;
  c.beginPath();
  c.arc(64, 64, 52, 0, Math.PI * 2);
  c.stroke();
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ------------------------------------------------------------------ ground

function strokeLines(ctx, lines) {
  ctx.beginPath();
  for (const l of lines) {
    if (l.length < 2) continue;
    ctx.moveTo(l[0][0], l[0][1]);
    for (let i = 1; i < l.length; i++) ctx.lineTo(l[i][0], l[i][1]);
  }
  ctx.stroke();
}

function fillRings(ctx, rings, rule = "nonzero") {
  ctx.beginPath();
  for (const r of rings) {
    if (r.length < 3) continue;
    ctx.moveTo(r[0][0], r[0][1]);
    for (let i = 1; i < r.length; i++) ctx.lineTo(r[i][0], r[i][1]);
    ctx.closePath();
  }
  ctx.fill(rule);
}

const ROAD = { motorway: "#3f4144", trunk: "#434548", primary: "#47494c", secondary: "#4b4d50", tertiary: "#505255", unclassified: "#55575a", service: "#5c5e60" };

/** Paint the flat world (grass, fields, water, roads, aprons, taxiways) into a
 *  canvas covering `box` (world metres) at `mpp` metres per pixel. */
function paintGround(L, B, box, px, detailed) {
  const mpp = (box.x1 - box.x0) / px;
  const cv = makeCanvas(px, Math.round((box.y1 - box.y0) / mpp));
  const ctx = cv.getContext("2d");
  const s = 1 / mpp;
  // Grass: a speckled tile repeated in texture pixels, before the world transform.
  const tile = makeCanvas(256, 256);
  const tc = tile.getContext("2d");
  tc.fillStyle = "#5e8236";
  tc.fillRect(0, 0, 256, 256);
  noise(tc, 256, 256, 9000, ["#4f7230", "#729a48", "#6a8a3a", "#86a352", "#58782f", "#7d7f45"], [1, 3], 0.45, 11);
  ctx.fillStyle = ctx.createPattern(tile, "repeat");
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.setTransform(s, 0, 0, s, -box.x0 * s, -box.y0 * s);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (const f of B.fields) {
    ctx.fillStyle = f.c;
    ctx.globalAlpha = 0.55;
    ctx.fillRect(f.x, f.y, f.w, f.h);
    ctx.globalAlpha = 0.15;
    ctx.strokeStyle = "#3d4a26";
    ctx.lineWidth = Math.max(2 * mpp, 3);
    for (let y = f.y + 12; y < f.y + f.h; y += 24) {
      ctx.beginPath();
      ctx.moveTo(f.x, y);
      ctx.lineTo(f.x + f.w, y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  if (L.green.length) {
    ctx.fillStyle = "#5f8a45";
    fillRings(ctx, L.green);
  }
  if (L.boundary && L.boundary.length > 2) {
    // The airfield: mown grass, a perimeter road and a wall.
    ctx.fillStyle = "#7fa84e";
    ctx.globalAlpha = 0.55;
    fillRings(ctx, [L.boundary]);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = "#8d8b84";
    ctx.lineWidth = 7;
    strokeLines(ctx, [[...L.boundary, L.boundary[0]]]);
    ctx.strokeStyle = "#d8d3c6";
    ctx.lineWidth = 1.5;
    strokeLines(ctx, [[...L.boundary, L.boundary[0]]]);
  }
  ctx.fillStyle = "#3e6c80";
  ctx.strokeStyle = "#a8997a";
  ctx.lineWidth = 5;
  for (const w of L.water) {
    fillRings(ctx, [w]);
    strokeLines(ctx, [[...w, w[0]]]);
  }

  // Roads, widest first, with lane markings on the big ones.
  const roads = [...L.roads].sort((a, b) => b.w - a.w);
  for (const r of roads) {
    if (!detailed && r.w < 8) continue;
    ctx.strokeStyle = "#7d7a70"; // kerb / shoulder
    ctx.lineWidth = r.w + 2;
    strokeLines(ctx, [r.pts]);
  }
  for (const r of roads) {
    if (!detailed && r.w < 8) continue;
    ctx.strokeStyle = ROAD[r.k] || "#505255";
    ctx.lineWidth = r.w;
    strokeLines(ctx, [r.pts]);
  }
  if (detailed) {
    ctx.strokeStyle = "rgba(240,240,230,0.75)";
    ctx.lineWidth = 0.4;
    ctx.setLineDash([3, 9]);
    strokeLines(ctx, roads.filter((r) => r.w >= 10).map((r) => r.pts));
    ctx.setLineDash([]);
  }
  ctx.fillStyle = "#6c6d6c";
  fillRings(ctx, L.parking);
  if (!detailed) return cv;

  // Aprons: concrete with expansion joints, then stand markings.
  ctx.fillStyle = "#b5b3ab";
  fillRings(ctx, L.aprons, "evenodd");
  ctx.save();
  ctx.beginPath();
  for (const r of L.aprons) {
    ctx.moveTo(r[0][0], r[0][1]);
    for (let i = 1; i < r.length; i++) ctx.lineTo(r[i][0], r[i][1]);
    ctx.closePath();
  }
  ctx.clip("evenodd");
  ctx.strokeStyle = "rgba(90,90,85,0.18)";
  ctx.lineWidth = 0.35;
  ctx.beginPath();
  for (let x = Math.floor(box.x0 / 7.5) * 7.5; x < box.x1; x += 7.5) {
    ctx.moveTo(x, box.y0);
    ctx.lineTo(x, box.y1);
  }
  for (let y = Math.floor(box.y0 / 7.5) * 7.5; y < box.y1; y += 7.5) {
    ctx.moveTo(box.x0, y);
    ctx.lineTo(box.x1, y);
  }
  ctx.stroke();
  // Oil and tyre stains on the stands.
  const r = rng(5);
  for (const g of L.gates || []) {
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = `rgba(60,58,52,${0.05 + r() * 0.08})`;
      ctx.beginPath();
      ctx.ellipse(g.x + (r() - 0.5) * 20, g.y + (r() - 0.5) * 20, 4 + r() * 8, 3 + r() * 5, r() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
  ctx.strokeStyle = "#e3b93a";
  ctx.lineWidth = 0.45;
  for (const g of L.gates || []) {
    // Lead-in line from the taxilane to the stop bar, and the stop bar.
    ctx.beginPath();
    ctx.moveTo(g.x + g.nx * 60, g.y + g.ny * 60);
    ctx.lineTo(g.x - g.nx * 14, g.y - g.ny * 14);
    ctx.moveTo(g.x - g.nx * 14 - g.ny * 4, g.y - g.ny * 14 + g.nx * 4);
    ctx.lineTo(g.x - g.nx * 14 + g.ny * 4, g.y - g.ny * 14 - g.nx * 4);
    ctx.stroke();
  }

  // Taxiways: asphalt with paved shoulders, yellow centrelines and edges.
  ctx.strokeStyle = "#8f8d84";
  for (const t of L.taxiways) {
    ctx.lineWidth = t.w + 12;
    strokeLines(ctx, [t.pts]);
  }
  ctx.strokeStyle = "#57595b";
  for (const t of L.taxiways) {
    ctx.lineWidth = t.w;
    strokeLines(ctx, [t.pts]);
  }
  ctx.lineCap = "butt";
  ctx.strokeStyle = "#3e4043";
  ctx.lineWidth = 45;
  strokeLines(ctx, L.stopways.map((s) => s.pts));
  ctx.strokeStyle = "#e8bf2e";
  ctx.lineWidth = 0.6;
  strokeLines(ctx, L.taxiways.map((t) => t.pts));
  return cv;
}

/** A runway's own high-resolution texture: u along, v across. */
function runwayTexture(r, maxTex) {
  const W = Math.min(8192, maxTex);
  const H = 128;
  const L = r.length + 20;
  const across = r.width + 16;
  const cv = makeCanvas(W, H);
  const c = cv.getContext("2d");
  c.setTransform(W / L, 0, 0, H / across, 10 * (W / L), (across / 2) * (H / across));
  // Now x = metres along from the threshold, y = metres across (south +).
  const hw = r.width / 2;
  c.fillStyle = "#4a4c4f";
  c.fillRect(-10, -across / 2, L, across);
  c.fillStyle = "#2f3134";
  c.fillRect(0, -hw, r.length, r.width);
  // Rubber deposits in the touchdown zones.
  const rr = rng(r.width);
  for (const [u0, u1] of [[250, 900], [r.length - 900, r.length - 250]]) {
    for (let i = 0; i < 260; i++) {
      c.fillStyle = `rgba(15,15,15,${0.08 + rr() * 0.12})`;
      c.fillRect(u0 + rr() * (u1 - u0), (rr() - 0.5) * 12 + (rr() < 0.5 ? -4 : 4), 6 + rr() * 30, 0.6 + rr());
    }
  }
  c.fillStyle = "#f4f4f0";
  for (let u = 260; u < r.length - 260; u += 60) c.fillRect(u, -0.45, 30, 0.9);
  const keys = Math.round(r.width / 3.6) & ~1;
  for (const u of [6, r.length - 36]) {
    for (let i = 0; i < keys; i++) {
      const v = -hw + 3 + ((r.width - 6) * (i + 0.5)) / keys;
      if (Math.abs(v) < 2.5) continue;
      c.fillRect(u, v - 0.9, 30, 1.8);
    }
  }
  for (const u of [400, r.length - 445]) {
    c.fillRect(u, -hw * 0.5 - 5, 45, 10);
    c.fillRect(u, hw * 0.5 - 5, 45, 10);
  }
  for (const u of [150, 300, 600, 750, r.length - 172, r.length - 322, r.length - 622, r.length - 772]) {
    for (const v of [-hw * 0.5, hw * 0.5]) {
      c.fillRect(u, v - 4.5, 22, 1.8);
      c.fillRect(u, v + 2.7, 22, 1.8);
    }
  }
  c.fillRect(0, -hw, r.length, 0.9);
  c.fillRect(0, hw - 0.9, r.length, 0.9);
  const [a, b] = r.id.split("/");
  c.font = `bold 18px sans-serif`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  for (const [u, txt, rot] of [[80, a, Math.PI / 2], [r.length - 80, b, -Math.PI / 2]]) {
    c.save();
    c.translate(u, 0);
    c.rotate(rot);
    c.scale(1, 1.6);
    c.fillText(txt, 0, 0);
    c.restore();
  }
  const t = texture(cv, { repeat: false, aniso: 16 });
  return t;
}

// ------------------------------------------------------------------ geometry

/** Accumulates triangles for one material, then builds a BufferGeometry. */
class Acc {
  constructor() {
    this.p = [];
    this.n = [];
    this.u = [];
    this.c = [];
  }
  vert(v, n, uv, col) {
    this.p.push(v.x, v.y, v.z);
    this.n.push(n.x, n.y, n.z);
    this.u.push(uv[0], uv[1]);
    this.c.push(col.r, col.g, col.b);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.c, 3));
    g.computeBoundingSphere();
    return g;
  }
}

/** Rings must wind so that wall normals face out (see addPrism). */
function outwardRing(ring) {
  const r = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring.slice();
  return signedArea(r) > 0 ? r.reverse() : r;
}

/** Grow a ring outward by d metres (mitred), for roof overhangs. */
function offsetRing(ring, d) {
  const n = ring.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = ring[(i - 1 + n) % n];
    const q = ring[i];
    const s = ring[(i + 1) % n];
    const n1 = norm(-(q[1] - p[1]), q[0] - p[0]);
    const n2 = norm(-(s[1] - q[1]), s[0] - q[0]);
    let mx = n1[0] + n2[0];
    let my = n1[1] + n2[1];
    const ml = Math.hypot(mx, my) || 1;
    mx /= ml;
    my /= ml;
    const k = clamp(1 / Math.max(0.3, mx * n1[0] + my * n1[1]), 1, 3);
    out.push([q[0] + mx * d * k, q[1] + my * d * k]);
  }
  return out;
}
function norm(x, y) {
  const l = Math.hypot(x, y) || 1;
  return [x / l, y / l];
}

/** Extrude a footprint: walls into `walls`, the flat top into `roof`. */
function addPrism(walls, roof, ringIn, z0, h, { u = 12, v = 9, col = new THREE.Color(1, 1, 1), roofCol = col, roofScale = 40 } = {}) {
  const ring = outwardRing(ringIn);
  if (ring.length < 3 || h <= 0) return;
  let perim = 0;
  if (walls) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      const ex = b[0] - a[0];
      const ey = b[1] - a[1];
      const len = Math.hypot(ex, ey);
      if (len < 0.01) continue;
      const nrm = new THREE.Vector3(-ey / len, 0, ex / len);
      const a0 = V3(a[0], a[1], z0);
      const b0 = V3(b[0], b[1], z0);
      const b1 = V3(b[0], b[1], z0 + h);
      const a1 = V3(a[0], a[1], z0 + h);
      const u0 = perim / u;
      const u1 = (perim + len) / u;
      const v0 = 0;
      const v1 = h / v;
      walls.vert(a0, nrm, [u0, v0], col);
      walls.vert(b0, nrm, [u1, v0], col);
      walls.vert(b1, nrm, [u1, v1], col);
      walls.vert(a0, nrm, [u0, v0], col);
      walls.vert(b1, nrm, [u1, v1], col);
      walls.vert(a1, nrm, [u0, v1], col);
      perim += len;
    }
  }
  if (roof) {
    const contour = ring.map(([x, y]) => new THREE.Vector2(x, y));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const up = new THREE.Vector3(0, 1, 0);
    for (const t of tris) {
      let [i, j, k] = t;
      const A = ring[i];
      const Bp = ring[j];
      const C = ring[k];
      // Counter-clockwise seen from above (+Y), so the roof faces up.
      const cross = (Bp[0] - A[0]) * (C[1] - A[1]) - (Bp[1] - A[1]) * (C[0] - A[0]);
      if (cross > 0) [j, k] = [k, j];
      for (const idx of [i, j, k]) {
        const [x, y] = ring[idx];
        roof.vert(V3(x, y, z0 + h), up, [x / roofScale, y / roofScale], roofCol);
      }
    }
  }
}

/** A box between two ground points, raised: used for jet bridges. */
function beam(a, b, z, w, h) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const g = new THREE.BoxGeometry(len, h, w);
  g.rotateY(-Math.atan2(b[1] - a[1], b[0] - a[0]));
  g.translate((a[0] + b[0]) / 2, z + h / 2, (a[1] + b[1]) / 2);
  return g;
}

function nonIndexed(g) {
  const out = g.index ? g.toNonIndexed() : g;
  if (!out.attributes.uv) out.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((out.attributes.position.count) * 2), 2));
  return out;
}
function merge(list) {
  return mergeGeometries(list.map(nonIndexed), false);
}

// ------------------------------------------------------------------ aircraft

/** One generic airliner, nose along +X, 37 m long (an A320), wheels at y=0.
 *  Returns geometries per paint: body, tail (airline colour), engines, dark
 *  (cockpit and window line) and the landing gear. */
function airlinerGeometry() {
  const prof = [[0.02, -19.6], [0.5, -19.2], [1.1, -17.4], [1.6, -15], [1.95, -11.5], [2.0, -6], [2.0, 12], [1.95, 13.8], [1.75, 15.5], [1.35, 16.9], [0.85, 17.9], [0.35, 18.5], [0.02, 18.7]];
  const fus = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 24);
  fus.rotateZ(-Math.PI / 2);
  fus.translate(0, 3.3, 0);

  const wing = (pts, depth, y, side, dihedral) => {
    const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, z * side)));
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
    g.rotateX(Math.PI / 2);
    g.rotateX(-dihedral * side);
    g.translate(0, y, 0);
    return g;
  };
  const W = [[3.5, 1.5], [-4.8, 17], [-6.6, 17], [-3.8, 1.5]];
  const H = [[-14.2, 0.8], [-18.4, 6.3], [-19.6, 6.3], [-18.6, 0.8]];
  const body = [fus, wing(W, 0.45, 2.3, 1, 0.08), wing(W, 0.45, 2.3, -1, 0.08), wing(H, 0.25, 4.0, 1, 0.1), wing(H, 0.25, 4.0, -1, 0.1)];

  const fin = new THREE.ExtrudeGeometry(new THREE.Shape([[-13.4, 4.8], [-17.8, 12.6], [-19.7, 12.6], [-19.3, 4.8]].map(([x, y]) => new THREE.Vector2(x, y))), { depth: 0.35, bevelEnabled: false });
  fin.translate(0, 0, -0.175);
  // Winglets in the tail colour too.
  const winglets = [1, -1].map((s) => {
    const g = new THREE.BoxGeometry(1.6, 2.2, 0.2);
    g.translate(-5.8, 3.9, 17.2 * s);
    return g;
  });

  const engines = [];
  for (const s of [1, -1]) {
    const nac = new THREE.CylinderGeometry(1.0, 0.85, 4.2, 20, 1, true);
    nac.rotateZ(-Math.PI / 2);
    nac.translate(2.2, 1.55, 5.7 * s);
    const fan = new THREE.CircleGeometry(0.98, 20);
    fan.rotateY(Math.PI / 2);
    fan.translate(4.3, 1.55, 5.7 * s);
    const pylon = new THREE.BoxGeometry(3.4, 0.9, 0.3);
    pylon.translate(1.4, 2.25, 5.7 * s);
    engines.push(nac, pylon);
    engines.push(fan);
  }
  const glass = new THREE.BoxGeometry(1.0, 0.45, 2.4);
  glass.translate(16.4, 4.2, 0);
  // The passenger window line: a thin dark band just proud of the skin.
  const windows = new THREE.BoxGeometry(27, 0.32, 4.06);
  windows.translate(1.5, 3.95, 0);
  const gear = [];
  for (const [x, z] of [[14.5, 0], [-1.2, 3.8], [-1.2, -3.8]]) {
    const leg = new THREE.CylinderGeometry(0.12, 0.12, 2.2, 6);
    leg.translate(x, 1.4, z);
    const wheel = new THREE.CylinderGeometry(0.55, 0.55, 0.5, 12);
    wheel.rotateX(Math.PI / 2);
    wheel.translate(x, 0.55, z);
    gear.push(leg, wheel);
  }
  return {
    body: merge(body),
    tail: merge([fin, ...winglets]),
    engines: merge(engines),
    dark: merge([glass, windows]),
    gear: merge(gear),
  };
}

// ------------------------------------------------------------------ sun

/** Sun direction (three.js axes) and elevation in degrees for a time. */
export function sunPosition(ms) {
  const d = new Date(ms);
  const start = Date.UTC(d.getUTCFullYear(), 0, 0);
  const doy = (ms - start) / 86400e3;
  const dec = -23.44 * DEG * Math.cos(((2 * Math.PI) / 365) * (doy + 10));
  const utcH = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
  const H = ((utcH + KIA.lon / 15 - 12) * 15) * DEG;
  const lat = KIA.lat * DEG;
  const el = Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat)) + Math.PI; // from north, clockwise
  const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
  return { dir, elevation: el / DEG };
}

// ------------------------------------------------------------------ the view

export function createView3D({ container, layout: L, scene: B }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.6;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const canvas = renderer.domElement;
  canvas.id = "world3d";
  container.prepend(canvas);
  const maxTex = renderer.capabilities.maxTextureSize;
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const small = Math.min(innerWidth, innerHeight) < 700;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 1, 400000);
  const controls = new MapControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = 84 * DEG;
  controls.minDistance = 20;
  controls.maxDistance = 60000;
  controls.zoomToCursor = true;
  controls.zoomSpeed = 1.2;
  controls.screenSpacePanning = false;

  const HOME = { target: V3(700, -220, 0), offset: new THREE.Vector3(1150, 950, 1450) };
  function home() {
    controls.target.copy(HOME.target);
    camera.position.copy(HOME.target).add(HOME.offset);
    controls.update();
  }
  home();

  // Sky, sun and fill light.
  const sky = new Sky();
  sky.scale.setScalar(300000);
  const su = sky.material.uniforms;
  su.turbidity.value = 6;
  su.rayleigh.value = 1.6;
  su.mieCoefficient.value = 0.005;
  su.mieDirectionalG.value = 0.8;
  scene.add(sky);
  const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x5a6a40, 1.4);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
  sun.castShadow = true;
  const shadowSize = small ? 1024 : 2048;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 20000;
  sun.shadow.bias = -0.0004;
  scene.add(sun, sun.target);
  scene.fog = new THREE.FogExp2(0xc8d5df, 0.000035);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = new Sky();
  envSky.scale.setScalar(50);
  envScene.add(envSky);
  let envTarget = null;
  let envKey = "";

  // --- ground: a huge plain, a medium-detail surround, a detailed core.
  const plain = new THREE.Mesh(new THREE.PlaneGeometry(400000, 400000), new THREE.MeshLambertMaterial({ color: 0x5b7c38 }));
  plain.rotation.x = -Math.PI / 2;
  plain.position.y = -0.6;
  plain.receiveShadow = true;
  scene.add(plain);

  const groundMesh = (box, px, detailed, y) => {
    const cv = paintGround(L, B, box, px, detailed);
    const tex = texture(cv, { repeat: false, aniso });
    const geo = new THREE.PlaneGeometry(box.x1 - box.x0, box.y1 - box.y0);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1 - y, polygonOffsetUnits: -2 - 2 * y });
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set((box.x0 + box.x1) / 2, y * 0.05, (box.y0 + box.y1) / 2);
    m.receiveShadow = true;
    scene.add(m);
    return m;
  };
  groundMesh({ x0: -9000, x1: 9000, y0: -7000, y1: 7000 }, Math.min(2048, maxTex), false, 0);
  const corePx = Math.min(small ? 4096 : 6144, maxTex);
  groundMesh({ x0: -3500, x1: 3500, y0: -1700, y1: 1700 }, corePx, true, 1);

  // Runways on their own crisp strips.
  for (const r of RUNWAYS) {
    const geo = new THREE.PlaneGeometry(r.length + 20, r.width + 16);
    const mat = new THREE.MeshStandardMaterial({ map: runwayTexture(r, maxTex), roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
    const m = new THREE.Mesh(geo, mat);
    m.rotation.order = "YXZ";
    m.rotation.set(-Math.PI / 2, -r.angle, 0);
    m.position.set((r.x0 + r.x1) / 2, 0.15, (r.y0 + r.y1) / 2);
    m.receiveShadow = true;
    scene.add(m);
  }

  // --- buildings
  const F = { glass: facade("glass", 3), fins: facade("fins", 4), office: facade("office", 5), house: facade("house", 6), metal: facade("metal", 7) };
  const wallMat = (f, extra = {}) =>
    new THREE.MeshStandardMaterial({ map: f.map, emissiveMap: f.emissive, emissive: 0xffffff, emissiveIntensity: 0, vertexColors: true, roughness: 0.7, metalness: 0.05, ...extra });
  const mats = {
    glass: wallMat(F.glass, { roughness: 0.15, metalness: 0.55 }),
    fins: wallMat(F.fins, { roughness: 0.3, metalness: 0.3 }),
    office: wallMat(F.office),
    house: wallMat(F.house),
    metal: wallMat(F.metal, { roughness: 0.5, metalness: 0.35 }),
    roof: new THREE.MeshStandardMaterial({ map: roofTexture("#b9bcbe", 21, { units: true }), vertexColors: true, roughness: 0.85 }),
    metalRoof: new THREE.MeshStandardMaterial({ map: roofTexture("#d9dcdf", 22, { seams: true }), vertexColors: true, roughness: 0.4, metalness: 0.5 }),
    t1Roof: new THREE.MeshStandardMaterial({ map: roofTexture("#e4e6e8", 23, { seams: true, skylights: true }), vertexColors: true, roughness: 0.35, metalness: 0.6 }),
    t2Roof: new THREE.MeshStandardMaterial({ map: roofTexture("#d9d6cf", 24, { skylights: true, garden: true }), vertexColors: true, roughness: 0.6, metalness: 0.15 }),
    timber: new THREE.MeshStandardMaterial({ color: 0xa8743f, roughness: 0.6, vertexColors: true }),
    concrete: new THREE.MeshStandardMaterial({ color: 0xd9d5cc, roughness: 0.9 }),
    bridge: new THREE.MeshStandardMaterial({ color: 0xd7dadc, roughness: 0.45, metalness: 0.5 }),
    cab: new THREE.MeshStandardMaterial({ color: 0x3d5566, roughness: 0.1, metalness: 0.8, emissive: 0x9fd4ff, emissiveIntensity: 0 }),
  };
  const acc = {};
  const A = (k) => (acc[k] ||= new Acc());
  const r = rng(99);
  const white = new THREE.Color(1, 1, 1);
  const tintOf = (k) => {
    const pal = {
      house: ["#f3e7d3", "#efd9c6", "#e8e2d0", "#f5efe4", "#e9d3b4", "#dfe6e1", "#f0d8d0"],
      office: ["#ffffff", "#f1ede4", "#e6e9ec"],
      metal: ["#ffffff", "#dfe8f0", "#f0ebe3", "#d6e2ea"],
    }[k];
    return pal ? new THREE.Color(pal[Math.floor(r() * pal.length)]) : white;
  };
  const roofTint = (k) => (k === "house" ? new THREE.Color(["#b5573b", "#a9664a", "#c9c2b8", "#9b4a32"][Math.floor(r() * 4)]) : new THREE.Color().setScalar(0.85 + r() * 0.2));

  for (const b of L.buildings) {
    const k = /house|detached|apartments|residential/.test(b.k) ? "house" : /industrial|warehouse|hangar|garage|construction|roof|greenhouse/.test(b.k) || b.h >= 12 && b.k === "yes" && r() < 0.5 ? "metal" : "office";
    const col = tintOf(k);
    if (b.k === "roof") {
      addPrism(A("metal"), A("metalRoof"), b.ring, 4, 0.6, { u: 12, v: 9, col });
      continue;
    }
    addPrism(A(k), A(k === "metal" ? "metalRoof" : "roof"), b.ring, 0, b.h, { u: k === "house" ? 8 : k === "metal" ? 12 : 8, v: k === "house" ? 6 : k === "metal" ? 12 : 6, col, roofCol: roofTint(k) });
  }

  for (const t of L.terminals) {
    if (t.ref === "T1" || t.ref === "T2") {
      const isT2 = t.ref === "T2";
      const h = isT2 ? 22 : 20;
      addPrism(A(isT2 ? "fins" : "glass"), null, t.ring, 0, h, { u: 12, v: 9 });
      // A floating roof slab with a deep overhang.
      const roofRing = offsetRing(outwardRing(t.ring), isT2 ? 9 : 7);
      addPrism(A(isT2 ? "timber" : "metal"), A(isT2 ? "t2Roof" : "t1Roof"), roofRing, h, isT2 ? 2.4 : 1.6, { u: 12, v: 9, roofScale: 110 });
    } else {
      addPrism(A("metal"), A("metalRoof"), t.ring, 0, Math.max(10, t.h), { u: 12, v: 12, col: tintOf("metal") });
    }
  }

  const buildings = new THREE.Group();
  for (const [k, a] of Object.entries(acc)) {
    if (!a.p.length) continue;
    const m = new THREE.Mesh(a.geometry(), mats[k]);
    m.castShadow = true;
    m.receiveShadow = true;
    buildings.add(m);
  }
  scene.add(buildings);

  // Jet bridges on stilts, from the terminal to the aircraft door.
  {
    const bridges = [];
    const legs = [];
    for (const jb of L.jetBridges) {
      for (let i = 0; i < jb.length - 1; i++) bridges.push(beam(jb[i], jb[i + 1], 4.2, 3.4, 3.2));
      const e = jb[jb.length - 1];
      const leg = new THREE.BoxGeometry(1.2, 4.2, 2.6);
      leg.translate(e[0], 2.1, e[1]);
      legs.push(leg);
      const cab = new THREE.BoxGeometry(4.2, 3.6, 4.2);
      cab.translate(e[0], 6, e[1]);
      bridges.push(cab);
    }
    if (bridges.length) {
      const m = new THREE.Mesh(merge(bridges), mats.bridge);
      const lm = new THREE.Mesh(merge(legs), mats.concrete);
      m.castShadow = lm.castShadow = true;
      scene.add(m, lm);
    }
  }

  // The ATC tower.
  if (L.tower) {
    const T = L.tower;
    const h = T.h || 65;
    const shaft = new THREE.CylinderGeometry(3.6, 5.5, h - 12, 20);
    shaft.translate(T.x, (h - 12) / 2, T.y);
    const deck = new THREE.CylinderGeometry(9.5, 7, 3, 20);
    deck.translate(T.x, h - 13.5, T.y);
    const roofG = new THREE.CylinderGeometry(11.5, 11, 1.4, 20);
    roofG.translate(T.x, h - 4.3, T.y);
    const mast = new THREE.CylinderGeometry(0.25, 0.25, 9, 6);
    mast.translate(T.x, h + 1, T.y);
    const cab = new THREE.CylinderGeometry(11, 9.2, 7, 20, 1, true);
    cab.translate(T.x, h - 8.5, T.y);
    const tower = new THREE.Mesh(merge([shaft, deck, roofG, mast]), mats.concrete);
    const cabM = new THREE.Mesh(cab, mats.cab);
    tower.castShadow = true;
    scene.add(tower, cabM);
  }

  // Trees: two canopy blobs each, instanced.
  {
    const tr = rng(4242);
    const spots = [];
    for (const t of B.trees) {
      spots.push(t);
      for (let i = 0; i < 2; i++) spots.push({ x: t.x + (tr() - 0.5) * 40, y: t.y + (tr() - 0.5) * 40, r: t.r * 0.8, h: t.h });
    }
    // T2's landscaped forecourt and the boulevard: denser, smaller trees.
    const t2 = L.terminals.find((t) => t.ref === "T2");
    if (t2) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of t2.ring) (x0 = Math.min(x0, x)), (y0 = Math.min(y0, y)), (x1 = Math.max(x1, x)), (y1 = Math.max(y1, y));
      for (let i = 0; i < 2500 && spots.length < B.trees.length * 3 + 500; i++) {
        const x = x0 - 60 + tr() * (x1 - x0 + 120);
        const y = y1 + tr() * 260;
        if (pointInRing(x, y, t2.ring) || L.roads.some((rd) => nearLine(x, y, rd.pts, rd.w / 2 + 3))) continue;
        spots.push({ x, y, r: 10 + tr() * 8, h: 12 + tr() * 8 });
      }
    }
    const canopyGeo = new THREE.IcosahedronGeometry(1, 1);
    const pos = canopyGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const f = 1 + (Math.sin(pos.getX(i) * 7.1) * Math.cos(pos.getY(i) * 5.3 + pos.getZ(i) * 3.7)) * 0.12;
      pos.setXYZ(i, pos.getX(i) * f, pos.getY(i) * f, pos.getZ(i) * f);
    }
    canopyGeo.computeVertexNormals();
    const trunkGeo = new THREE.CylinderGeometry(0.22, 0.35, 1, 6);
    trunkGeo.translate(0, 0.5, 0);
    const canopy = new THREE.InstancedMesh(canopyGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), spots.length);
    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 1 }), spots.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const greens = ["#3d6b2f", "#4a7a35", "#2f5c2a", "#5a8a3c", "#46703a", "#6b8f3e"].map((c) => new THREE.Color(c));
    spots.forEach((t, i) => {
      const rad = clamp(t.r * 0.32, 2.5, 8);
      const trunkH = clamp(t.h * 0.3, 2, 5);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), tr() * 6);
      m.compose(V3(t.x, t.y, trunkH + rad * 0.7), q, new THREE.Vector3(rad, rad * (0.8 + tr() * 0.4), rad));
      canopy.setMatrixAt(i, m);
      canopy.setColorAt(i, greens[Math.floor(tr() * greens.length)]);
      m.compose(V3(t.x, t.y, 0), q, new THREE.Vector3(1, trunkH + rad * 0.5, 1));
      trunks.setMatrixAt(i, m);
    });
    canopy.castShadow = trunks.castShadow = true;
    canopy.receiveShadow = true;
    scene.add(canopy, trunks);
  }

  // Night lights: runway edges, thresholds, taxiway edges, street lamps.
  const lights = (() => {
    const p = [];
    const c = [];
    const add = (x, y, z, col) => {
      p.push(x, z, y);
      c.push(col.r, col.g, col.b);
    };
    const yellowW = new THREE.Color("#fff3c4");
    const green = new THREE.Color("#4dff7a");
    const red = new THREE.Color("#ff3b30");
    const blue = new THREE.Color("#4f7dff");
    const amber = new THREE.Color("#ffb347");
    for (const rw of RUNWAYS) {
      const ux = Math.cos(rw.angle);
      const uy = Math.sin(rw.angle);
      for (let u = 0; u <= rw.length; u += 60) {
        for (const s of [-1, 1]) add(rw.x0 + ux * u - uy * s * (rw.width / 2 + 2), rw.y0 + uy * u + ux * s * (rw.width / 2 + 2), 0.5, yellowW);
      }
      for (let u = 300; u < rw.length - 300; u += 30) add(rw.x0 + ux * u, rw.y0 + uy * u, 0.3, new THREE.Color("#e8f0ff"));
      for (let v = -rw.width / 2; v <= rw.width / 2; v += 4) {
        add(rw.x0 - uy * v - ux * 2, rw.y0 + ux * v - uy * 2, 0.5, green);
        add(rw.x1 - uy * v + ux * 2, rw.y1 + ux * v + uy * 2, 0.5, red);
      }
      // Approach lights, 900 m out at both ends.
      for (let u = 60; u <= 900; u += 30) {
        add(rw.x0 - ux * u, rw.y0 - uy * u, 1, yellowW);
        add(rw.x1 + ux * u, rw.y1 + uy * u, 1, yellowW);
      }
    }
    for (const t of L.taxiways) {
      for (let i = 0; i < t.pts.length - 1; i++) {
        const [ax, ay] = t.pts[i];
        const [bx, by] = t.pts[i + 1];
        const len = Math.hypot(bx - ax, by - ay);
        for (let s = 0; s < len; s += 30) add(ax + ((bx - ax) * s) / len, ay + ((by - ay) * s) / len, 0.3, s % 60 < 30 ? green : blue);
      }
    }
    for (const rd of L.roads) {
      if (rd.w < 8) continue;
      for (let i = 0; i < rd.pts.length - 1; i++) {
        const [ax, ay] = rd.pts[i];
        const [bx, by] = rd.pts[i + 1];
        const len = Math.hypot(bx - ax, by - ay);
        for (let s = 0; s < len; s += 45) add(ax + ((bx - ax) * s) / len, ay + ((by - ay) * s) / len, 9, amber);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 4, sizeAttenuation: false, vertexColors: true, map: glowSprite(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    pts.visible = false;
    scene.add(pts);
    return pts;
  })();

  // Apron floodlights: a few warm lights over the stands at night.
  const flood = [];
  {
    const gates = L.gates || [];
    const groups = [];
    for (const g of gates) {
      const c = groups.find((q) => Math.hypot(q.x - g.x, q.y - g.y) < 350);
      if (c) {
        c.n++;
        c.x += (g.x - c.x) / c.n;
        c.y += (g.y - c.y) / c.n;
      } else groups.push({ x: g.x, y: g.y, n: 1 });
    }
    for (const g of groups.slice(0, 6)) {
      const l = new THREE.PointLight(0xffd59a, 0, 700, 2);
      l.position.copy(V3(g.x, g.y, 45));
      l.visible = false;
      flood.push(l);
      scene.add(l);
    }
  }

  // --- vehicles (instanced boxes)
  const MAXV = 900;
  const carGeo = new THREE.BoxGeometry(1, 1, 1);
  carGeo.translate(0, 0.5, 0);
  const cars = new THREE.InstancedMesh(carGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.4 }), MAXV);
  const cabins = new THREE.InstancedMesh(carGeo, new THREE.MeshStandardMaterial({ color: 0x1d252c, roughness: 0.15, metalness: 0.6 }), MAXV);
  cars.castShadow = true;
  cars.count = cabins.count = 0;
  scene.add(cars, cabins);
  const vColor = new THREE.Color();

  // --- aircraft
  const G = airlinerGeometry();
  const paint = new Map();
  const matFor = (hex, opts = {}) => {
    const key = hex + JSON.stringify(opts);
    if (!paint.has(key)) paint.set(key, new THREE.MeshStandardMaterial({ color: new THREE.Color(hex), roughness: 0.35, metalness: 0.15, ...opts }));
    return paint.get(key);
  };
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1a1d22, roughness: 0.3, metalness: 0.4 });
  const glowTex = glowSprite();
  const beaconMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xff3b30, sizeAttenuation: false, depthWrite: false, blending: THREE.AdditiveBlending, transparent: true });
  const strobeMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xffffff, sizeAttenuation: false, depthWrite: false, blending: THREE.AdditiveBlending, transparent: true });
  const planes = new Map();
  const planeGroup = new THREE.Group();
  scene.add(planeGroup);

  function makePlane(p) {
    const liv = airlineFor(p.callsign);
    const outer = new THREE.Group();
    const inner = new THREE.Group();
    const parts = [
      new THREE.Mesh(G.body, matFor(liv.body)),
      new THREE.Mesh(G.tail, matFor(liv.tail)),
      new THREE.Mesh(G.engines, matFor(liv.stripe)),
      new THREE.Mesh(G.dark, darkMat),
      new THREE.Mesh(G.gear, darkMat),
    ];
    for (const m of parts) {
      m.castShadow = true;
      inner.add(m);
    }
    const gear = parts[4];
    const beacon = new THREE.Sprite(beaconMat);
    beacon.position.set(0, 5.6, 0);
    beacon.scale.setScalar(0.018);
    const strobes = [1, -1].map((s) => {
      const sp = new THREE.Sprite(strobeMat);
      sp.position.set(-5.8, 2.6, 17.4 * s);
      sp.scale.setScalar(0.014);
      return sp;
    });
    inner.add(beacon, ...strobes);
    outer.add(inner);
    const sc = sizeClass(p.type);
    const k = sc.wide ? 1.75 : sc.scale < 1 ? 0.72 : 1;
    inner.scale.setScalar(k);
    planeGroup.add(outer);
    return { outer, inner, gear, beacon, strobes, callsign: p.callsign, seen: 0 };
  }

  // Shadow dots and drop lines for airborne aircraft, so height reads.
  const MAXP = 400;
  const dotGeo = new THREE.CircleGeometry(1, 20);
  dotGeo.rotateX(-Math.PI / 2);
  const dots = new THREE.InstancedMesh(dotGeo, new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22, depthWrite: false }), MAXP);
  dots.count = 0;
  dots.renderOrder = 2;
  scene.add(dots);
  const dropGeo = new THREE.BufferGeometry();
  dropGeo.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(MAXP * 6), 3));
  const drops = new THREE.LineSegments(dropGeo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false }));
  drops.frustumCulled = false;
  scene.add(drops);

  const selRing = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringSprite(), sizeAttenuation: false, depthTest: false, transparent: true }));
  selRing.scale.setScalar(0.07);
  selRing.renderOrder = 10;
  selRing.visible = false;
  scene.add(selRing);

  // --- per-frame state
  let width = 1;
  let height = 1;
  const tmp = new THREE.Vector3();
  const m4 = new THREE.Matrix4();
  const q4 = new THREE.Quaternion();
  const yAxis = new THREE.Vector3(0, 1, 0);
  let wasNight = null;

  function setSize(w, h) {
    width = w;
    height = h;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
  }

  function applySky(ms, mode, rain) {
    const s = sunPosition(ms);
    let dir = s.dir;
    let el = s.elevation;
    if (mode === "night" && el > -8) {
      el = -14;
      dir = new THREE.Vector3(-0.3, Math.sin(el * DEG), 0.6).normalize();
    } else if (mode === "day" && el < 15) {
      el = 40;
      dir = new THREE.Vector3(0.4, Math.sin(el * DEG), 0.5).normalize();
    }
    const night = el < -4;
    const dusk = clamp((el + 4) / 14, 0, 1); // 0 at night, 1 in daylight
    su.sunPosition.value.copy(dir);
    su.turbidity.value = rain ? 18 : 6;
    sun.intensity = night ? 0.25 : 3.8 * clamp((el + 1) / 12, 0.08, 1) * (rain ? 0.45 : 1);
    sun.color.set(night ? 0x9fb4ff : el < 10 ? 0xffc890 : 0xfff1dc);
    const lightDir = night ? new THREE.Vector3(-0.3, 0.8, 0.4).normalize() : dir.clone().setY(Math.max(0.08, dir.y));
    hemi.intensity = night ? 0.18 : 0.25 + 0.55 * dusk * (rain ? 1.3 : 1);
    hemi.color.set(night ? 0x5a6fa8 : 0xcfe3ff);
    renderer.toneMappingExposure = night ? 0.85 : 0.42 + 0.12 * (1 - dusk);
    sky.visible = !night;
    scene.background = night ? new THREE.Color(0x070b18) : null;
    const fogDay = new THREE.Color(rain ? 0x9aa4ad : 0xc9d6e2);
    const fogDusk = new THREE.Color(0xd6a888);
    const fogNight = new THREE.Color(0x0b1224);
    scene.fog.color.copy(night ? fogNight : el < 8 ? fogDusk.clone().lerp(fogDay, clamp(el / 8, 0, 1)) : fogDay);
    scene.fog.density = rain ? 0.00011 : night ? 0.00005 : 0.000035;

    if (night !== wasNight) {
      wasNight = night;
      lights.visible = night || el < 3;
      for (const l of flood) {
        l.visible = night;
        l.intensity = night ? 15000 : 0;
      }
      const glow = night ? 1.2 : 0;
      for (const k of ["glass", "fins", "office", "house", "metal"]) mats[k].emissiveIntensity = glow;
      mats.cab.emissiveIntensity = night ? 0.6 : 0;
    }
    // Reflections: re-render the sky into the environment map now and then.
    const key = night ? "night" : `${Math.round(el / 4)}|${rain}`;
    if (key !== envKey) {
      envKey = key;
      envSky.material.uniforms.sunPosition.value.copy(dir);
      envSky.material.uniforms.turbidity.value = su.turbidity.value;
      envSky.material.uniforms.rayleigh.value = su.rayleigh.value;
      if (envTarget) envTarget.dispose();
      envTarget = night ? null : pmrem.fromScene(envScene, 0.02);
      scene.environment = envTarget ? envTarget.texture : null;
      scene.environmentIntensity = 0.45;
    }
    return { lightDir, night };
  }

  /** Draw one frame. Returns the planes' screen positions for the overlay. */
  function render({ planes: list, traffic, env, selected, hover, dt, now }) {
    controls.update();
    const dist = camera.position.distanceTo(controls.target);
    camera.near = clamp(dist / 400, 0.5, 60);
    camera.far = 400000;
    camera.updateProjectionMatrix();

    const { lightDir, night } = applySky(now, env.override, env.rain);
    // Shadows follow the view.
    const S = clamp(dist * 0.7, 180, 3500);
    const sc = sun.shadow.camera;
    if (sc.right !== S) {
      sc.left = -S;
      sc.right = S;
      sc.top = S;
      sc.bottom = -S;
      sc.updateProjectionMatrix();
    }
    sun.shadow.normalBias = S / 900;
    sun.target.position.copy(controls.target).setY(0);
    sun.position.copy(sun.target.position).addScaledVector(lightDir, 8000);
    sun.castShadow = !night;

    // Aircraft.
    const seen = new Set();
    const out = [];
    let nd = 0;
    const dp = dropGeo.attributes.position.array;
    const blink = (now % 1200) < 120;
    for (const p of list) {
      seen.add(p.hex);
      let P = planes.get(p.hex);
      if (!P || P.callsign !== p.callsign) {
        if (P) planeGroup.remove(P.outer);
        P = makePlane(p);
        planes.set(p.hex, P);
      }
      const z = p.onGround ? 0 : p.z;
      P.outer.position.set(p.x, z, p.y);
      P.outer.rotation.y = Math.PI / 2 - p.track * DEG;
      const climb = p.onGround ? 0 : clamp(Math.atan2((p.vrate || 0) * 0.3048 / 60, Math.max(60, (p.gs || 0) * 0.5144)), -0.12, 0.25);
      P.inner.rotation.z += (climb - P.inner.rotation.z) * Math.min(1, dt * 2);
      P.gear.visible = p.onGround || z < 600;
      P.beacon.visible = blink || (now % 1200 > 600 && now % 1200 < 720);
      for (const s of P.strobes) s.visible = night && (now % 1500) < 90;
      if (!p.onGround && z > 25 && nd < MAXP && Math.hypot(p.x, p.y) < 30000) {
        const k = P.inner.scale.x * 18;
        m4.compose(V3(p.x, p.y, 0.4), q4.identity(), new THREE.Vector3(k, 1, k * 0.6));
        dots.setMatrixAt(nd, m4);
        dp.set([p.x, z, p.y, p.x, 0.3, p.y], nd * 6);
        nd++;
      }
      tmp.set(p.x, z + 6, p.y).project(camera);
      if (tmp.z < 1 && Math.abs(tmp.x) < 1.2 && Math.abs(tmp.y) < 1.2) out.push({ p, sx: ((tmp.x + 1) / 2) * width, sy: ((1 - tmp.y) / 2) * height });
      if (p.hex === selected || p.hex === hover) {
        selRing.position.set(p.x, z + 4, p.y);
        selRing.visible = true;
      }
    }
    if (!list.some((p) => p.hex === selected || p.hex === hover)) selRing.visible = false;
    for (const [hex, P] of planes) {
      if (!seen.has(hex)) {
        planeGroup.remove(P.outer);
        planes.delete(hex);
      }
    }
    dots.count = nd;
    dots.instanceMatrix.needsUpdate = true;
    dropGeo.setDrawRange(0, nd * 2);
    dropGeo.attributes.position.needsUpdate = true;

    // Road vehicles, at their real size.
    let nv = 0;
    if (traffic) {
      for (const lane of traffic.lanes) {
        for (const c of lane.cars) {
          if (nv >= MAXV) break;
          const pt = pointAt(lane.road, c.s, lane.offset);
          const k = c.k;
          const L2 = k.l * 0.75;
          const W2 = k.w * 0.62;
          q4.setFromAxisAngle(yAxis, -pt.angle);
          m4.compose(V3(pt.x, pt.y, 0.25), q4, new THREE.Vector3(L2, k.kind === "bike" ? 1.1 : 1.0, W2));
          cars.setMatrixAt(nv, m4);
          cars.setColorAt(nv, vColor.set(k.kind === "auto" ? "#2bb24c" : k.body));
          m4.compose(V3(pt.x, pt.y, 1.2), q4, new THREE.Vector3(L2 * 0.55, k.kind === "auto" ? 0.9 : 0.55, W2 * 0.92));
          cabins.setMatrixAt(nv, m4);
          nv++;
        }
      }
    }
    cars.count = cabins.count = nv;
    cars.instanceMatrix.needsUpdate = cabins.instanceMatrix.needsUpdate = true;
    if (cars.instanceColor) cars.instanceColor.needsUpdate = true;

    renderer.render(scene, camera);
    return out;
  }

  function project(x, y, z = 0) {
    tmp.set(x, z, y).project(camera);
    if (tmp.z > 1 || tmp.z < -1) return null;
    return { sx: ((tmp.x + 1) / 2) * width, sy: ((1 - tmp.y) / 2) * height };
  }

  /** Keep the orbit, slide the view towards a point. */
  function follow(x, y, z, dt) {
    const goal = V3(x, y, z);
    const d = goal.sub(controls.target).multiplyScalar(Math.min(1, dt * 3));
    controls.target.add(d);
    camera.position.add(d);
  }

  /** Move in close to a point (when the user picks a plane). */
  function focus(x, y, z, onGround) {
    const want = onGround ? 450 : 1600;
    const off = camera.position.clone().sub(controls.target);
    if (off.length() > want) off.setLength(want);
    controls.target.copy(V3(x, y, z));
    camera.position.copy(controls.target).add(off);
  }

  function zoom(f) {
    const off = camera.position.clone().sub(controls.target);
    off.setLength(clamp(off.length() / f, controls.minDistance, controls.maxDistance));
    camera.position.copy(controls.target).add(off);
  }

  /** Roughly what the pixel view's zoom would be at this distance. */
  function zoomLevel() {
    return 5000 / camera.position.distanceTo(controls.target);
  }

  function dispose() {
    controls.dispose();
    renderer.dispose();
    canvas.remove();
  }

  return { canvas, render, project, setSize, home, follow, focus, zoom, zoomLevel, dispose, controls, camera, renderer, scene, sun };
}

function nearLine(x, y, pts, d) {
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const l2 = dx * dx + dy * dy || 1;
    const t = clamp(((x - ax) * dx + (y - ay) * dy) / l2, 0, 1);
    if (Math.hypot(ax + dx * t - x, ay + dy * t - y) < d) return true;
  }
  return false;
}
