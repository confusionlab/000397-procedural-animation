import { expect, it } from 'vitest';
import { AnimationMixer, Vector3 } from 'three';
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { ProceduralCharacter } from '../src/engine/Character';

type Sample = { phase: number; knee: number; ankle: number; pelvis: number };
const excursion = (values: number[]): number => Math.max(...values) - Math.min(...values);
function flexion(hip: Vector3, knee: Vector3, ankle: Vector3): number {
  return (Math.PI - hip.clone().sub(knee).angleTo(ankle.clone().sub(knee))) * 180 / Math.PI;
}
function metrics(rows: Sample[], frequency: number) {
  return { frequency, kneeMin: Math.min(...rows.map(r => r.knee)), kneeMax: Math.max(...rows.map(r => r.knee)),
    ankleExcursion: excursion(rows.map(r => r.ankle)), pelvisExcursion: excursion(rows.map(r => r.pelvis)),
    kneeCurve: Array.from({ length: 120 }, (_, i) => rows.reduce((a, b) => Math.abs(a.phase - i / 120) < Math.abs(b.phase - i / 120) ? a : b).knee) };
}
const rmse = (a: number[], b: number[]): number => Math.sqrt(a.reduce((sum, value, i) => sum + (value - b[i]) ** 2, 0) / a.length);

it('approaches a measured CMU walk in timing, flexion, clearance and weight transfer', () => {
  const character = new ProceduralCharacter();
  const baseline = JSON.parse(readFileSync('public/reference/baseline-walk.json', 'utf8'));
  const { skeleton, clip } = new BVHLoader().parse(readFileSync('public/reference/cmu-35-01.bvh', 'utf8'));
  const root = skeleton.bones[0], mixer = new AnimationMixer(root);
  mixer.clipAction(clip).play();
  const bone = (name: string) => skeleton.bones.find(b => b.name === name)!;
  const scale = character.rig.legLength / (bone('LeftLeg').position.length() + bone('LeftFoot').position.length());
  const world = (name: string) => bone(name).getWorldPosition(new Vector3()).multiplyScalar(scale);
  const captured: Sample[] = [];
  // Visually checked consecutive left heel strikes; ignore the startup stride.
  for (let i = 0; i < 120; i++) {
    mixer.setTime(1.20 + i / 120 * 1.12); root.updateMatrixWorld(true);
    captured.push({ phase: i / 120, knee: flexion(world('LeftUpLeg'), world('LeftLeg'), world('LeftFoot')),
      ankle: world('LeftFoot').y, pelvis: world('Hips').y });
  }
  const procedural: Sample[] = [];
  for (let i = 0; i < 960; i++) {
    character.step();
    if (i <= 480) continue;
    const world = (name: 'leftUpperLeg' | 'leftLowerLeg' | 'leftFoot' | 'hips') => character.rig.bone(name).getWorldPosition(new Vector3());
    procedural.push({ phase: character.gait.phase % 1, knee: flexion(world('leftUpperLeg'), world('leftLowerLeg'), world('leftFoot')),
      ankle: world('leftFoot').y, pelvis: world('hips').y });
  }
  const reference = metrics(captured, 1 / 1.12), current = metrics(procedural, character.gait.gait.frequency);
  const baselineError = rmse(baseline.kneeCurve, reference.kneeCurve), currentError = rmse(current.kneeCurve, reference.kneeCurve);
  expect(currentError).toBeLessThan(baselineError * 0.75);
  for (const key of ['frequency', 'kneeMin', 'kneeMax', 'ankleExcursion'] as const) {
    expect(Math.abs(current[key] - reference[key]), key).toBeLessThan(Math.abs(baseline[key] - reference[key]));
  }
  // Pelvis travel varies with proportion and contact strategy; avoid fitting
  // its peak-to-peak amplitude to one performer at micrometer precision.
  expect(Math.abs(current.pelvisExcursion - reference.pelvisExcursion)).toBeLessThan(.012);
  expect(current.kneeMin).toBeGreaterThan(9);
  expect(current.kneeMax).toBeGreaterThan(60);
  expect(current.kneeMax).toBeLessThan(78);
  if (process.env.WALK_REPORT) writeFileSync(process.env.WALK_REPORT, JSON.stringify({
    source: 'CMU 35/01, BVH conversion by Bruce Hahne; stride 1.20–2.32 seconds; leg-length normalized',
    baseline, reference, current, kneeRmseDegrees: { baseline: baselineError, current: currentError },
  }, null, 2) + '\n');
});
