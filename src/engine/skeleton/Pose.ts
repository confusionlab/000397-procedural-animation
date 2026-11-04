import { Quat } from '../math/Quat';
import { Vec3 } from '../math/Vec3';
import { wrapAngle } from '../math/scalar';
import type { HumanoidSkeleton } from '../rig/Skeleton';

/**
 * A skeletal pose relative to the canonical rest pose.
 *
 * - The *motion root* is a ground-level frame (position + yaw) that carries
 *   locomotion. It is intentionally separate from the hips bone.
 * - `hipsPosition` is expressed in the motion-root frame.
 * - `local[i]` is bone i's rotation relative to its parent (rest = identity).
 */
export class Pose {
  readonly rootPosition = new Vec3();
  rootYaw = 0;
  readonly hipsPosition = new Vec3();
  readonly local: Quat[];

  constructor(readonly skeleton: HumanoidSkeleton) {
    this.local = skeleton.bones.map(() => new Quat());
    this.hipsPosition.copy(skeleton.bones[0].restPosition);
  }

  setRest(): this {
    for (const q of this.local) q.identity();
    this.hipsPosition.copy(this.skeleton.bones[0].restPosition);
    return this;
  }

  copy(p: Pose): this {
    this.rootPosition.copy(p.rootPosition);
    this.rootYaw = p.rootYaw;
    this.hipsPosition.copy(p.hipsPosition);
    for (let i = 0; i < this.local.length; i++) this.local[i].copy(p.local[i]);
    return this;
  }

  /** Interpolate between two poses (used for render interpolation). */
  interpolate(a: Pose, b: Pose, t: number): this {
    this.rootPosition.lerpVectors(a.rootPosition, b.rootPosition, t);
    this.rootYaw = a.rootYaw + wrapAngle(b.rootYaw - a.rootYaw) * t;
    this.hipsPosition.lerpVectors(a.hipsPosition, b.hipsPosition, t);
    for (let i = 0; i < this.local.length; i++) this.local[i].slerpQuats(a.local[i], b.local[i], t);
    return this;
  }

  isFinite(): boolean {
    if (!this.rootPosition.isFinite() || !this.hipsPosition.isFinite() || !Number.isFinite(this.rootYaw)) return false;
    return this.local.every((q) => q.isFinite());
  }

  /** Largest per-bone rotational difference to another pose, radians. */
  maxRotationDelta(other: Pose): number {
    let m = 0;
    for (let i = 0; i < this.local.length; i++) m = Math.max(m, this.local[i].angleTo(other.local[i]));
    return m;
  }
}

/** World-space transforms for every bone. */
export class WorldPose {
  readonly position: Vec3[];
  readonly rotation: Quat[];
  readonly rootPosition = new Vec3();
  readonly rootRotation = new Quat();

  constructor(readonly skeleton: HumanoidSkeleton) {
    this.position = skeleton.bones.map(() => new Vec3());
    this.rotation = skeleton.bones.map(() => new Quat());
  }

  copy(w: WorldPose): this {
    this.rootPosition.copy(w.rootPosition);
    this.rootRotation.copy(w.rootRotation);
    for (let i = 0; i < this.position.length; i++) {
      this.position[i].copy(w.position[i]);
      this.rotation[i].copy(w.rotation[i]);
    }
    return this;
  }
}
