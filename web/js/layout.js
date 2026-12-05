// The airport as mapped in OpenStreetMap (web/data/kia.json, made by
// scripts/osm_to_kia.py), plus what the simulation derives from it: gates at
// the real jet bridges and taxi routes along the real taxiway network.
import { RUNWAYS, runwayY } from "./geo.js";

export let layout = null;

/** Install a parsed kia.json. Returns the enriched layout. */
export function setLayout(doc) {
  const L = { ...doc };
  L.terminals = (doc.terminals || []).map((t) => ({ ...t, c: centroid(t.ring) }));
  L.buildings = (doc.buildings || []).map((b) => ({ ...b, c: centroid(b.ring) }));
  L.graph = buildGraph(doc.graph || { nodes: [], edges: [] });
  L.gates = deriveGates(L);
  L.routes = new Map();
  layout = L;
  return L;
}

/** Fetch and install the layout (browser). */
export async function loadLayout(url = "data/kia.json") {
  const res = await fetch(url);
  if (!res.ok) throw new Error("layout HTTP " + res.status);
  return setLayout(await res.json());
}

// ------------------------------------------------------------------ geometry
export function centroid(ring) {
  let x = 0;
  let y = 0;
  for (const p of ring) {
    x += p[0];
    y += p[1];
  }
  return { x: x / ring.length, y: y / ring.length };
}

export function signedArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

export function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function nearestEdgeNormal(ring, x, y) {
  // Outward unit normal of the polygon edge closest to (x, y).
  const sgn = signedArea(ring) > 0 ? 1 : -1;
  let best = null;
  let bd = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L2));
    const d = Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy));
    if (d < bd) {
      bd = d;
      const L = Math.sqrt(L2);
      best = { nx: (sgn * dy) / L, ny: (-sgn * dx) / L, d };
    }
  }
  return best;
}

// ------------------------------------------------------------------ gates
/** One gate per jet-bridge cluster: the parked aircraft's centre, and the
 *  direction it noses in from (outward from the terminal facade). */
function deriveGates(L) {
  const ends = [];
  for (const jb of L.jetBridges || []) {
    if (jb.length < 2) continue;
    const s = jb[0];
    const e = jb[jb.length - 1];
    ends.push({ x: e[0], y: e[1], dx: e[0] - s[0], dy: e[1] - s[1] });
  }
  // Two or three bridges serve one wide-body stand: merge close ends.
  const clusters = [];
  for (const e of ends) {
    const c = clusters.find((q) => Math.hypot(q.x - e.x, q.y - e.y) < 28);
    if (c) {
      c.n++;
      c.x += (e.x - c.x) / c.n;
      c.y += (e.y - c.y) / c.n;
    } else clusters.push({ ...e, n: 1 });
  }
  const pax = L.terminals.filter((t) => t.passenger);
  const gates = clusters.map((c, i) => {
    let nx;
    let ny;
    let best = null;
    for (const t of pax) {
      const n = nearestEdgeNormal(t.ring, c.x, c.y);
      if (n && (!best || n.d < best.d)) best = n;
    }
    if (best && best.d < 90) {
      nx = best.nx;
      ny = best.ny;
    } else {
      const l = Math.hypot(c.dx, c.dy) || 1;
      nx = c.dx / l;
      ny = c.dy / l;
    }
    const depth = c.n > 1 ? 34 : 24; // wide-bodies park further out
    return { id: i, x: c.x + nx * depth, y: c.y + ny * depth, nx, ny, wide: c.n > 1 };
  });
  // Stable west-to-east order so the simulation spreads planes across terminals.
  return gates.sort((a, b) => a.x - b.x || a.y - b.y).map((g, i) => ({ ...g, id: i }));
}

