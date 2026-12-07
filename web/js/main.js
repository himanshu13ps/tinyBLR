import { makeCamera, project, unproject, scale, istParts, RUNWAYS, runwayY } from "./geo.js";
import { Tracker, airlineFor, phaseOf } from "./flights.js";
import { simulateAircraft } from "./sim.js";
import { buildScene, drawGround, sceneSprites, sceneLabels, groundDepth } from "./scene.js";
import { loadLayout } from "./layout.js";
import { loadFlightInfo, flightLabel, matchesQuery, looksLikeFlightNumber } from "./flightinfo.js";
import { Traffic } from "./traffic.js";
import { drawPlane, edgeMarker } from "./planes.js";

const $ = (id) => document.getElementById(id);
const stage = $("stage");
const world = $("world");
const overlay = $("overlay");
const wctx = world.getContext("2d");
const octx = overlay.getContext("2d");
const tooltip = $("tooltip");

const params = new URLSearchParams(location.search);

// ?at=HH:MM shifts the clock so the scene shows that IST time (handy for a
// demo at night, or to see rush hour). Live data is only used at the real time.
const clockOffset = (() => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(params.get("at") || "");
  if (!m) return 0;
  const want = Number(m[1]) * 3600 + Number(m[2]) * 60;
  return (want - istParts(Date.now()).secondsOfDay) * 1000;
})();
const clock = () => Date.now() + clockOffset;
const state = {
  mode: "connecting", // live | sim
  forceSim: params.get("sim") === "1" || params.has("at"),
  pixel: params.get("pixel") !== "0",
  // "pixel" (the isometric pixel art) or "3d" (three.js, loaded on demand).
  view: params.get("view") === "3d" || (!params.has("view") && localStorage.getItem("tinyblr.view") === "3d") ? "3d" : "pixel",
  rain: params.get("rain") === "1" ? true : null, // null = automatic
  nightOverride: params.has("night") ? params.get("night") === "1" : null,
  selected: null,
  query: "",
  follow: false,
  hoverHex: null,
  mouse: null,
  lastLive: 0,
  error: "",
};

const cam = makeCamera(innerWidth, innerHeight);
const HOME = { cx: 500, cy: -250, zoom: 1.5 };
Object.assign(cam, HOME);
const tracker = new Tracker();
let traffic = new Traffic();
let LABELS = [];
let sceneData = null; // buildScene() output, shared with the 3D view
let view3d = null; // the 3D view, once loaded
let view3dLoading = null;
let raindrops = [];

// ---------------------------------------------------------------- data feed
// The page asks a tinyBLR server for flights: the one that served it if there
// is one (same origin), otherwise the public one on Fly.io (e.g. when the page
// is on GitHub Pages). The server polls adsb.lol once for every viewer.
// Browsers can't read adsb.lol directly: it sends no CORS header.
const FEEDS = ["api/flights", "https://tinyblr.fly.dev/api/flights"];
const feed = { i: 0 };

async function poll() {
  if (state.forceSim) return useSim();
  for (let tries = 0; tries < FEEDS.length; tries++) {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 8000);
      const res = await fetch(FEEDS[feed.i], { cache: "no-store", signal: ctl.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const doc = await res.json();
      if (doc.mode === "live" && Array.isArray(doc.data?.ac)) {
        state.mode = "live";
        state.lastLive = clock();
        tracker.update(doc.data.ac, clock() - (doc.age_ms || 0));
        return;
      }
      // A server answered but has no live data (upstream down): don't hop.
      state.error = doc.error || "no live data";
      return useSim();
    } catch (e) {
      state.error = String(e.message || e);
      feed.i = (feed.i + 1) % FEEDS.length; // try the next server
    }
  }
  useSim();
}

function useSim() {
  if (state.mode === "live" && clock() - state.lastLive < 30_000) return; // brief blip: keep coasting
  if (state.mode !== "sim") tracker.planes.clear();
  state.mode = "sim";
  tracker.update(simulateAircraft(clock()), clock());
}

// The simulation is cheap; refresh it more often than the network poll.
function startFeed() {
  poll();
  setInterval(poll, 5000);
  setInterval(() => state.mode === "sim" && tracker.update(simulateAircraft(clock()), clock()), 1000);
}

