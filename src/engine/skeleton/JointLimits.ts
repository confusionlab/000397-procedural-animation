import { Quat, swingTwist } from '../math/Quat';
import { Vec3 } from '../math/Vec3';
import { DEG, clamp } from '../math/scalar';
import type { HumanBoneName } from '../rig/HumanoidBones';
import type { HumanoidSkeleton } from '../rig/Skeleton';
import type { Pose } from './Pose';

export type Axis = 'x' | 'y' | 'z';

/**
 * Joint limit in the canonical (rest-aligned) local frame. The local rotation
 * is decomposed into twist about `twistAxis` and a swing whose rotation-vector
 * components on the two remaining axes are clamped to [min, max] (radians).
 * This is an approximation of an anatomical range-of-motion cone that is
 * cheap, smooth and predictable.
 */
export interface JointLimit {
  twistAxis: Axis;
  twist: [number, number];
  /** Ranges for the two swing axes keyed by axis name. */
  swing: Partial<Record<Axis, [number, number]>>;
}

const d = (a: number, b: number): [number, number] => [a * DEG, b * DEG];

/** Limits for left-side and central bones. Right side is mirrored. */
const LEFT_LIMITS: Partial<Record<HumanBoneName, JointLimit>> = {
  spine: { twistAxis: 'y', twist: d(-30, 30), swing: { x: d(-25, 45), z: d(-25, 25) } },
  chest: { twistAxis: 'y', twist: d(-25, 25), swing: { x: d(-25, 35), z: d(-20, 20) } },
  upperChest: { twistAxis: 'y', twist: d(-20, 20), swing: { x: d(-20, 25), z: d(-15, 15) } },
  neck: { twistAxis: 'y', twist: d(-50, 50), swing: { x: d(-40, 50), z: d(-35, 35) } },
  head: { twistAxis: 'y', twist: d(-50, 50), swing: { x: d(-45, 45), z: d(-30, 30) } },
  jaw: { twistAxis: 'z', twist: d(-2, 2), swing: { x: d(-2, 30), y: d(-5, 5) } },
  leftEye: { twistAxis: 'z', twist: d(0, 0), swing: { x: d(-28, 28), y: d(-38, 38) } },
  leftUpperLeg: { twistAxis: 'y', twist: d(-45, 45), swing: { x: d(-130, 35), z: d(-35, 60) } },
  leftLowerLeg: { twistAxis: 'y', twist: d(-8, 8), swing: { x: d(0, 155), z: d(-6, 6) } },
  leftFoot: { twistAxis: 'z', twist: d(-30, 25), swing: { x: d(-48, 60), y: d(-30, 30) } },
  leftToes: { twistAxis: 'z', twist: d(-5, 5), swing: { x: d(-70, 40), y: d(-5, 5) } },
  leftShoulder: { twistAxis: 'x', twist: d(-15, 15), swing: { y: d(-25, 25), z: d(-15, 35) } },
  leftUpperArm: { twistAxis: 'x', twist: d(-100, 100), swing: { y: d(-130, 75), z: d(-100, 100) } },
  leftLowerArm: { twistAxis: 'x', twist: d(-95, 95), swing: { y: d(-155, 0), z: d(-6, 6) } },
  leftHand: { twistAxis: 'x', twist: d(-15, 15), swing: { y: d(-35, 25), z: d(-80, 75) } },
};

function mirrorRange(r: [number, number]): [number, number] {
  return [-r[1], -r[0]];
}

/** Mirror across the sagittal plane: rotations about X unchanged, Y/Z negated. */
function mirrorLimit(l: JointLimit): JointLimit {
  const swing: Partial<Record<Axis, [number, number]>> = {};
  for (const ax of ['x', 'y', 'z'] as Axis[]) {
    const r = l.swing[ax];
    if (r) swing[ax] = ax === 'x' ? [r[0], r[1]] : mirrorRange(r);
  }
  const twist = l.twistAxis === 'x' ? l.twist : mirrorRange(l.twist);
  return { twistAxis: l.twistAxis, twist, swing };
}

function fingerLimit(side: 1 | -1, thumb: boolean): JointLimit {
  // Fingers point along +X (left) / -X (right); curl toward the palm (-Y).
  const curl = side > 0 ? d(-100, 15) : mirrorRange(d(-100, 15));
  return thumb
    ? { twistAxis: 'x', twist: d(-40, 40), swing: { y: d(-60, 60), z: d(-80, 80) } }
    : { twistAxis: 'x', twist: d(-10, 10), swing: { y: d(-25, 25), z: curl } };
}