// ------------------------------------------------------------------ taxi graph
function buildGraph(g) {
  const nodes = g.nodes.map(([x, y], i) => ({ i, x, y, adj: [] }));
  for (const [u, v, rwy] of g.edges) {
    const len = Math.hypot(nodes[u].x - nodes[v].x, nodes[u].y - nodes[v].y);
    nodes[u].adj.push({ v, len, rwy: !!rwy });
    nodes[v].adj.push({ v: u, len, rwy: !!rwy });
  }
  // Runway junctions: runway nodes that also join a taxiway.
  const junctions = RUNWAYS.map((r) =>
    nodes
      .filter((n) => n.adj.some((e) => e.rwy) && n.adj.some((e) => !e.rwy) && Math.abs(n.y - runwayY(r, n.x)) < 40)
      .map((n) => ({ n, along: Math.hypot(n.x - r.x0, n.y - r.y0) })),
  );
  return { nodes, junctions };
}

function nearestNode(graph, x, y, ok = () => true) {
  let best = null;
  let bd = Infinity;
  for (const n of graph.nodes) {
    if (!n.adj.some((e) => !e.rwy) || !ok(n)) continue;
    const d = (n.x - x) ** 2 + (n.y - y) ** 2;
    if (d < bd) {
      bd = d;
      best = n;
    }
  }
  return best;
}

/** Shortest path over taxiways only (runway edges excluded). */
function dijkstra(graph, from, targets) {
  const dist = new Map([[from.i, 0]]);
  const prev = new Map();
  const done = new Set();
  const want = new Set(targets.map((t) => t.i));
  // Small graph (~1–2k nodes): a linear-scan frontier is plenty fast.
  const open = new Set([from.i]);
  while (open.size) {
    let u = -1;
    let ud = Infinity;
    for (const i of open) if (dist.get(i) < ud) (ud = dist.get(i)), (u = i);
    open.delete(u);
    if (want.has(u)) {
      const path = [];
      for (let k = u; k !== undefined; k = prev.get(k)) path.push(graph.nodes[k]);
      return path.reverse();
    }
    done.add(u);
    for (const e of graph.nodes[u].adj) {
      if (e.rwy || done.has(e.v)) continue;
      const nd = ud + e.len;
      if (nd < (dist.get(e.v) ?? Infinity)) {
        dist.set(e.v, nd);
        prev.set(e.v, u);
        open.add(e.v);
      }
    }
  }
  return null;
}

/** Taxi route (list of {x, y}) between a runway junction and a gate.
 *  kind "arr": runway exit -> gate. kind "dep": gate -> runway entry.
 *  dir +1 = moving east (09), -1 = moving west (27). */
export function taxiRoute(L, rwyIndex, dir, gate, kind) {
  const key = `${rwyIndex}|${dir}|${gate.id}|${kind}`;
  if (L.routes.has(key)) return L.routes.get(key);
  const r = RUNWAYS[rwyIndex];
  const g = L.graph;
  const startEnd = dir > 0 ? 0 : r.length; // along-distance of the threshold
  const fromThr = (j) => Math.abs(j.along - startEnd);
  let route = null;
  const stand = nearestNode(g, gate.x + gate.nx * 70, gate.y + gate.ny * 70);
  if (stand) {
    if (kind === "arr") {
      // Exit 1.6–2.9 km after the threshold; nearest to 2.2 km that has a route.
      const exits = g.junctions[rwyIndex].filter((j) => fromThr(j) > 1600 && fromThr(j) < 2900).sort((a, b) => Math.abs(fromThr(a) - 2200) - Math.abs(fromThr(b) - 2200));
      for (const j of exits.slice(0, 4)) {
        const p = dijkstra(g, j.n, [stand]);
        if (p) {
          route = { exit: j.n, nodes: p };
          break;
        }
      }
    } else {
      const entries = g.junctions[rwyIndex].filter((j) => fromThr(j) < 700);
      const p = entries.length && dijkstra(g, stand, entries.map((j) => j.n));
      if (p) route = { entry: p[p.length - 1], nodes: p };
    }
  }
  L.routes.set(key, route);
  return route;
}