// ---------------------------------------------------------------- layout
function resize() {
  const r = stage.getBoundingClientRect();
  cam.width = r.width;
  cam.height = r.height;
  const dpr = window.devicePixelRatio || 1;
  // Pixel mode renders the world at half resolution and scales it up crisply.
  cam.dpr = state.pixel ? 0.5 : dpr;
  world.width = Math.round(r.width * cam.dpr);
  world.height = Math.round(r.height * cam.dpr);
  world.classList.toggle("pixelated", state.pixel);
  overlay.width = Math.round(r.width * dpr);
  overlay.height = Math.round(r.height * dpr);
  overlay.dataset.dpr = dpr;
  if (view3d) view3d.setSize(r.width, r.height);
}
addEventListener("resize", resize);
resize();
if (cam.width < 700) {
  // Phones: start zoomed out with the flight list tucked away.
  HOME.zoom = 0.8;
  cam.zoom = 0.8;
  $("panel").classList.add("collapsed");
  $("collapse").textContent = "+";
}

function viewBounds(pad = 0) {
  const corners = [unproject(cam, 0, 0), unproject(cam, cam.width, 0), unproject(cam, 0, cam.height), unproject(cam, cam.width, cam.height)];
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  const b = { x0: Math.min(...xs) - pad, x1: Math.max(...xs) + pad, y0: Math.min(...ys) - pad, y1: Math.max(...ys) + pad };
  b.contains = (x, y, p = 0) => x >= b.x0 - p && x <= b.x1 + p && y >= b.y0 - p && y <= b.y1 + p;
  return b;
}

// ---------------------------------------------------------------- input
const clampZoom = (z) => Math.max(0.15, Math.min(14, z));

function zoomAt(factor, sx = cam.width / 2, sy = cam.height / 2) {
  const before = unproject(cam, sx, sy);
  cam.zoom = clampZoom(cam.zoom * factor);
  const after = unproject(cam, sx, sy);
  cam.cx += before.x - after.x;
  cam.cy += before.y - after.y;
}

let drag = null;
const pointers = new Map();
stage.addEventListener("pointerdown", (e) => {
  if (e.target.closest("#panel, #zoom, #hud, #viewmode")) return;
  if (is3d()) {
    // The 3D view's own controls pan, rotate and zoom; only watch for clicks.
    drag = { x: e.offsetX, y: e.offsetY, moved: 0, pinch: null, three: true };
    pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    return;
  }
  stage.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
  drag = { x: e.offsetX, y: e.offsetY, moved: 0, pinch: null };
});
stage.addEventListener("pointermove", (e) => {
  state.mouse = { x: e.offsetX, y: e.offsetY };
  if (!drag || !pointers.has(e.pointerId)) return;
  const prev = pointers.get(e.pointerId);
  pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
  if (drag.three) {
    drag.moved += Math.abs(e.offsetX - prev.x) + Math.abs(e.offsetY - prev.y) + (pointers.size > 1 ? 10 : 0);
    if (drag.moved > 4) state.follow = false;
    return;
  }
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (drag.pinch) zoomAt(d / drag.pinch, (a.x + b.x) / 2, (a.y + b.y) / 2);
    drag.pinch = d;
    drag.moved += 10;
    return;
  }
  const s = scale(cam);
  const dx = e.offsetX - prev.x;
  const dy = e.offsetY - prev.y;
  drag.moved += Math.abs(dx) + Math.abs(dy);
  if (drag.moved > 4) {
    stage.classList.add("dragging");
    state.follow = false;
    // Inverse of the iso projection for a screen-space delta.
    const a = dx / s;
    const b = dy / (s * 0.5);
    cam.cx -= (a + b) / 2;
    cam.cy -= (b - a) / 2;
  }
});
const endPointer = (e) => {
  pointers.delete(e.pointerId);
  if (drag && pointers.size === 0) {
    if (drag.moved <= 4) clickAt(e.offsetX, e.offsetY);
    drag = null;
    stage.classList.remove("dragging");
  } else if (drag) drag.pinch = null;
};
stage.addEventListener("pointerup", endPointer);
stage.addEventListener("pointercancel", endPointer);
stage.addEventListener("pointerleave", () => (state.mouse = null));
stage.addEventListener("wheel", (e) => {
  if (is3d()) return; // handled by the 3D controls
  e.preventDefault();
  zoomAt(Math.exp(-e.deltaY * 0.0015), e.offsetX, e.offsetY);
}, { passive: false });

