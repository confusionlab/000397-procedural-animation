import { Quat } from '../../math/Quat';
import { Vec3 } from '../../math/Vec3';
import { setWorldRotation, updateSubtree } from '../../skeleton/FK';
import type { Pose, WorldPose } from '../../skeleton/Pose';
import { clampJoint, type JointLimitTable } from '../../skeleton/JointLimits';
import type { OrientationRecord } from './Contribution';

const _f = new Vec3();
const _g = new Vec3();
const _q = new Quat();
const _target = new Quat();
const _delta = new Quat();
const _cur = new Quat();

/**
 * Task-space orientation goal distributed over a bone chain (e.g. gaze over
 * spine → neck → head, or head stabilization over neck → head).
 *
 * The world-space correction is split by shares, proximal first; after each
 * bone is rotated it is clamped to its joint limit and the remaining error is
 * recomputed, so distal bones compensate for what proximal bones could not do.
 */
export function applyOrientationGoal(
  pose: Pose,
  world: WorldPose,
  rec: OrientationRecord,
  weight: number,
  limits: JointLimitTable,
): void {
  const chain = rec.chain;
  const n = chain.length;
  if (n === 0 || weight <= 1e-5) return;
  const end = chain[n - 1];

  // Desired world rotation of the end bone.
  if (rec.mode === 'direction') {
    _g.copy(rec.direction).normalize();
    if (rec.keepLevel) {
      _target.setFromFramePair(Vec3.Z, Vec3.Y, _g, Vec3.Y);
    } else {
      _f.set(0, 0, 1).applyQuat(world.rotation[end]);
      _q.setFromUnitVectors(_f, _g);
      _target.multiplyQuats(_q, world.rotation[end]);
    }
  } else {
    _target.copy(rec.rotation);
  }
  // Partial weight: slerp from current toward target.
  _target.alignHemisphere(world.rotation[end]);
  _target.slerpQuats(world.rotation[end], _target, Math.min(1, weight));

  let remaining = 0;
  for (let k = 0; k < n; k++) remaining += Math.max(0, rec.shares[k]);
  if (remaining <= 0) return;

  for (let k = 0; k < n; k++) {
    const bone = chain[k];
    const share = Math.max(0, rec.shares[k]);
    const frac = remaining > 1e-9 ? share / remaining : 1;
    remaining -= share;
    if (frac <= 0) continue;
    // delta (world) taking the end bone from current to target.
    _cur.copy(world.rotation[end]).invert();
    _delta.multiplyQuats(_target, _cur).alignHemisphere(Quat.IDENTITY);
    _delta.scaleAngle(Math.min(1, frac));
    _q.multiplyQuats(_delta, world.rotation[bone]);
    setWorldRotation(pose, world, bone, _q);
    const lim = limits.get(bone);
    if (lim) clampJoint(pose.local[bone], lim);
    updateSubtree(pose, world, bone);
  }
}
