import { DEG, clamp, clamp01, lerp, smoothstep } from '../math/scalar';

/**
 * Continuous gait parameter model.
 *
 * Walking and running share one parameter space; `runBlend` (0 = walk, 1 =
 * run) moves continuously and changes the contact pattern through the duty
 * factor: duty > 0.5 gives double support (walk), duty < 0.5 gives a flight
 * phase (run). Speed relationships are normalized by leg length through the
 * Froude number Fr = v^2 / (g L) so they scale to any character size.
 *
 * Empirical anchors (adult, L ~ 0.9 m):
 *  - walk 1.4 m/s: ~1.85 steps/s, step ~0.76 m, duty ~0.6
 *  - walk/run transition near Fr ~ 0.5 (~2.0 m/s)
 *  - run 3.5 m/s: ~2.8 steps/s, step ~1.25 m, duty ~0.35
 */
export interface GaitInputs {
  speed: number;
  runBlend: number;
  legLength: number;
  gravity: number;
  cadenceScale: number;
  strideScale: number;
  pushOffGain: number;
  clearanceGain: number;
  stanceWidthScale: number;
  hipWidth: number;
}

export interface GaitParams {
  /** Steps per second (both feet counted). */
  cadence: number;
  /** Full gait cycles per second (= cadence / 2). */
  cycleRate: number;
  stepLength: number;
  duty: number;
  swingFrac: number;
  /** Ankle lift at mid swing above the rolled foot (m). */
  clearance: number;
  /** Where in swing the lift peaks (0..1). */
  clearancePeak: number;
  /** Horizontal swing profile exponent (>1 delays forward travel: running recovery). */
  swingDelay: number;
  /** Lateral distance between foot centrelines (m). */
  stepWidth: number;
  heelStrikePitch: number;
  toeOffPitch: number;
  /** Fraction of stance at which the heel rises. */
  heelOffAt: number;
  /** Fraction of stance used to roll from strike to flat. */
  footFlatAt: number;
  /** Flight time per step (s), 0 for walking. */
  flightTime: number;
  stanceTime: number;
  swingTime: number;
  froude: number;
}

export function createGaitParams(): GaitParams {
  return {
    cadence: 0,
    cycleRate: 0,
    stepLength: 0,
    duty: 0.6,
    swingFrac: 0.4,
    clearance: 0.08,
    clearancePeak: 0.4,
    swingDelay: 1,
    stepWidth: 0.12,
    heelStrikePitch: 0,
    toeOffPitch: 0,
    heelOffAt: 0.6,
    footFlatAt: 0.12,
    flightTime: 0,
    stanceTime: 0.6,
    swingTime: 0.4,
    froude: 0,
  };
}

/** Froude-scaled reference speed: v = sqrt(Fr g L). */
export function froudeSpeed(froude: number, legLength: number, gravity: number): number {
  return Math.sqrt(froude * gravity * legLength);
}

export function computeGait(inp: GaitInputs, out: GaitParams): GaitParams {
  const L = inp.legLength;
  const g = inp.gravity;
  const v = Math.max(0, inp.speed);
  const r = clamp01(inp.runBlend);
  // Dimensionless speed (Froude-normalized): vh = v / sqrt(gL)
  const vRef = Math.sqrt(g * L);
  const vh = v / vRef;
  out.froude = vh * vh;

  // Cadence (steps/s). Scaled by sqrt(g/L) so a smaller character steps faster.
  const fScale = Math.sqrt(g / L) / Math.sqrt(9.81 / 0.9);
  const walkCadence = 1.05 + 0.62 * Math.min(v, 2.6) * (0.9 / L) ** 0.5;
  const runCadence = 2.45 + 0.11 * v * (0.9 / L) ** 0.5;
  let cadence = lerp(walkCadence, runCadence, r) * fScale;
  cadence *= inp.cadenceScale / Math.max(0.3, inp.strideScale);
  cadence = clamp(cadence, 0.9, 4.2);
  out.cadence = cadence;
  out.cycleRate = cadence / 2;
  out.stepLength = v / cadence;

  // Duty factor: slow walking has long double support, running has flight.
  const walkDuty = clamp(0.7 - 0.065 * vh * 3.3, 0.54, 0.72);
  const runDuty = clamp(0.42 - 0.035 * vh * 3.3 * 0.5, 0.28, 0.42);
  out.duty = lerp(walkDuty, runDuty, r);
  out.swingFrac = 1 - out.duty;
  const cycleT = 1 / out.cycleRate;
  out.stanceTime = out.duty * cycleT;
  out.swingTime = out.swingFrac * cycleT;
  out.flightTime = Math.max(0, 0.5 - out.duty) * cycleT;

  const speedFactor = smoothstep(0.0, 1.8, v);
  // Ankle lift: modest in walking, large heel recovery when running.
  const walkClear = (0.035 + 0.055 * speedFactor) * (L / 0.9);
  const runClear = (0.2 + 0.045 * Math.min(v, 6)) * (L / 0.9);
  out.clearance = lerp(walkClear, runClear, r) * inp.clearanceGain;
  out.clearancePeak = lerp(0.38, 0.4, r);
  out.swingDelay = lerp(1.0, 1.3, r);

  const idleWidth = inp.hipWidth;
  const walkWidth = inp.hipWidth * 0.68;
  const runWidth = inp.hipWidth * 0.35;
  const moving = smoothstep(0.05, 0.6, v);
  out.stepWidth = lerp(idleWidth, lerp(walkWidth, runWidth, r), moving) * inp.stanceWidthScale;

  // Foot roll. Walk: pronounced heel strike; run: near-flat midfoot strike.
  out.heelStrikePitch = lerp(lerp(3, 17, speedFactor), 6, r) * DEG;
  out.toeOffPitch = lerp(lerp(8, 42, speedFactor), 58, r) * DEG * inp.pushOffGain;
  out.heelOffAt = lerp(lerp(0.78, 0.56, speedFactor), 0.42, r);
  out.footFlatAt = lerp(0.14, 0.08, r);
  return out;
}