document.querySelectorAll("#zoom [data-zoom]").forEach((b) => b.addEventListener("click", () => (is3d() ? view3d.zoom(Number(b.dataset.zoom)) : zoomAt(Number(b.dataset.zoom)))));
$("home").addEventListener("click", () => {
  if (is3d()) view3d.home();
  Object.assign(cam, HOME);
  state.follow = false;
  state.selected = null;
});
$("collapse").addEventListener("click", () => {
  const p = $("panel");
  p.classList.toggle("collapsed");
  $("collapse").textContent = p.classList.contains("collapsed") ? "+" : "–";
});

addEventListener("keydown", (e) => {
  if (e.target.closest?.("input, textarea")) return;
  const k = e.key.toLowerCase();
  if (k === "p" && !is3d()) {
    state.pixel = !state.pixel;
    resize();
  } else if (k === "3") setView(is3d() ? "pixel" : "3d"); else if (k === "r") state.rain = !(state.rain ?? autoRain());
  else if (k === "n") state.nightOverride = !(state.nightOverride ?? autoNight());
  else if (k === "+" || k === "=") is3d() ? view3d.zoom(1.25) : zoomAt(1.25);
  else if (k === "-") is3d() ? view3d.zoom(0.8) : zoomAt(0.8);
  else if (k === "escape") {
    state.selected = null;
    state.follow = false;
  } else if (k === "s") {
    state.forceSim = !state.forceSim;
    state.mode = "connecting";
    tracker.planes.clear();
    poll();
  }
});

let screenPlanes = [];
function planeAt(sx, sy, radius = 16) {
  let best = null;
  let bd = radius;
  for (const sp of screenPlanes) {
    const d = Math.hypot(sp.sx - sx, sp.sy - sy);
    if (d < bd) {
      bd = d;
      best = sp.p;
    }
  }
  return best;
}

function clickAt(sx, sy) {
  const p = planeAt(sx, sy, 22);
  if (p) select(p.hex);
  else {
    state.selected = null;
    state.follow = false;
  }
}

function select(hex) {
  state.selected = hex;
  state.follow = true;
  if (cam.zoom < 1.5) cam.zoom = 1.5;
  if (is3d()) {
    const p = tracker.list().find((q) => q.hex === hex);
    if (p) view3d.focus(p.x, p.y, p.onGround ? 0 : p.z, p.onGround);
  }
}

// ---------------------------------------------------------------- 3D view
const is3d = () => state.view === "3d" && !!view3d;

