import { Quat } from '../math/Quat';
import { Vec3 } from '../math/Vec3';
import { DEG, clamp01, smoothstep } from '../math/scalar';
import { LIMB_CHAINS, type LimbChain, type LimbId } from '../rig/HumanoidBones';
import type { HumanoidSkeleton } from '../rig/Skeleton';
import { setWorldRotation, updateSubtree } from '../skeleton/FK';
import type { Pose, WorldPose } from '../skeleton/Pose';
import { createTwoBoneResult, solveTwoBone, type TwoBoneGeometry, type TwoBoneResult } from './TwoBoneIK';

const _fkUpper = new Quat();
const _fkLower = new Quat();
const _fkEndLocal = new Quat();
const _q = new Quat();
const _q2 = new Quat();
const _pole = new Vec3();
const _a = new Vec3();
const _b = new Vec3();

export interface LimbGoal {
  position: Vec3;
  rotation: Quat;
  rotationWeight: number;
  pole: Vec3;
  hasPole: boolean;
  /** Contact pivot in the end-bone frame (planted contacts). */
  pivot: Vec3;
  hasPivot: boolean;
  /** Coverage of the resolved goal (0..1). */
  weight: number;
}

export interface LimbDiagnostics {
  ikWeight: number;
  error: number;
  reachRatio: number;
  flexion: number;
}

/**
 * Per-limb FK/IK blending. The limb is never "an IK limb" or "an FK limb":
 * each tick the composed FK pose is computed first, then the IK solution is
 * blended in by a continuous weight (goal coverage × user influence). The
 * blend happens on world-space bone rotations, so partial weights move the
 * limb smoothly between the two solutions without snapping.
 */
export class LimbSolver {
  readonly chain: LimbChain;
  readonly upper: number;
  readonly lower: number;
  readonly end: number;
  readonly geometry: TwoBoneGeometry;
  /** Smoothed user influence 0..1 and its ramp state. */
  influence = 1;
  private ramp = 1;
  readonly result: TwoBoneResult = createTwoBoneResult();
  readonly diagnostics: LimbDiagnostics = { ikWeight: 0, error: 0, reachRatio: 0, flexion: 0 };
  readonly isLeg: boolean;

  constructor(readonly id: LimbId, skeleton: HumanoidSkeleton) {
    this.chain = LIMB_CHAINS[id];
    this.upper = skeleton.req(this.chain.upper);
    this.lower = skeleton.req(this.chain.lower);
    this.end = skeleton.req(this.chain.end);
    this.isLeg = id === 'leftLeg' || id === 'rightLeg';
    const bones = skeleton.bones;
    const l1 = bones[this.lower].restOffset.length();
    const l2 = bones[this.end].restOffset.length();
    const restDirUpper = bones[this.lower].restOffset.clone().normalize();
    const restDirLower = bones[this.end].restOffset.clone().normalize();
    const s = this.chain.side === 'left' ? 1 : -1;
    // Hinge axes in the canonical frame (positive rotation = flexion):
    // knees flex about +X; elbows (T-pose, palms down) flex about -Y on the
    // left and +Y on the right so the forearm comes forward.
    const restHinge = this.isLeg ? new Vec3(1, 0, 0) : new Vec3(0, -s, 0);
    this.geometry = {
      restDirUpper,
      restDirLower,
      restHinge,
      upperLength: l1,
      lowerLength: l2,
      maxFlexion: (this.isLeg ? 150 : 150) * DEG,
      minFlexion: (this.isLeg ? 4 : 3) * DEG,
      softStart: 0.995,
    };
  }

  /** Full reach where soft extension begins (used by pelvis feasibility). */
  get comfortableReach(): number {
    const g = this.geometry;
    const l1 = g.upperLength, l2 = g.lowerLength;
    const maxReach = Math.sqrt(l1 * l1 + l2 * l2 + 2 * l1 * l2 * Math.cos(g.minFlexion));
    return maxReach * g.softStart;
  }

