export const DEG = Math.PI / 180;
export const TAU = Math.PI * 2;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function invLerp(a: number, b: number, v: number): number {
  return a === b ? 0 : (v - a) / (b - a);
}

/** Maps v from [a,b] onto [0,1] with clamping. */
export function remap01(a: number, b: number, v: number): number {
  return clamp01(invLerp(a, b, v));
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Minimum-jerk normalized profile: zero velocity and acceleration at both ends. */
export function minJerk(t: number): number {
  const u = clamp01(t);
  return u * u * u * (10 + u * (-15 + 6 * u));
}

/** Derivative of minJerk with respect to t. */
export function minJerkVelocity(t: number): number {
  const u = clamp01(t);
  return 30 * u * u * (1 - u) * (1 - u);
}

/** Wrap into [0, 1). */
export function wrap01(v: number): number {
  return v - Math.floor(v);
}

/** Wrap an angle to (-pi, pi]. */
export function wrapAngle(a: number): number {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}

/** Signed shortest angular difference b - a. */
export function angleDelta(a: number, b: number): number {
  return wrapAngle(b - a);
}

/**
 * Frame-rate independent exponential approach. `halfLife` in seconds.
 */
export function damp(current: number, target: number, halfLife: number, dt: number): number {
  if (halfLife <= 0) return target;
  return target + (current - target) * Math.pow(2, -dt / halfLife);
}

/** Move `current` toward `target` by at most `maxDelta`. */
export function approach(current: number, target: number, maxDelta: number): number {
  if (current < target) return Math.min(current + maxDelta, target);
  return Math.max(current - maxDelta, target);
}

export function sign(v: number): number {
  return v < 0 ? -1 : 1;
}

/** A skewed bump on [0,1] peaking at `peak`, zero at both ends. */
export function skewedBump(u: number, peak: number): number {
  const x = clamp01(u);
  const p = clamp(peak, 0.05, 0.95);
  // Map so that x=peak -> 0.5, then sin bump.
  const g = Math.log(0.5) / Math.log(p);
  return Math.sin(Math.PI * Math.pow(x, g));
}

/** Smooth saturation into (-limit, limit). */
export function softClamp(v: number, limit: number): number {
  if (limit <= 0) return 0;
  return limit * Math.tanh(v / limit);
}
