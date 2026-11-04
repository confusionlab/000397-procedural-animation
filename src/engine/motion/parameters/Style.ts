/**
 * Expressive style → motion parameter mapping (data-driven).
 *
 * Style axes are continuous in [0, 1] with 0.5 as neutral. Each derived
 * motion parameter is `base + sum_k sensitivity_k * (style_k - 0.5) * 2`,
 * then amplitude-like parameters are scaled by exaggeration. Styles never
 * change global playback speed: they bias individual physical and stylistic
 * components (cadence, push-off, posture, arm swing, response, ...).
 */
export interface StyleParams {
  energy: number;
  urgency: number;
  confidence: number;
  relaxation: number;
  heaviness: number;
  exaggeration: number;
}

export type StyleAxis = keyof StyleParams;

export const STYLE_AXES: readonly StyleAxis[] = ['energy', 'urgency', 'confidence', 'relaxation', 'heaviness', 'exaggeration'];

export function defaultStyle(): StyleParams {
  return { energy: 0.5, urgency: 0.5, confidence: 0.5, relaxation: 0.5, heaviness: 0.5, exaggeration: 0.5 };
}

export interface MotionParams {
  cadenceScale: number;
  stanceWidthScale: number;
  armSwingGain: number;
  elbowBend: number;
  pushOffGain: number;
  bounceGain: number;
  compressionGain: number;
  clearanceGain: number;
  /** Whole-trunk forward lean bias (rad, + = forward). */
  leanBias: number;
  /** Spinal flexion / slouch (rad, + = flexed). */
  slouch: number;
  /** Head pitch bias (rad, + = down). */
  headPitch: number;
  /** Shoulder girdle retraction (rad, + = shoulders back). */
  shoulderRetraction: number;
  /** Multiplier on acceleration and turn limits. */
  responsiveness: number;
  /** Lateral weight-shift amplitude multiplier. */
  swayGain: number;
  /** Torso counter-rotation and pelvis rotation multiplier. */
  torsoMobility: number;
  /** Looseness of secondary springs (higher = looser, more follow-through). */
  secondaryGain: number;
  breathRate: number;
  idleSwayGain: number;
  handCurl: number;
  /** Multiplier on the walk→run transition speed. */
  runThresholdScale: number;
  /** Overall amplitude scale from exaggeration. */
  amplitude: number;
}

export type MotionParamKey = keyof MotionParams;

interface MappingRow {
  base: number;
  sens: Partial<Record<StyleAxis, number>>;
  /** Scale deviations from `base` by the exaggeration amplitude. */
  amplitude?: boolean;
  min?: number;
  max?: number;
}

/** The tunable mapping table. */
export const STYLE_MAPPING: Record<Exclude<MotionParamKey, 'amplitude'>, MappingRow> = {
  cadenceScale: { base: 1, sens: { energy: 0.14, urgency: 0.12, heaviness: -0.08, relaxation: -0.06 }, min: 0.6, max: 1.5 },
  stanceWidthScale: { base: 1, sens: { heaviness: 0.3, confidence: 0.12, relaxation: 0.06 }, min: 0.5, max: 1.8 },
  armSwingGain: { base: 1, sens: { energy: 0.45, confidence: 0.2, relaxation: 0.1, heaviness: -0.1 }, amplitude: true, min: 0, max: 2.5 },
  elbowBend: { base: 1, sens: { energy: 0.3, urgency: 0.35, relaxation: -0.2 }, min: 0.3, max: 2 },
  pushOffGain: { base: 1, sens: { energy: 0.4, urgency: 0.15, heaviness: -0.25, relaxation: -0.1 }, amplitude: true, min: 0.2, max: 1.8 },
  bounceGain: { base: 1, sens: { energy: 0.45, heaviness: -0.2, confidence: 0.1 }, amplitude: true, min: 0.1, max: 2.2 },
  compressionGain: { base: 1, sens: { heaviness: 0.6, relaxation: 0.15, energy: -0.1 }, amplitude: true, min: 0.3, max: 2.5 },
  clearanceGain: { base: 1, sens: { energy: 0.3, heaviness: -0.3, relaxation: -0.12 }, min: 0.4, max: 1.8 },
  leanBias: { base: 0.0, sens: { urgency: 0.07, confidence: -0.05, heaviness: 0.05, energy: -0.02 }, amplitude: true, min: -0.2, max: 0.35 },
  slouch: { base: 0.02, sens: { confidence: -0.09, energy: -0.06, relaxation: 0.06, heaviness: 0.05 }, amplitude: true, min: -0.12, max: 0.35 },
  headPitch: { base: 0, sens: { confidence: -0.12, energy: -0.05, heaviness: 0.06 }, amplitude: true, min: -0.3, max: 0.45 },
  shoulderRetraction: { base: 0, sens: { confidence: 0.14, relaxation: -0.05, heaviness: -0.06 }, amplitude: true, min: -0.25, max: 0.25 },
  responsiveness: { base: 1, sens: { urgency: 0.55, energy: 0.3, heaviness: -0.3, relaxation: -0.2 }, min: 0.3, max: 2.2 },
  swayGain: { base: 1, sens: { heaviness: 0.5, relaxation: 0.25, confidence: 0.1, energy: -0.15 }, amplitude: true, min: 0, max: 2.5 },
  torsoMobility: { base: 1, sens: { relaxation: 0.35, energy: 0.2, confidence: -0.1 }, amplitude: true, min: 0.1, max: 2.2 },
  secondaryGain: { base: 1, sens: { relaxation: 0.5, heaviness: 0.2, energy: -0.1 }, amplitude: true, min: 0.2, max: 2.5 },
  breathRate: { base: 1, sens: { energy: 0.15, urgency: 0.25, relaxation: -0.15 }, min: 0.5, max: 1.8 },
  idleSwayGain: { base: 1, sens: { relaxation: 0.4, energy: 0.2, confidence: -0.15 }, amplitude: true, min: 0, max: 2.5 },
  handCurl: { base: 0.35, sens: { energy: 0.1, urgency: 0.2, relaxation: -0.15, confidence: 0.05 }, min: 0, max: 1 },
  runThresholdScale: { base: 1, sens: { urgency: -0.12, energy: -0.06, heaviness: 0.05 }, min: 0.7, max: 1.3 },
};

export function createMotionParams(): MotionParams {
  const p = {} as MotionParams;
  for (const k of Object.keys(STYLE_MAPPING) as (keyof typeof STYLE_MAPPING)[]) p[k] = STYLE_MAPPING[k].base;
  p.amplitude = 1;
  return p;
}

export function mapStyle(style: StyleParams, out: MotionParams, table = STYLE_MAPPING): MotionParams {
  const amp = 0.55 + 0.9 * style.exaggeration; // 0.5 -> 1.0
  out.amplitude = amp;
  for (const k of Object.keys(table) as (keyof typeof STYLE_MAPPING)[]) {
    const row = table[k];
    let v = row.base;
    for (const axis of Object.keys(row.sens) as StyleAxis[]) v += (row.sens[axis] ?? 0) * (style[axis] - 0.5) * 2;
    if (row.amplitude) v = row.base + (v - row.base) * (0.5 + style.exaggeration) ;
    if (row.amplitude && (k === 'armSwingGain' || k === 'bounceGain' || k === 'swayGain' || k === 'torsoMobility')) v *= amp;
    if (row.min !== undefined) v = Math.max(row.min, v);
    if (row.max !== undefined) v = Math.min(row.max, v);
    out[k] = v;
  }
  return out;
}