  /** Advance the user-influence ramp toward `target` with a smooth profile. */
  updateInfluence(target: number, dt: number, rampTime = 0.35): void {
    const t = clamp01(target);
    const step = dt / Math.max(1e-3, rampTime);
    // Ramp a hidden linear variable and shape it with smoothstep so the
    // influence starts and ends with zero rate of change.
    if (Math.abs(this.ramp - t) <= step) this.ramp = t;
    else this.ramp += this.ramp < t ? step : -step;
    this.influence = smoothstep(0, 1, this.ramp);
  }

  /** Snap the influence (initialisation). */
  setInfluence(v: number): void {
    this.ramp = clamp01(v);
    this.influence = this.ramp;
  }

  defaultPole(world: WorldPose, goal: LimbGoal, chestIndex: number, out: Vec3): Vec3 {
    const s = this.chain.side === 'left' ? 1 : -1;
    if (this.isLeg) {
      // Knee points where the foot points, biased toward body forward.
      _a.set(0, 0, 1).applyQuat(goal.rotationWeight > 0 ? goal.rotation : world.rotation[this.end]);
      _a.y = 0;
      _b.set(0, 0, 1).applyQuat(world.rootRotation);
      out.copy(_a).scale(0.75).addScaled(_b, 0.25);
      _b.set(s * 0.12, 0, 0).applyQuat(world.rootRotation);
      out.add(_b).normalize(Vec3.Z);
    } else {
      const chest = chestIndex >= 0 ? world.rotation[chestIndex] : world.rootRotation;
      out.set(s * 0.45, -0.75, -0.5).normalize().applyQuat(chest);
    }
    return out;
  }

  /**
   * Blend the IK solution into the pose with weight w and update world
   * transforms of the limb subtree.
   */
  apply(pose: Pose, world: WorldPose, goal: LimbGoal, w: number, chestIndex: number): void {
    this.diagnostics.ikWeight = w;
    if (w <= 1e-5) {
      this.diagnostics.error = 0;
      return;
    }
    _fkUpper.copy(world.rotation[this.upper]);
    _fkLower.copy(world.rotation[this.lower]);
    _fkEndLocal.copy(pose.local[this.end]);

    // Pole: requested, otherwise anatomical default blended with the current
    // FK bend direction for continuity when the FK limb is already bent.
    if (goal.hasPole) _pole.copy(goal.pole);
    else this.defaultPole(world, goal, chestIndex, _pole);
    const root = world.position[this.upper];
    const mid = world.position[this.lower];
    const endP = world.position[this.end];
    _a.subVectors(endP, root);
    const len = _a.length();
    if (len > 1e-4) {
      _a.scale(1 / len);
      _b.subVectors(mid, root).projectOnPlane(_a);
      const bend = _b.length();
      const k = smoothstep(0.02, 0.08, bend / (this.geometry.upperLength + this.geometry.lowerLength));
      if (k > 0 && !this.isLeg) _pole.lerp(_b.scale(1 / bend), k * 0.6).normalize(Vec3.Z);
    }

    solveTwoBone(this.geometry, { root, target: goal.position, pole: _pole }, this.result);
    this.diagnostics.error = this.result.error;
    this.diagnostics.reachRatio = this.result.reachRatio;
    this.diagnostics.flexion = this.result.flexion;

    _q.slerpQuats(_fkUpper, this.result.upperWorld, w);
    setWorldRotation(pose, world, this.upper, _q);
    updateSubtree(pose, world, this.upper);
    _q.slerpQuats(_fkLower, this.result.lowerWorld, w);
    setWorldRotation(pose, world, this.lower, _q);
    updateSubtree(pose, world, this.lower);

    // End effector orientation: keep FK local, blend toward goal rotation.
    const rw = w * goal.rotationWeight;
    if (rw > 1e-5) {
      _q2.multiplyQuats(world.rotation[this.lower], _fkEndLocal);
      _q.slerpQuats(_q2, goal.rotation, rw);
      setWorldRotation(pose, world, this.end, _q);
      updateSubtree(pose, world, this.end);
    }
  }
}
