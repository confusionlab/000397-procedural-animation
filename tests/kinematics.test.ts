import { describe, expect, it } from 'vitest';
import { Quat, Vec3, DEG } from '../src/engine/math';
import { createMannequinSkeleton } from '../src/engine/rig/Mannequin';
import { Pose, WorldPose } from '../src/engine/skeleton/Pose';
import { computeWorldPose } from '../src/engine/skeleton/FK';
import { LimbSolver } from '../src/engine/ik/LimbSolver';
import { solveTwoBone } from '../src/engine/ik/TwoBoneIK';
import { createTwoBoneResult } from '../src/engine/ik/TwoBoneIK';

const skel = createMannequinSkeleton();

function fk(pose: Pose) {
  const w = new WorldPose(skel);
  computeWorldPose(pose, w);
  return w;
}

describe('forward kinematics', () => {
  it('rest pose reproduces rest joint positions', () => {
    const w = fk(new Pose(skel));
    for (const b of skel.bones) expect(w.position[b.index].distanceTo(b.restPosition)).toBeLessThan(1e-12);
  });

  it('a 90° elbow flexion places the hand analytically', () => {
    const pose = new Pose(skel);
    const lower = skel.req('leftLowerArm');
    pose.local[lower].setAxisAngle(new Vec3(0, -1, 0), Math.PI / 2); // left elbow hinge
    const w = fk(pose);
    const elbow = skel.bones[lower].restPosition;
    const off = skel.bones[skel.req('leftHand')].restOffset;
    const expected = elbow.clone().add(off.clone().applyQuat(pose.local[lower]));
    // The forearm now points forward (+Z).
    expect(expected.z - elbow.z).toBeGreaterThan(off.length() * 0.95);
    expect(w.position[skel.req('leftHand')].distanceTo(expected)).toBeLessThan(1e-3);
  });

  it('root yaw and translation move the whole body', () => {
    const pose = new Pose(skel);
    pose.rootPosition.set(2, 0, -1);
    pose.rootYaw = Math.PI / 2;
    const w = fk(pose);
    const head = skel.req('head');
    const expected = skel.bones[head].restPosition.clone().rotateY(Math.PI / 2).add(new Vec3(2, 0, -1));
    expect(w.position[head].distanceTo(expected)).toBeLessThan(1e-9);
  });
});

describe('two-bone IK', () => {
  const limb = new LimbSolver('leftLeg', skel);
  const goal = () => ({ position: new Vec3(), rotation: new Quat(), rotationWeight: 0, pole: new Vec3(0, 0, 1), hasPole: true, pivot: new Vec3(), hasPivot: false, weight: 1 });

  it('reaches valid targets within tolerance', () => {
    const hip = skel.bones[limb.upper].restPosition;
    let worst = 0;
    for (const t of [new Vec3(0.1, 0.3, 0.3), new Vec3(0.2, 0.15, -0.25), new Vec3(0.05, 0.5, 0.45), new Vec3(0.09, 0.14, 0.05)]) {
      const pose = new Pose(skel);
      const w = fk(pose);
      const g = goal();
      g.position.copy(t);
      limb.apply(pose, w, g, 1, -1);
      const w2 = fk(pose);
      worst = Math.max(worst, w2.position[limb.end].distanceTo(t));
      expect(hip.distanceTo(t)).toBeLessThan(limb.comfortableReach);
    }
    expect(worst).toBeLessThan(1e-4);
  });

  it('knee bends toward the pole and stays within its hinge range', () => {
    const pose = new Pose(skel);
    const w = fk(pose);
    const g = goal();
    g.position.set(0.09, 0.35, 0.2);
    limb.apply(pose, w, g, 1, -1);
    const w2 = fk(pose);
    const knee = w2.position[limb.lower], hip = w2.position[limb.upper], ankle = w2.position[limb.end];
    const mid = new Vec3().lerpVectors(hip, ankle, 0.5);
    expect(knee.z - mid.z).toBeGreaterThan(0.05); // knee forward
    const flex = pose.local[limb.lower].angle();
    expect(flex).toBeGreaterThan(0);
    expect(flex).toBeLessThan(150.5 * DEG);
  });

  it('unreachable and singular targets stay finite and stable', () => {
    const res = createTwoBoneResult();
    const geo = limb.geometry;
    const root = new Vec3(0, 1, 0);
    let prev: Vec3 | null = null;
    // Sweep a target from inside to far outside the reach: monotone & smooth.
    for (let d = 0.5; d < 3; d += 0.01) {
      solveTwoBone(geo, { root, target: new Vec3(0, 1 - d, 0.001), pole: new Vec3(0, 0, 1) }, res);
      expect(res.endPosition.isFinite() && res.upperWorld.isFinite()).toBe(true);
      if (prev) expect(res.endPosition.distanceTo(prev)).toBeLessThan(0.011);
      prev = res.endPosition.clone();
    }
    // Target at the root and pole parallel to the reach direction.
    solveTwoBone(geo, { root, target: root, pole: new Vec3(0, -1, 0) }, res);
    expect(res.upperWorld.isFinite() && res.lowerWorld.isFinite()).toBe(true);
    solveTwoBone(geo, { root, target: new Vec3(0, 0.3, 0), pole: new Vec3(0, -1, 0) }, res);
    expect(res.midPosition.isFinite()).toBe(true);
  });

  it('partial IK weight interpolates smoothly between FK and IK', () => {
    let prevPos: Vec3 | null = null;
    for (let wt = 0; wt <= 1.0001; wt += 0.05) {
      const pose = new Pose(skel);
      const w = fk(pose);
      const g = goal();
      g.position.set(0.15, 0.4, 0.35);
      limb.apply(pose, w, g, wt, -1);
      const p = fk(pose).position[limb.end].clone();
      if (prevPos) expect(p.distanceTo(prevPos)).toBeLessThan(0.06);
      prevPos = p;
    }
  });
});
