import { Quat } from '../math/Quat';
import { Vec3 } from '../math/Vec3';
import type { Pose, WorldPose } from './Pose';

const _q = new Quat();

/**
 * Forward kinematics: computes world transforms for every bone.
 * Bones are stored in DFS order, so a single forward pass suffices.
 */
export function computeWorldPose(pose: Pose, out: WorldPose): WorldPose {
  out.rootPosition.copy(pose.rootPosition);
  out.rootRotation.setFromYaw(pose.rootYaw);
  updateSubtree(pose, out, 0);
  return out;
}

/** Recompute world transforms of bone `start` and all its descendants. */
export function updateSubtree(pose: Pose, out: WorldPose, start: number): void {
  const bones = pose.skeleton.bones;
  const end = bones[start].subtreeEnd;
  for (let i = start; i < end; i++) {
    const b = bones[i];
    if (b.parent < 0) {
      // Hips: placed in the motion-root frame.
      out.rotation[i].multiplyQuats(out.rootRotation, pose.local[i]);
      out.position[i].copy(pose.hipsPosition).applyQuat(out.rootRotation).add(out.rootPosition);
    } else {
      const pr = out.rotation[b.parent];
      out.rotation[i].multiplyQuats(pr, pose.local[i]);
      out.position[i].copy(b.restOffset).applyQuat(pr).add(out.position[b.parent]);
    }
  }
}

/** Set bone i's local rotation such that its world rotation equals `world`. */
export function setWorldRotation(pose: Pose, world: WorldPose, i: number, worldRot: Readonly<Quat>): void {
  const p = pose.skeleton.bones[i].parent;
  const parentRot = p < 0 ? world.rootRotation : world.rotation[p];
  pose.local[i].copy(_q.copy(parentRot).invert().multiply(worldRot));
}

/** World position of a point given in bone i's local frame. */
export function boneLocalToWorld(world: WorldPose, i: number, local: Readonly<Vec3>, out: Vec3): Vec3 {
  return out.copy(local).applyQuat(world.rotation[i]).add(world.position[i]);
}

/** Direction from bone i to its first child at rest, rotated into world space. */
export function boneAxisWorld(world: WorldPose, i: number, restDir: Readonly<Vec3>, out: Vec3): Vec3 {
  return out.copy(restDir).applyQuat(world.rotation[i]);
}
