import { Vec3 } from '../math/Vec3';

/** 2D convex hull on the XZ plane (Andrew's monotone chain). In-place output. */
export function convexHullXZ(points: readonly Vec3[], count: number, out: Vec3[]): number {
  const idx: number[] = _idx;
  idx.length = 0;
  for (let i = 0; i < count; i++) idx.push(i);
  idx.sort((a, b) => points[a].x - points[b].x || points[a].z - points[b].z);
  const hull: number[] = _hull;
  hull.length = 0;
  const cross = (o: number, a: number, b: number) =>
    (points[a].x - points[o].x) * (points[b].z - points[o].z) - (points[a].z - points[o].z) * (points[b].x - points[o].x);
  for (const i of idx) {
    while (hull.length >= 2 && cross(hull[hull.length - 2], hull[hull.length - 1], i) <= 0) hull.pop();
    hull.push(i);
  }
  const lower = hull.length + 1;
  for (let k = idx.length - 2; k >= 0; k--) {
    const i = idx[k];
    while (hull.length >= lower && cross(hull[hull.length - 2], hull[hull.length - 1], i) <= 0) hull.pop();
    hull.push(i);
  }
  hull.pop();
  while (out.length < hull.length) out.push(new Vec3());
  for (let k = 0; k < hull.length; k++) out[k].copy(points[hull[k]]);
  out.length = hull.length;
  return hull.length;
}

const _idx: number[] = [];
const _hull: number[] = [];

/**
 * Signed distance from point p to a convex polygon (XZ). Positive inside.
 * Degenerate polygons (segments / points) return negative distance to them.
 */
export function signedDistanceToPolygonXZ(p: Readonly<Vec3>, poly: readonly Vec3[]): number {
  const n = poly.length;
  if (n === 0) return -Infinity;
  if (n === 1) return -Math.hypot(p.x - poly[0].x, p.z - poly[0].z);
  let minEdge = Infinity;
  let inside = n >= 3;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const ex = b.x - a.x, ez = b.z - a.z;
    const px = p.x - a.x, pz = p.z - a.z;
    const len2 = ex * ex + ez * ez || 1e-12;
    const t = Math.max(0, Math.min(1, (px * ex + pz * ez) / len2));
    const dx = px - ex * t, dz = pz - ez * t;
    minEdge = Math.min(minEdge, Math.sqrt(dx * dx + dz * dz));
    // CCW polygon: inside if left of every edge.
    if (ex * pz - ez * px < 0) inside = false;
  }
  return inside ? minEdge : -minEdge;
}

/** Linear inverted pendulum natural frequency omega = sqrt(g / z). */
export function lipmOmega(gravity: number, comHeight: number): number {
  return Math.sqrt(gravity / Math.max(0.2, comHeight));
}

/** Instantaneous capture point: x + v / omega (XZ). */
export function capturePoint(com: Readonly<Vec3>, vel: Readonly<Vec3>, omega: number, out: Vec3): Vec3 {
  return out.set(com.x + vel.x / omega, 0, com.z + vel.z / omega);
}