/** Switch between the pixel view and the 3D view (loading three.js once). */
async function setView(v) {
  state.view = v;
  try {
    localStorage.setItem("tinyblr.view", v);
  } catch {}
  document.querySelectorAll("#viewmode button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === v)));
  if (v === "3d" && !view3d) {
    const badge = $("mode");
    badge.textContent = "loading 3D…";
    try {
      view3dLoading ||= import("./view3d.js");
      const mod = await view3dLoading;
      if (!view3d) {
        view3d = mod.createView3D({ container: stage, layout: window.tinyBLR.layout, scene: sceneData });
        resize();
      }
    } catch (e) {
      console.error(e);
      state.view = "pixel";
      state.error = "3D view unavailable: " + (e.message || e);
      badge.title = state.error;
      document.querySelectorAll("#viewmode button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === "pixel")));
    }
  }
  stage.classList.toggle("three", state.view === "3d" && !!view3d);
  $("hint").innerHTML = is3d()
    ? "Drag to pan · right-drag, Shift+drag or two fingers to rotate and tilt · scroll/pinch to zoom · click a plane to follow · <kbd>3</kbd> pixel view · <kbd>R</kbd> rain · <kbd>N</kbd> night"
    : "Drag to pan · scroll/pinch to zoom · click a plane to follow · <kbd>3</kbd> 3D view · <kbd>P</kbd> pixels · <kbd>R</kbd> rain · <kbd>N</kbd> night";
  uiTick = 0;
}
document.querySelectorAll("#viewmode button").forEach((b) => b.addEventListener("click", () => setView(b.dataset.view)));

// ---------------------------------------------------------------- environment
function autoNight(ms = clock()) {
  const h = istParts(ms).hours;
  return h < 6 || h >= 19;
}
function autoRain(ms = clock()) {
  // Bengaluru's famous 4 pm drizzle: on roughly a third of afternoons.
  const p = istParts(ms);
  const day = Math.floor((ms + 5.5 * 3600e3) / 86400e3);
  return p.hours >= 15 && p.hours < 18 && (day * 2654435761) % 3 === 0;
}
function tint(ms) {
  if (state.nightOverride !== null) return state.nightOverride ? { c: "#4a5890", night: true } : { c: null, night: false };
  const h = istParts(ms).hours + istParts(ms).minutes / 60;
  if (h >= 6 && h < 7) return { c: "#ffd7b0", night: false };
  if (h >= 18 && h < 19) return { c: "#f4b58a", night: false };
  if (h >= 19 || h < 6) return { c: "#4a5890", night: true };
  return { c: null, night: false };
}

// ---------------------------------------------------------------- render
let last = performance.now();
let uiTick = 0;

function frame(t) {
  const dt = Math.min(0.1, (t - last) / 1000);
  last = t;
  const now = clock();
  tracker.step(now, dt);
  traffic.step(dt, now);
  const planes = tracker.list();

  if (state.follow && state.selected) {
    const p = planes.find((q) => q.hex === state.selected);
    if (p) {
      cam.cx += (p.x - cam.cx) * Math.min(1, dt * 3);
      cam.cy += (p.y - cam.cy) * Math.min(1, dt * 3);
      if (is3d()) view3d.follow(p.x, p.y, p.onGround ? 0 : p.z, dt);
    } else state.follow = false;
  }

  const tn = tint(now);
  if (is3d()) {
    const rain = state.rain ?? autoRain(now);
    const override = state.nightOverride === null ? null : state.nightOverride ? "night" : "day";
    screenPlanes = view3d.render({ planes, traffic, env: { override, rain }, selected: state.selected, hover: state.hoverHex, dt, now });
    drawOverlay(planes, [], { time: t, night: tn.night }, now);
    if (rain) drawRain(octx, dt);
    if (uiTick++ % 30 === 0) updateUI(planes, now);
    requestAnimationFrame(frame);
    return;
  }
  const env = { time: t, night: tn.night };
  const view = viewBounds(400);

  // World layer.
  wctx.setTransform(cam.dpr, 0, 0, cam.dpr, 0, 0);
  wctx.fillStyle = "#6e9a4a";
  wctx.fillRect(0, 0, cam.width, cam.height);
  drawGround(wctx, cam, env);

  const sprites = [...sceneSprites(cam, env, view), ...traffic.sprites(cam, view, env)];
  const ground = planes.filter((p) => p.onGround || p.z < 30);
  const air = planes.filter((p) => !(p.onGround || p.z < 30)).sort((a, b) => a.z - b.z);
  screenPlanes = [];
  for (const p of ground) {
    sprites.push({
      depth: groundDepth(p.x, p.y, p.x + p.y + 20),
      draw: (ctx) => screenPlanes.push({ p, ...drawPlane(ctx, cam, p, { time: t, night: env.night, selected: p.hex === state.selected }) }),
    });
  }
  sprites.sort((a, b) => a.depth - b.depth);
  for (const s of sprites) s.draw(wctx);
  for (const p of air) {
    if (!view.contains(p.x, p.y, 3000)) continue;
    screenPlanes.push({ p, ...drawPlane(wctx, cam, p, { time: t, night: env.night, selected: p.hex === state.selected }) });
  }

  if (tn.c) {
    wctx.globalCompositeOperation = "multiply";
    wctx.fillStyle = tn.c;
    wctx.fillRect(0, 0, cam.width, cam.height);
    wctx.globalCompositeOperation = "source-over";
    if (tn.night) drawNightGlow(wctx, view);
  }
  if (state.rain ?? autoRain(now)) drawRain(wctx, dt);

  drawOverlay(planes, sprites, env, now);

  if (uiTick++ % 30 === 0) updateUI(planes, now);
  requestAnimationFrame(frame);
}

function drawNightGlow(ctx, view) {
  ctx.globalCompositeOperation = "lighter";
  for (const r of RUNWAYS) {
    for (let x = r.x0; x <= r.x1; x += 120) {
      const ry = runwayY(r, x);
      for (const y of [ry - r.width / 2 - 4, ry + r.width / 2 + 4]) {
        if (!view.contains(x, y)) continue;
        const q = project(cam, x, y, 0);
        ctx.fillStyle = "rgba(255,230,150,0.55)";
        ctx.fillRect(q.sx - 1, q.sy - 1, 2.5, 2.5);
      }
    }
  }
  ctx.globalCompositeOperation = "source-over";
}

function drawRain(ctx, dt) {
  const target = Math.round((cam.width * cam.height) / 2500);
  while (raindrops.length < target) raindrops.push({ x: Math.random() * cam.width, y: Math.random() * cam.height, v: 400 + Math.random() * 300 });
  raindrops.length = Math.min(raindrops.length, target);
  ctx.strokeStyle = "rgba(200,215,235,0.45)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const d of raindrops) {
    d.y += d.v * dt;
    d.x -= d.v * dt * 0.15;
    if (d.y > cam.height) {
      d.y = -10;
      d.x = Math.random() * (cam.width + 100);
    }
    ctx.moveTo(d.x, d.y);
    ctx.lineTo(d.x + 2, d.y - 9);
  }
  ctx.stroke();
  ctx.fillStyle = "rgba(60,70,90,0.12)";
  ctx.fillRect(0, 0, cam.width, cam.height);
}

function label(ctx, sx, sy, text, sub, opts = {}) {
  ctx.font = `${opts.bold ? "600 " : ""}12px ui-monospace, Menlo, monospace`;
  const w = Math.max(ctx.measureText(text).width, sub ? (ctx.font = "10px ui-monospace, Menlo, monospace", ctx.measureText(sub).width) : 0) + 10;
  const h = sub ? 30 : 18;
  ctx.fillStyle = opts.bg || "rgba(12,15,20,0.78)";
  ctx.fillRect(sx - w / 2, sy - h - 6, w, h);
  ctx.fillStyle = opts.color || "#f2f5f8";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.font = `${opts.bold ? "600 " : ""}12px ui-monospace, Menlo, monospace`;
  ctx.fillText(text, sx, sy - h - 3);
  if (sub) {
    ctx.fillStyle = "#aab4c0";
    ctx.font = "10px ui-monospace, Menlo, monospace";
    ctx.fillText(sub, sx, sy - h + 12);
  }
}

function drawOverlay(planes, sprites, env, now) {
  const dpr = Number(overlay.dataset.dpr) || 1;
  octx.setTransform(dpr, 0, 0, dpr, 0, 0);
  octx.clearRect(0, 0, cam.width, cam.height);
  const three = is3d();
  const zoom = three ? view3d.zoomLevel() : cam.zoom;
  const proj = three ? (x, y, z) => view3d.project(x, y, z) : (x, y, z) => project(cam, x, y, z);

  for (const l of LABELS) {
    if (zoom < l.minZoom) continue;
    const q = proj(l.x, l.y, l.z || 0);
    if (!q || q.sx < -200 || q.sy < -50 || q.sx > cam.width + 200 || q.sy > cam.height + 50) continue;
    label(octx, q.sx, q.sy, l.text, l.sub);
  }
  for (const s of sprites) {
    if (!s.label) continue;
    const q = project(cam, s.label.x, s.label.y, 0);
    label(octx, q.sx, q.sy - 6, s.label.text);
  }
  for (const h of traffic.honks) {
    const q = proj(h.x, h.y, 2);
    if (!q) continue;
    octx.globalAlpha = 1 - h.t / 1.2;
    octx.fillStyle = "#ffe066";
    octx.font = "bold 11px ui-monospace, Menlo, monospace";
    octx.textAlign = "center";
    octx.fillText("PAAM!", q.sx, q.sy - 14 - h.t * 14);
    octx.globalAlpha = 1;
  }

  // Callsign tags: always for the selected/hovered plane, others when zoomed in.
  const hover = state.mouse ? planeAt(state.mouse.x, state.mouse.y) : null;
  state.hoverHex = hover?.hex || null;
  for (const sp of screenPlanes) {
    const p = sp.p;
    const show = p.hex === state.selected || p.hex === state.hoverHex || zoom > 2.2 || (!p.onGround && p.z < 1500 && zoom > 1.1);
    if (!show || !p.callsign) continue;
    const liv = airlineFor(p.callsign);
    const tag = flightLabel(p.callsign).primary;
    octx.font = "600 11px ui-monospace, Menlo, monospace";
    const w = octx.measureText(tag).width + 10;
    octx.fillStyle = liv.tail;
    octx.fillRect(sp.sx + 10, sp.sy - 22, w, 15);
    octx.fillStyle = "#fff";
    octx.textAlign = "left";
    octx.textBaseline = "middle";
    octx.fillText(tag, sp.sx + 15, sp.sy - 14.5);
    octx.strokeStyle = "rgba(255,255,255,0.5)";
    octx.beginPath();
    octx.moveTo(sp.sx + 3, sp.sy - 3);
    octx.lineTo(sp.sx + 10, sp.sy - 9);
    octx.stroke();
  }

  // Edge markers for arrivals/departures that are off-screen but close.
  for (const p of planes) {
    if (three || Math.hypot(p.x, p.y) > 45000 || p.altFt > 20000) continue;
    const m = edgeMarker(cam, p);
    if (!m) continue;
    octx.save();
    octx.translate(m.sx, m.sy);
    octx.rotate(m.angle);
    octx.fillStyle = airlineFor(p.callsign).tail;
    octx.beginPath();
    octx.moveTo(8, 0);
    octx.lineTo(-5, -5);
    octx.lineTo(-5, 5);
    octx.closePath();
    octx.fill();
    octx.restore();
  }

  // Tooltip.
  const tp = hover || (state.selected && planes.find((p) => p.hex === state.selected));
  if (tp) {
    const sp = screenPlanes.find((q) => q.p.hex === tp.hex);
    if (sp) showTooltip(tp, sp);
    else tooltip.hidden = true;
  } else tooltip.hidden = true;
}

function fmt(n, d = 0) {
  return Number(n).toLocaleString("en-IN", { maximumFractionDigits: d });
}

function showTooltip(p, sp) {
  const liv = airlineFor(p.callsign);
  const fl = flightLabel(p.callsign);
  const alt = p.onGround ? "on the ground" : `${fmt(Math.round(p.altFt / 100) * 100)} ft`;
  const vs = p.vrate ? ` ${p.vrate > 0 ? "↑" : "↓"}${fmt(Math.abs(p.vrate))} fpm` : "";
  const title = p.callsign ? (fl.flight ? `${esc(fl.flight)} <small>${esc(fl.callsign)}</small>` : `${esc(fl.callsign)}${fl.iata ? ` <small>${esc(fl.iata)} · callsign</small>` : ""}`) : esc(p.hex.toUpperCase());
  const route = fl.route ? `<div class="t-row" title="Crowd-sourced route for this callsign; may be out of date">≈ <b>${esc(fl.route.text)}</b> · ${esc(fl.route.cities.filter(Boolean).join(" → "))}</div>` : "";
  tooltip.innerHTML = `
    <div class="t-cs" style="color:${liv.tail === "#ffffff" ? "#fff" : "inherit"}">${title}</div>
    <div class="t-row">${esc(liv.name || fl.airline || "Unknown operator")}${p.type ? " · <b>" + esc(p.type) + "</b>" : ""}${p.reg ? " · " + esc(p.reg) : ""}</div>${route}
    <div class="t-row">${esc(phaseOf(p))} · <b>${alt}</b>${vs}</div>
    <div class="t-row"><b>${fmt(p.gs)} kt</b> · track ${fmt(p.track)}° · ${fmt(Math.hypot(p.x, p.y) / 1000, 1)} km from BLR</div>`;
  tooltip.hidden = false;
  const x = Math.min(cam.width - tooltip.offsetWidth - 8, sp.sx + 18);
  const y = Math.max(8, sp.sy - tooltip.offsetHeight - 26);
  tooltip.style.left = x + "px";
  tooltip.style.top = y + "px";
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function updateUI(planes, now) {
  const p = istParts(now);
  $("clock").textContent = `${String(p.hours).padStart(2, "0")}:${String(p.minutes).padStart(2, "0")} IST`;
  const badge = $("mode");
  badge.className = "badge " + (state.mode === "live" ? "live" : state.mode === "sim" ? "sim" : "");
  badge.textContent = state.mode === "live" ? "live" : state.mode === "sim" ? "simulated" : "connecting…";
  badge.title = state.mode === "sim" ? `Live feed unavailable${state.error ? ": " + state.error : ""}. Showing a simulation. Press S to toggle.` : "Live ADS-B via adsb.lol";

  const phases = planes.map((q) => phaseOf(q));
  const count = (f) => phases.filter(f).length;
  $("stats").innerHTML = `<b>${planes.length}</b> aircraft · <b>${count((x) => x === "Arriving")}</b> arriving · <b>${count((x) => x === "Departing" || x === "Takeoff roll")}</b> departing · <b>${count((x) => x === "Parked" || x === "Taxiing" || x.endsWith("roll"))}</b> on the ground`;

  const list = planes
    .filter((q) => matchesQuery(q, state.query))
    .map((q) => ({ q, d: Math.hypot(q.x, q.y) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, state.query ? 100 : 25);
  lastMatches = list.map(({ q }) => q.hex);
  const ol = $("flights");
  ol.innerHTML = list
    .map(({ q, d }) => {
      const liv = airlineFor(q.callsign);
      const fl = flightLabel(q.callsign);
      const name = q.callsign ? (fl.flight ? `${esc(fl.flight)} <small>${esc(fl.callsign)}</small>` : esc(fl.callsign)) : esc(q.hex.toUpperCase());
      const route = fl.route ? `≈ ${esc(fl.route.text)} · ` : "";
      return `<li data-hex="${esc(q.hex)}" class="${q.hex === state.selected ? "sel" : ""}">
        <span class="dot" style="background:${liv.tail}"></span>
        <span class="cs">${name} <span class="ph">${esc(q.type)}</span></span>
        <span class="ph">${esc(phaseOf(q))}</span>
        <span class="meta">${route}${esc(liv.name || fl.airline || "—")} · ${q.onGround ? "on ground" : fmt(Math.round(q.altFt / 100) * 100) + " ft"} · ${fmt(d / 1000, 1)} km</span>
      </li>`;
    })
    .join("") || emptyNote();
}

let lastMatches = [];

function emptyNote() {
  if (!state.query) return `<li class="note">No aircraft right now. Quieter than the 4 am departures rush.</li>`;
  const q = esc(state.query.trim());
  if (looksLikeFlightNumber(state.query)) {
    return `<li class="note">Nothing is broadcasting as <b>${q}</b> right now. Planes show up when their transponder switches on, usually around pushback. Some flights also fly under a lettered callsign (like IGO87MR) that can't be matched to a flight number from free data.</li>`;
  }
  return `<li class="note">No aircraft match <b>${q}</b>.</li>`;
}

$("search").addEventListener("input", (e) => {
  state.query = e.target.value;
  uiTick = 0; // refresh the list on the next frame
});
$("search").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && lastMatches.length) select(lastMatches[0]);
  if (e.key === "Escape") {
    e.target.value = state.query = "";
    uiTick = 0;
  }
});

$("flights").addEventListener("click", (e) => {
  const li = e.target.closest("li[data-hex]");
  if (li) select(li.dataset.hex);
});

// Expose a little for tests and the curious.
// Load the OpenStreetMap layout first: the scene and the simulation need it.
loadFlightInfo().catch((e) => console.warn("flight info unavailable:", e.message)); // labels fall back to callsigns
loadLayout()
  .then((L) => {
    sceneData = buildScene(L);
    LABELS = sceneLabels(L);
    traffic = new Traffic(L.traffic.map((t) => t.pts));
    window.tinyBLR = { cam, tracker, state, traffic, layout: L, get view3d() { return view3d; } };
    startFeed();
    setView(state.view);
    requestAnimationFrame(frame);
  })
  .catch((e) => {
    document.getElementById("mode").textContent = "map failed to load";
    console.error(e);
  });
