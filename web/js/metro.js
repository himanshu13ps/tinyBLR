// Namma Metro, simulated from published headways (BMRCL does not publish
// live train positions). Times are India Standard Time for every viewer.
import { istParts } from "./geo.js";

const parseHM = (s) => {
  const [h, m] = s.split(":").map(Number);
  return h * 3600 + m * 60;
};

/** Departure times (seconds of day) from one terminal for a line. */
export function departures(line, cfg) {
  const start = parseHM(cfg.service.start);
  const end = parseHM(cfg.service.end);
  const peak = (sec) => cfg.peakHours.some(([a, b]) => sec >= a * 3600 && sec < b * 3600);
  const out = [];
  for (let t = start; t <= end; t += peak(t) ? line.headway.peak : line.headway.offpeak) out.push(t);
  return out;
}

/** Trains on a line at `secondsOfDay`: [{dir, pos}] where pos is a
 *  fractional station index (0 = first station in the list). */
export function trainsAt(line, cfg, secondsOfDay, deps = departures(line, cfg)) {
  const n = line.stations.length;
  const runtime = (n - 1) * line.hopSeconds;
  const out = [];
  for (const d of deps) {
    const e = secondsOfDay - d;
    if (e < 0) break;
    if (e > runtime) continue;
    const f = e / line.hopSeconds;
    // Dwell: trains sit at a station for the first 20% of each hop.
    const i = Math.floor(f);
    const frac = f - i;
    const eased = frac < 0.2 ? 0 : (frac - 0.2) / 0.8;
    const pos = Math.min(n - 1, i + eased);
    out.push({ dir: 1, pos });
    out.push({ dir: -1, pos: n - 1 - pos });
  }
  return out;
}

export class Metro {
  constructor(cfg) {
    this.cfg = cfg;
    this.deps = cfg.lines.map((l) => departures(l, cfg));
    this.hover = null;
  }

  stateAt(ms) {
    const sod = istParts(ms).secondsOfDay;
    return this.cfg.lines.map((line, i) => ({ line, trains: trainsAt(line, this.cfg, sod, this.deps[i]) }));
  }

  draw(canvas, ms, mouse) {
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth;
    const H = canvas.clientHeight;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const state = this.stateAt(ms);
    const narrow = W < 560;
    const left = narrow ? 62 : 150;
    const right = W - (narrow ? 10 : 24);
    const rowH = (H - 12) / state.length;
    let hover = null;
    let running = 0;
    ctx.font = "11px ui-monospace, Menlo, monospace";
    state.forEach(({ line, trains }, row) => {
      const y = 12 + rowH * row + rowH / 2;
      const n = line.stations.length;
      const xAt = (pos) => left + ((right - left) * pos) / (n - 1);
      ctx.fillStyle = "#cfd6df";
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(narrow ? line.name.split(" ")[0] : line.name, left - (narrow ? 8 : 14), y);
      ctx.strokeStyle = line.color;
      ctx.lineWidth = 4;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();
      line.stations.forEach((name, i) => {
        const x = xAt(i);
        const interchange = this.cfg.lines.some((l) => l !== line && l.stations.includes(name));
        ctx.fillStyle = interchange ? "#ffffff" : "#1a1f27";
        ctx.strokeStyle = interchange ? "#ffffff" : line.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, interchange ? 4.5 : narrow ? 1.8 : 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (mouse && Math.abs(mouse.x - x) < 5 && Math.abs(mouse.y - y) < 9) hover = { x, y, text: name + (interchange ? " (interchange)" : "") };
      });
      if (!narrow) {
        ctx.fillStyle = "#8b95a3";
        ctx.textAlign = "left";
        ctx.fillText(line.stations[0], left, y - 13);
        ctx.textAlign = "right";
        ctx.fillText(line.stations[n - 1], right, y - 13);
      }
      for (const t of trains) {
        running += 0.5;
        const x = xAt(t.pos);
        const ty = y + (t.dir > 0 ? -7 : 7);
        ctx.fillStyle = line.color;
        const tw = narrow ? 8 : 14;
        ctx.fillRect(x - tw / 2, ty - 2.5, tw, 5);
        ctx.fillStyle = "#e8eef5";
        ctx.fillRect(t.dir > 0 ? x + tw / 2 - 3 : x - tw / 2, ty - 1.5, 3, 3);
      }
    });
    if (hover) {
      ctx.font = "12px ui-monospace, Menlo, monospace";
      const w = ctx.measureText(hover.text).width + 12;
      const x = Math.min(W - w - 4, Math.max(4, hover.x - w / 2));
      ctx.fillStyle = "rgba(10,12,16,0.92)";
      ctx.fillRect(x, hover.y - 30, w, 20);
      ctx.fillStyle = "#fff";
      ctx.textAlign = "left";
      ctx.fillText(hover.text, x + 6, hover.y - 20);
    }
    return Math.round(running);
  }
}