export class JointLimitTable {
  /** Indexed by bone index; undefined = unconstrained. */
  readonly limits: (JointLimit | undefined)[];

  constructor(skeleton: HumanoidSkeleton, overrides: Partial<Record<HumanBoneName, JointLimit>> = {}) {
    this.limits = skeleton.bones.map((b) => {
      if (overrides[b.name]) return overrides[b.name];
      const left = LEFT_LIMITS[b.name];
      if (left) return left;
      if (b.name.startsWith('right')) {
        const mirrored = LEFT_LIMITS[('left' + b.name.slice(5)) as HumanBoneName];
        if (mirrored) return mirrorLimit(mirrored);
      }
      if (b.region === 'leftHand') return fingerLimit(1, b.name.includes('Thumb'));
      if (b.region === 'rightHand') return fingerLimit(-1, b.name.includes('Thumb'));
      return undefined;
    });
  }

  get(i: number): JointLimit | undefined {
    return this.limits[i];
  }
}

const AXES: Record<Axis, Vec3> = { x: new Vec3(1, 0, 0), y: new Vec3(0, 1, 0), z: new Vec3(0, 0, 1) };
const _swing = new Quat();
const _twist = new Quat();
const _rv = new Vec3();
const _sq = new Quat();

export interface LimitEvaluation {
  twist: number;
  swing: Record<Axis, number>;
}

/** Decompose a local rotation into twist and swing rotation-vector components. */
export function evaluateJoint(q: Readonly<Quat>, limit: JointLimit, out: LimitEvaluation): LimitEvaluation {
  const axis = AXES[limit.twistAxis];
  swingTwist(q, axis, _swing, _twist);
  _twist.toRotationVector(_rv);
  out.twist = _rv.dot(axis);
  _swing.toRotationVector(_rv);
  out.swing.x = _rv.x;
  out.swing.y = _rv.y;
  out.swing.z = _rv.z;
  return out;
}

const _eval: LimitEvaluation = { twist: 0, swing: { x: 0, y: 0, z: 0 } };

/** Clamp q in place. Returns the angular correction applied (radians). */
export function clampJoint(q: Quat, limit: JointLimit): number {
  evaluateJoint(q, limit, _eval);
  let changed = false;
  const tw = clamp(_eval.twist, limit.twist[0], limit.twist[1]);
  if (tw !== _eval.twist) changed = true;
  const s = _eval.swing;
  for (const ax of ['x', 'y', 'z'] as Axis[]) {
    if (ax === limit.twistAxis) {
      s[ax] = 0;
      continue;
    }
    const r = limit.swing[ax];
    const v = r ? clamp(s[ax], r[0], r[1]) : 0;
    if (Math.abs(v - s[ax]) > 1e-9) changed = true;
    s[ax] = v;
  }
  if (!changed) return 0;
  const before = _swing.copy(q);
  const twistQ = _twist.setAxisAngle(AXES[limit.twistAxis], tw);
  const swingQ = _sq.setFromRotationVector(s.x, s.y, s.z);
  const result = swingQ.multiply(twistQ).alignHemisphere(before);
  const correction = before.angleTo(result);
  q.copy(result);
  return correction;
}

/** Clamp every limited bone of a pose (optionally skipping some). */
export function applyJointLimits(pose: Pose, table: JointLimitTable, skip?: (index: number) => boolean): number {
  let total = 0;
  for (let i = 0; i < pose.local.length; i++) {
    const l = table.limits[i];
    if (!l || (skip && skip(i))) continue;
    total += clampJoint(pose.local[i], l);
  }
  return total;
}

/** Largest limit violation (radians) of a pose, for tests and diagnostics. */
export function maxLimitViolation(pose: Pose, table: JointLimitTable, skip?: (index: number) => boolean): { angle: number; bone: number } {
  let worst = 0, bone = -1;
  for (let i = 0; i < pose.local.length; i++) {
    const l = table.limits[i];
    if (!l || (skip && skip(i))) continue;
    evaluateJoint(pose.local[i], l, _eval);
    let v = Math.max(0, l.twist[0] - _eval.twist, _eval.twist - l.twist[1]);
    for (const ax of ['x', 'y', 'z'] as Axis[]) {
      if (ax === l.twistAxis) continue;
      const r = l.swing[ax] ?? [0, 0];
      v = Math.max(v, r[0] - _eval.swing[ax], _eval.swing[ax] - r[1]);
    }
    if (v > worst) {
      worst = v;
      bone = i;
    }
  }
  return { angle: worst, bone };
}
