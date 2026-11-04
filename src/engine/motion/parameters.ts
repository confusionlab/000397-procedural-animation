import { clamp, mix, smoothstep } from '../math/scalar';

export interface Style { energy: number; relaxation: number; confidence: number; exaggeration: number; }
export interface MotionParameters {
  responsiveness: number; stride: number; cadence: number; armSwing: number; pelvisSway: number;
  torsoRotation: number; headStability: number; balance: number; mass: number; gravity: number;
  stiffness: number; damping: number; gazeHead: number; gazeTorso: number;
}
export const DEFAULT_STYLE: Style = { energy: 0.65, relaxation: 0.35, confidence: 0.7, exaggeration: 0.45 };
export const DEFAULT_PARAMETERS: MotionParameters = {
  responsiveness: 3.5, stride: 1, cadence: 1, armSwing: 1, pelvisSway: 1,
  torsoRotation: 1, headStability: 0.85, balance: 0.7, mass: 72, gravity: 9.81,
  stiffness: 180, damping: 28, gazeHead: 0.8, gazeTorso: 0.15,
};
export interface GaitParameters { frequency: number; duty: number; clearance: number; stepLength: number; run: number; activity: number; }

export function mapGait(speed: number, legLength: number, style: Style, parameters: MotionParameters): GaitParameters {
  const run = smoothstep((speed / Math.sqrt(parameters.gravity * legLength) - 0.55) / 0.45);
  const stepLength = clamp((0.32 + speed * 0.34) * legLength * parameters.stride * mix(0.85, 1.12, style.energy), 0.1, legLength * 0.9);
  const duty = mix(0.60, 0.36, run);
  const frequency = Math.max(clamp(speed / (stepLength * 2), 0.45, 2.7) * parameters.cadence, speed * duty / (legLength * 0.82));
  return {
    frequency, duty, stepLength, run,
    clearance: legLength * (0.105 + run * 0.08 + style.energy * 0.025) * mix(0.8, 1.3, style.exaggeration),
    activity: smoothstep(speed / 0.25),
  };
}
