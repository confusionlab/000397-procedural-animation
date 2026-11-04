import { describe, expect, it } from 'vitest';
import { Quat, Vec3, Spring, swingTwist, minJerk, wrapAngle } from '../src/engine/math';

describe('math', () => {
  it('quaternion multiply / invert / apply are consistent', () => {
    const a = new Quat().setAxisAngle(new Vec3(0, 1, 0), 0.7);
    const b = new Quat().setAxisAngle(new Vec3(1, 0, 0), -0.4);
    const p = new Vec3(0.3, -0.2, 1.1);
    const ab = new Quat().multiplyQuats(a, b);
    const r1 = p.clone().applyQuat(ab);
    const r2 = p.clone().applyQuat(b).applyQuat(a);
    expect(r1.distanceTo(r2)).toBeLessThan(1e-12);
    const back = r1.clone().applyQuat(ab.clone().invert());
    expect(back.distanceTo(p)).toBeLessThan(1e-12);
  });

  it('yaw/pitch/roll composes as Ry*Rx*Rz', () => {
    const q = new Quat().setFromYawPitchRoll(0.5, -0.3, 0.2);
    const ref = new Quat().setAxisAngle(Vec3.Y, 0.5).multiply(new Quat().setAxisAngle(Vec3.X, -0.3)).multiply(new Quat().setAxisAngle(Vec3.Z, 0.2));
    expect(q.equalsApprox(ref, 1e-9)).toBe(true);
  });

  it('frame pair and unit-vector rotations', () => {
    const q = new Quat().setFromFramePair(Vec3.X, Vec3.Y, new Vec3(0, 0, 1), new Vec3(0, 1, 0));
    expect(new Vec3(1, 0, 0).applyQuat(q).distanceTo(new Vec3(0, 0, 1))).toBeLessThan(1e-9);
    const u = new Quat().setFromUnitVectors(new Vec3(0, 1, 0), new Vec3(0, -1, 0));
    expect(new Vec3(0, 1, 0).applyQuat(u).distanceTo(new Vec3(0, -1, 0))).toBeLessThan(1e-9);
  });

  it('swing-twist recomposes the original rotation', () => {
    const q = new Quat().setFromRotationVector(0.4, 0.9, -0.3);
    const s = new Quat(), t = new Quat();
    swingTwist(q, Vec3.Y, s, t);
    expect(new Quat().multiplyQuats(s, t).equalsApprox(q, 1e-9)).toBe(true);
  });

  it('springs are stable and frame-rate independent for a held target', () => {
    for (const z of [0.3, 1, 2]) {
      const a = new Spring(0, 3, z), b = new Spring(0, 3, z);
      for (let i = 0; i < 120; i++) a.update(1, 1 / 120);
      for (let i = 0; i < 30; i++) b.update(1, 1 / 30);
      expect(Math.abs(a.value - b.value)).toBeLessThan(1e-9);
      for (let i = 0; i < 2000; i++) a.update(1, 1 / 10); // large steps stay bounded
      expect(Math.abs(a.value - 1)).toBeLessThan(1e-6);
    }
  });

  it('scalar helpers', () => {
    expect(minJerk(0)).toBe(0);
    expect(minJerk(1)).toBe(1);
    expect(minJerk(0.5)).toBeCloseTo(0.5);
    expect(Math.abs(wrapAngle(3 * Math.PI))).toBeCloseTo(Math.PI);
    expect(wrapAngle(0.5 + 4 * Math.PI)).toBeCloseTo(0.5);
  });
});
