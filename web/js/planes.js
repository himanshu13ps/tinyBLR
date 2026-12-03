// Drawing aircraft: a top-down silhouette laid onto the iso ground plane,
// lifted by (compressed) altitude, with a shadow at its true ground position.
import { groundTransform, project, visualHeight, trackToWorldAngle } from "./geo.js";
import { airlineFor, sizeClass } from "./flights.js";

const EXAGGERATE = 2.9; // planes drawn ~2.9x life size so they read at map scale

function silhouette(ctx, L, wide) {
  const half = L / 2;
  const fw = wide ? L * 0.085 : L * 0.075; // fuselage width
  const span = wide ? L * 0.95 : L * 0.95;
  // Wings (swept).
  ctx.beginPath();
  ctx.moveTo(L * 0.08, 0);
  ctx.lineTo(-L * 0.18, span / 2);
  ctx.lineTo(-L * 0.28, span / 2);
  ctx.lineTo(-L * 0.12, 0);
  ctx.lineTo(-L * 0.28, -span / 2);
  ctx.lineTo(-L * 0.18, -span / 2);
  ctx.closePath();
  ctx.fill();
  // Tailplane.
  ctx.beginPath();
  ctx.moveTo(-half * 0.72, 0);
  ctx.lineTo(-half * 0.98, L * 0.18);
  ctx.lineTo(-half * 1.02, L * 0.18);
  ctx.lineTo(-half * 0.92, 0);
  ctx.lineTo(-half * 1.02, -L * 0.18);
  ctx.lineTo(-half * 0.98, -L * 0.18);
  ctx.closePath();
  ctx.fill();
  // Fuselage.
  ctx.beginPath();
  ctx.moveTo(half, 0);
  ctx.quadraticCurveTo(half * 0.92, fw / 2, half * 0.78, fw / 2);
  ctx.lineTo(-half * 0.95, fw * 0.3);
  ctx.lineTo(-half, 0);
  ctx.lineTo(-half * 0.95, -fw * 0.3);
  ctx.lineTo(half * 0.78, -fw / 2);
  ctx.quadraticCurveTo(half * 0.92, -fw / 2, half, 0);
  ctx.fill();
}

export function drawPlane(ctx, cam, p, opts = {}) {
  const liv = airlineFor(p.callsign);
  const sz = sizeClass(p.type);
  const L = 38 * sz.scale * EXAGGERATE;
  const angle = trackToWorldAngle(p.track);
  const vz = visualHeight(p.z);

  // Shadow on the ground (fainter the higher the plane).
  if (!p.onGround) {
    groundTransform(ctx, cam, 0);
    ctx.translate(p.x, p.y);
    ctx.rotate(angle);
    ctx.fillStyle = `rgba(20,30,20,${Math.max(0.06, 0.28 - vz / 6000)})`;
    silhouette(ctx, L, sz.wide);
  }

  groundTransform(ctx, cam, vz);
  ctx.translate(p.x, p.y);
  ctx.rotate(angle);
  ctx.fillStyle = liv.body;
  silhouette(ctx, L, sz.wide);
  // Tail colour, stripe and a dark nose/cockpit.
  ctx.fillStyle = liv.tail;
  ctx.fillRect(-L * 0.5, -L * 0.02, L * 0.16, L * 0.04);
  ctx.fillRect(-L * 0.5, -L * 0.18, L * 0.05, L * 0.36);
  ctx.fillStyle = liv.stripe;
  ctx.fillRect(-L * 0.3, -L * 0.012, L * 0.72, L * 0.024);
  ctx.fillStyle = "#2b3440";
  ctx.fillRect(L * 0.42, -L * 0.022, L * 0.04, L * 0.044);
  // Engines.
  ctx.fillStyle = "#8b929c";
  for (const side of sz.wide ? [-1, 1] : [-1, 1]) ctx.fillRect(-L * 0.02, side * L * 0.17 - L * 0.025, L * 0.1, L * 0.05);

  // Beacon and strobes.
  const blink = (opts.time / 1000 + p.hex.charCodeAt(0)) % 1.2 < 0.12;
  if (blink) {
    ctx.fillStyle = "#ff3b30";
    ctx.fillRect(-L * 0.05, -L * 0.03, L * 0.06, L * 0.06);
  }
  if (opts.night || blink) {
    ctx.fillStyle = "#ff4040";
    ctx.fillRect(-L * 0.25, -L * 0.49, L * 0.05, L * 0.05);
    ctx.fillStyle = "#40ff70";
    ctx.fillRect(-L * 0.25, L * 0.44, L * 0.05, L * 0.05);
  }

  if (opts.selected) {
    ctx.strokeStyle = "#ffcc00";
    ctx.lineWidth = L * 0.04;
    ctx.beginPath();
    ctx.arc(0, 0, L * 0.75, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.setTransform(cam.dpr, 0, 0, cam.dpr, 0, 0);
  return project(cam, p.x, p.y, vz);
}

/** Little arrow at the screen edge pointing to an off-screen aircraft. */
export function edgeMarker(cam, p, margin = 18) {
  const q = project(cam, p.x, p.y, visualHeight(p.z));
  const inside = q.sx > 0 && q.sy > 0 && q.sx < cam.width && q.sy < cam.height;
  if (inside) return null;
  const cx = cam.width / 2;
  const cy = cam.height / 2;
  const dx = q.sx - cx;
  const dy = q.sy - cy;
  const t = Math.min((cam.width / 2 - margin) / Math.abs(dx || 1e-6), (cam.height / 2 - margin) / Math.abs(dy || 1e-6));
  return { sx: cx + dx * t, sy: cy + dy * t, angle: Math.atan2(dy, dx) };
}
