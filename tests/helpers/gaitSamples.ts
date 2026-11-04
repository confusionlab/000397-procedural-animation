import { AnimationMixer, Vector3 } from 'three';
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js';
import { readFileSync } from 'node:fs';
import { ProceduralCharacter } from '../../src/engine/Character';
export type GaitSample = { phase: number; knee: number; elbow: number; shoulder: number; ankle: number; pelvis: number; forward: number };
const pitch = (a: Vector3, b: Vector3) => { b.sub(a); return Math.atan2(-b.z, -b.y) * 180 / Math.PI; };
const flexion = (a: Vector3, b: Vector3, c: Vector3) => (Math.PI - a.sub(b).angleTo(c.sub(b))) * 180 / Math.PI;
export function sampleProcedural(c = new ProceduralCharacter(), speed = 1.2) {
  c.setDesiredVelocity(speed); const rows: GaitSample[] = []; let flight = 0, swing = 0, ticks = 0;
  for (let i = 0; i < 1200; i++) {
    c.step(); if (i < 480) continue; ticks++;
    if (!c.gait.feet.left.contact) swing++;
    if (!c.gait.feet.left.contact && !c.gait.feet.right.contact) flight++;
    const world = (name: Parameters<typeof c.rig.bone>[0]) => c.rig.bone(name).getWorldPosition(new Vector3());
    rows.push({ phase: c.gait.phase % 1, knee: flexion(world('leftUpperLeg'), world('leftLowerLeg'), world('leftFoot')),
      elbow: flexion(world('leftUpperArm'), world('leftLowerArm'), world('leftHand')), shoulder: pitch(world('leftUpperArm'), world('leftLowerArm')), ankle: world('leftFoot').y,
      pelvis: world('hips').y, forward: world('leftFoot').z - c.gait.position.z });
  }
  return { rows, frequency: c.gait.gait.frequency, duty: c.gait.gait.duty, flightFraction: flight / ticks, swingFraction: swing / ticks };
}
export function sampleCapture(kind: 'walk' | 'run', legLength = 0.86) {
  const cycle = kind === 'walk' ? { file: '01', start: 1.2, duration: 1.12 } : { file: '17', start: .283333, duration: .75 };
  const { skeleton, clip } = new BVHLoader().parse(readFileSync(`public/reference/cmu-35-${cycle.file}.bvh`, 'utf8'));
  const root = skeleton.bones[0], mixer = new AnimationMixer(root); mixer.clipAction(clip).play();
  const bone = (name: string) => skeleton.bones.find(b => b.name === name)!;
  const scale = legLength / (bone('LeftLeg').position.length() + bone('LeftFoot').position.length());
  const world = (name: string) => bone(name).getWorldPosition(new Vector3()).multiplyScalar(scale);
  const rows: GaitSample[] = [];
  for (let i = 0; i < 120; i++) {
    mixer.setTime(cycle.start + i / 120 * cycle.duration); root.updateMatrixWorld(true);
    rows.push({ phase: i / 120, knee: flexion(world('LeftUpLeg'), world('LeftLeg'), world('LeftFoot')),
      elbow: flexion(world('LeftArm'), world('LeftForeArm'), world('LeftHand')), shoulder: pitch(world('LeftArm'), world('LeftForeArm')), ankle: world('LeftFoot').y,
      pelvis: world('Hips').y, forward: world('LeftFoot').z - world('Hips').z });
  }
  return { rows, frequency: 1 / cycle.duration };
}
export function gaitMetrics(rows: GaitSample[], frequency: number) {
  const span = (key: keyof GaitSample) => Math.max(...rows.map(r => r[key])) - Math.min(...rows.map(r => r[key]));
  const curve = (key: keyof GaitSample) => Array.from({ length: 120 }, (_, i) => rows.reduce((a,b) => Math.abs(a.phase-i/120)<Math.abs(b.phase-i/120)?a:b)[key]);
  return { frequency, kneeMin: Math.min(...rows.map(r=>r.knee)), kneeMax: Math.max(...rows.map(r=>r.knee)),
    elbowMean: rows.reduce((sum,r)=>sum+r.elbow,0)/rows.length, ankleExcursion: span('ankle'), pelvisExcursion: span('pelvis'),
    shoulderCurve: curve('shoulder'), kneeCurve: curve('knee'), ankleCurve: curve('ankle'), pelvisCurve: curve('pelvis'), forwardCurve: curve('forward') };
}
export const rmse = (a: number[], b: number[]) => Math.sqrt(a.reduce((sum,v,i)=>sum+(v-b[i])**2,0)/a.length);
