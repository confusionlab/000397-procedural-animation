import { Quat } from '../math/Quat';
import { Vec3 } from '../math/Vec3';
import type { Side } from '../rig/HumanoidBones';
import type { FootGeometry } from '../rig/Skeleton';

export type FootMode = 'stance' | 'swing' | 'air';
export type FootPivot = 'heel' | 'flat' | 'ball';

export interface SwingPlan {
  from: Vec3;
  fromYaw: number;
  fromPitch: number;
  target: Vec3;
  targetYaw: number;
  /** Normalized swing progress in [0, 1]. */
  progress: number;
  /** Peak ankle lift above the rolled-foot height. */
  lift: number;
  /** Swing duration estimate at lift-off (s). */
  duration: number;
}

/**
 * Per-foot locomotion state shared by the gait coordinator and atoms.
 * `anchor` is the ground point directly beneath the ankle when the foot is
 * flat; roll (pitch) pivots about the heel or the ball of the foot.
 */
export class FootState {
  mode: FootMode = 'stance';
  /** Local gait phase in [0, 1): swing occupies [0, swingFrac). */
  psi = 0;
  readonly anchor = new Vec3();
  yaw = 0;
  /** Positive = toes up (heel strike), negative = heel up (push-off). */
  pitch = 0;
  pivot: FootPivot = 'flat';
  stanceProgress = 0.5;
  stanceTime = 0;
  swingTime = 0;
  readonly swing: SwingPlan = {
    from: new Vec3(),
    fromYaw: 0,
    fromPitch: 0,
    target: new Vec3(),
    targetYaw: 0,
    progress: 0,
    lift: 0,
    duration: 0.4,
  };
  supportWeight = 0.5;
  /** Planned end-effector pose for this tick (from the plan stage). */
  readonly anklePosition = new Vec3();
  readonly footRotation = new Quat();
  toeAngle = 0;
  /** World point that must stay fixed while in stance (active pivot). */
  readonly contactPoint = new Vec3();
  /** Contact point captured at touchdown/pivot change (for slip diagnostics). */
  readonly lockedContact = new Vec3();
  lockedPivot: FootPivot = 'flat';
  /** Request a fresh contact lock (set on touchdown / re-plant). */
  relock = true;
  touchdowns = 0;
  /** Diagnostics: how far the realized contact drifted from the lock (m). */
  slip = 0;
  maxSlipThisStance = 0;
  /** Manual pin from a user anchor: locomotion will not lift this foot. */
  pinned = false;

  constructor(readonly side: Side) {}

  get sign(): number {
    return this.side === 'left' ? 1 : -1;
  }

  get planted(): boolean {
    return this.mode === 'stance';
  }
}

const _r = new Quat();
const _p = new Quat();
const _v = new Vec3();
const _pv = new Vec3();

/**
 * Rolling-contact foot geometry. Given a ground anchor, yaw and pitch,
 * computes the ankle position and foot rotation such that the active pivot
 * (heel when toes up, ball when heel up) stays where it would be on a flat
 * foot. Rigs without heel/ball bones get virtual pivots from FootGeometry.
 */
export function footPoseFromContact(
  anchor: Readonly<Vec3>,
  yaw: number,
  pitch: number,
  geo: FootGeometry,
  outAnkle: Vec3,
  outRot: Quat,
  outContact?: Vec3,
): FootPivot {
  _r.setFromYaw(yaw);
  // Rotation about the foot's lateral (+X) axis; toe up = negative X rotation.
  _p.setAxisAngle(Vec3.X, -pitch);
  outRot.multiplyQuats(_r, _p);
  let pivot: FootPivot;
  let pz: number;
  if (pitch > 1e-6) {
    pivot = 'heel';
    pz = -geo.heelBack;
  } else if (pitch < -1e-6) {
    pivot = 'ball';
    pz = geo.ballForward;
  } else {
    pivot = 'flat';
    pz = 0;
  }
  // Pivot point on the ground in foot-yaw frame.
  _pv.set(0, 0, pz);
  // Ankle relative to pivot, rotated by pitch, then by yaw.
  _v.set(0, geo.ankleHeight, -pz).applyQuat(_p).add(_pv).applyQuat(_r);
  outAnkle.copy(anchor).add(_v);
  if (outContact) {
    _pv.applyQuat(_r);
    outContact.copy(anchor).add(_pv);
  }
  return pivot;
}

/** Contact point (heel/ball/mid) of a foot from its realized ankle pose. */
export function contactPointFromAnkle(
  ankle: Readonly<Vec3>,
  footRot: Readonly<Quat>,
  pivot: FootPivot,
  geo: FootGeometry,
  out: Vec3,
): Vec3 {
  const pz = pivot === 'heel' ? -geo.heelBack : pivot === 'ball' ? geo.ballForward : 0;
  return out.set(0, -geo.ankleHeight, pz).applyQuat(footRot).add(ankle);
}
