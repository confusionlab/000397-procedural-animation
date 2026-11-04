import { Vec3 } from './math/Vec3';
import { Quat } from './math/Quat';
import { clamp, clamp01, damp } from './math/scalar';
import { LIMB_IDS, type EffectorId, type LimbId } from './rig/HumanoidBones';
import type { HumanoidSkeleton } from './rig/Skeleton';
import { createMannequinSkeleton } from './rig/Mannequin';
import { Pose, WorldPose } from './skeleton/Pose';
import { computeWorldPose } from './skeleton/FK';
import { JointLimitTable } from './skeleton/JointLimits';
import { MassModel } from './physics/MassModel';
import { FlatTerrain, type Terrain } from './physics/Terrain';
import { capturePoint, convexHullXZ, lipmOmega, signedDistanceToPolygonXZ } from './physics/Support';
import { contactPointFromAnkle } from './locomotion/FootState';
import type { RootMotionLimits } from './locomotion/RootMotion';
import {
  CharacterState,
  Intent,
  defaultLocomotionSettings,
  defaultPhysicsConfig,
  type LocomotionSettings,
  type PhysicsConfig,
  type Seat,
} from './state/CharacterState';
import type { MotionContext } from './state/MotionContext';
import { createMotionParams, defaultStyle, mapStyle, type MotionParams, type StyleParams } from './motion/parameters/Style';
import { ContributionBuffer } from './motion/composition/Contribution';
import { Composer, type AtomEntry } from './motion/composition/Composer';
import type { MotionAtom } from './motion/atoms/MotionAtom';
import { LocomotionBehavior } from './motion/behaviors/LocomotionBehavior';
import { SitBehavior } from './motion/behaviors/SitBehavior';
import { JumpBehavior } from './motion/behaviors/JumpBehavior';
import type { Behavior } from './motion/behaviors/Behavior';
import { createDefaultAtoms } from './motion/atoms/registry';

export interface CharacterOptions {
  skeleton?: HumanoidSkeleton;
  seed?: number;
  position?: Readonly<Vec3>;
  yaw?: number;
  /** Fixed simulation step (s). Default 1/120. */
  fixedDt?: number;
  terrain?: Terrain;
  physics?: Partial<PhysicsConfig>;
  style?: Partial<StyleParams>;
}

export interface CharacterDiagnostics {
  /** Wall-clock time of the last simulation tick (ms). */
  tickMs: number;
  ticks: number;
  /** Current slip of each planted foot's locked contact (m). */
  slip: [number, number];
  /** Max slip observed over the recent window (m). */
  maxSlip: number;
  /** Largest slip ever observed since the last reset (m). */
  peakSlip: number;
  pelvisDrop: number;
  ikError: Record<LimbId, number>;
}

const _v = new Vec3();
const _c = new Vec3();
const _q = new Quat();
const SUPPORT_SCRATCH: Vec3[] = Array.from({ length: 16 }, () => new Vec3());

/**
 * A procedurally animated humanoid. Level-3 API: commands set intent and
 * style; the engine resolves behaviors, atoms, composition and constraints.
 *
 * Frame pipeline per fixed tick:
 *  1. intent & style → motion parameters
 *  2. behaviors (locomotion coordinator, sit, jump): phases, contacts, plans
 *  3. planner atoms refine shared plans (step placement, foot roll, …)
 *  4. all atoms evaluate → contribution buffers
 *  5–7. Composer: claims, cascades, pelvis feasibility, FK, orientation
 *       goals, limb IK/FK blending, joint limits
 *  8. physics feedback: COM, support polygon, capture point, slip diagnostics
 *  9. final pose (render interpolation between the last two ticks)
 */
export class ProceduralCharacter {
  readonly skeleton: HumanoidSkeleton;
  readonly state = new CharacterState();
  readonly intent = new Intent();
  readonly style: StyleParams;
  readonly params: MotionParams = createMotionParams();
  readonly physics: PhysicsConfig;
  readonly locomotionSettings: LocomotionSettings = defaultLocomotionSettings();
  readonly rootLimits: RootMotionLimits = { maxAccel: 2, maxDecel: 3, maxJerk: 12, maxLateralAccel: 3, maxYawRate: 3.5, maxYawAccel: 14 };
  readonly limits: JointLimitTable;
  readonly composer: Composer;
  readonly massModel: MassModel;
  readonly terrain: Terrain;
  readonly atoms: MotionAtom[];
  readonly entries: AtomEntry[];
  readonly locomotion = new LocomotionBehavior();
  readonly sitting = new SitBehavior();
  readonly jumping = new JumpBehavior();
  readonly behaviors: Behavior[];
  readonly fixedDt: number;
  readonly seed: number;

  /** Final pose of the latest tick and of the tick before (for interpolation). */
  readonly pose: Pose;
  readonly prevPose: Pose;
  readonly world: WorldPose;
  readonly renderPose: Pose;
  readonly renderWorld: WorldPose;
  private readonly lastWorld: WorldPose;
  private accumulator = 0;
  /** Interpolation factor between prevPose and pose. */
  alpha = 1;
  paused = false;
  readonly diagnostics: CharacterDiagnostics = {
    tickMs: 0,
    ticks: 0,
    slip: [0, 0],
    maxSlip: 0,
    peakSlip: 0,
    pelvisDrop: 0,
    ikError: { leftLeg: 0, rightLeg: 0, leftArm: 0, rightArm: 0 },
  };
  private slipWindow: number[] = [];
  private readonly ctx: { -readonly [K in keyof MotionContext]: MotionContext[K] };
  private readonly prevCom = new Vec3();
  private readonly prevPelvis = new Vec3();
  private readonly prevPelvisVel = new Vec3();

  constructor(opts: CharacterOptions = {}) {
    this.skeleton = opts.skeleton ?? createMannequinSkeleton();
    this.seed = opts.seed ?? 1;
    this.fixedDt = opts.fixedDt ?? 1 / 120;
    this.terrain = opts.terrain ?? new FlatTerrain();
    this.physics = { ...defaultPhysicsConfig(this.skeleton.proportions.massKg), ...opts.physics };
    this.style = { ...defaultStyle(), ...opts.style };
    this.limits = new JointLimitTable(this.skeleton);
    this.composer = new Composer(this.skeleton, this.limits);
    this.massModel = new MassModel(this.skeleton);
    this.pose = new Pose(this.skeleton);
    this.prevPose = new Pose(this.skeleton);
    this.renderPose = new Pose(this.skeleton);
    this.world = new WorldPose(this.skeleton);
    this.renderWorld = new WorldPose(this.skeleton);
    this.lastWorld = new WorldPose(this.skeleton);
    this.behaviors = [this.locomotion, this.sitting, this.jumping];
    this.atoms = createDefaultAtoms({ sit: this.sitting, jump: this.jumping });
    this.entries = this.atoms.map((atom) => ({ atom, buffer: new ContributionBuffer(atom.priority) }));

    this.state.root.reset(opts.position ?? Vec3.ZERO, opts.yaw ?? 0);
    this.pose.rootPosition.copy(this.state.root.position);
    this.pose.rootYaw = this.state.root.yaw;
    computeWorldPose(this.pose, this.lastWorld);
    this.world.copy(this.lastWorld);

    this.ctx = {
      skeleton: this.skeleton,
      state: this.state,
      intent: this.intent,
      style: this.style,
      params: this.params,
      physics: this.physics,
      locomotionSettings: this.locomotionSettings,
      rootLimits: this.rootLimits,
      terrain: this.terrain,
      limits: this.limits,
      lastWorld: this.lastWorld,
      dt: this.fixedDt,
      time: 0,
      seed: this.seed,
    };
    for (const l of LIMB_IDS) this.composer.limbs[l].setInfluence(this.intent.ikInfluence[l]);
    for (const b of this.behaviors) b.initialize(this.ctx);
    for (const a of this.atoms) a.initialize(this.ctx);
    // Settle into the standing posture before the first rendered frame.
    for (let i = 0; i < 3; i++) this.step();
    this.diagnostics.peakSlip = 0;
    this.prevPose.copy(this.pose);
    this.renderPose.copy(this.pose);
    this.renderWorld.copy(this.world);
  }

  // ---------------------------------------------------------------------------
  // Simulation
  // ---------------------------------------------------------------------------

  /**
   * Advance by real elapsed time; runs as many fixed ticks as needed and
   * updates the interpolated render pose. Returns the number of ticks run.
   */
  update(frameDt: number): number {
    let n = 0;
    if (!this.paused) {
      this.accumulator += Math.min(Math.max(frameDt, 0), 0.25);
      while (this.accumulator >= this.fixedDt - 1e-9) {
        this.step();
        this.accumulator -= this.fixedDt;
        n++;
      }
      this.alpha = clamp01(this.accumulator / this.fixedDt);
    }
    this.updateRenderPose();
    return n;
  }

  /** Run exactly one fixed simulation tick. */
  step(): void {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const dt = this.fixedDt;
    const ctx = this.ctx;
    ctx.dt = dt;
    ctx.time = this.state.time;
    this.prevPose.copy(this.pose);

    // 1. Intent & style → parameters.
    mapStyle(this.style, this.params);
    const r = this.params.responsiveness * this.locomotionSettings.responsiveness;
    const L = this.skeleton.proportions.legLength / 0.86;
    this.rootLimits.maxAccel = 2.1 * r * L;
    this.rootLimits.maxDecel = 3.0 * r * L;
    this.rootLimits.maxJerk = 14 * r;
    this.rootLimits.maxLateralAccel = 3.2 * r * L;
    this.rootLimits.maxYawRate = 3.6 * Math.sqrt(r);
    this.rootLimits.maxYawAccel = 16 * r;
    for (const l of LIMB_IDS) this.composer.limbs[l].updateInfluence(this.intent.ikInfluence[l], dt);

    // 2. Behaviors.
    for (const b of this.behaviors) b.update(ctx, dt);

    // 3. Planning stage (always runs; disabled planners fall back via gain 0).
    for (const a of this.atoms) if (a.plan) a.plan(ctx, dt);

    // 4. Evaluate atoms.
    for (const e of this.entries) {
      e.buffer.clear();
      if (e.atom.gain > 0) e.atom.evaluate(ctx, dt, e.buffer);
      else e.atom.activity = 0;
    }

    // 5–7. Compose & solve.
    const influence = this.influence;
    for (const l of LIMB_IDS) influence[l] = this.composer.limbs[l].influence;
    this.composer.dt = dt;
    this.composer.compose(this.entries, this.state.root.position, this.state.root.yaw, influence, this.pose, this.world);
    for (const l of LIMB_IDS) {
      this.state.ikWeight[l] = this.composer.limbs[l].diagnostics.ikWeight;
      this.diagnostics.ikError[l] = this.composer.limbs[l].diagnostics.error;
    }
    for (const k of Object.keys(this.composer.expressions)) this.state.expressions[k] = this.composer.expressions[k];
    this.diagnostics.pelvisDrop = this.composer.pelvisDrop;

    // 8. Physics feedback.
    this.updateBody(dt);
    this.updateSlip();
    this.lastWorld.copy(this.world);

    this.state.time += dt;
    this.state.tick++;
    this.diagnostics.ticks++;
    if (t0) this.diagnostics.tickMs = performance.now() - t0;
  }

  private readonly influence: Record<LimbId, number> = { leftLeg: 1, rightLeg: 1, leftArm: 1, rightArm: 1 };

  updateRenderPose(): void {
    this.renderPose.interpolate(this.prevPose, this.pose, this.alpha);
    computeWorldPose(this.renderPose, this.renderWorld);
  }

  private updateBody(dt: number): void {
    const body = this.state.body;
    const loc = this.state.locomotion;
    const geo = this.skeleton.proportions.foot;
    this.massModel.computeCOM(this.world, body.com);
    if (!body.initialized) {
      this.prevCom.copy(body.com);
      this.prevPelvis.copy(this.world.position[0]);
      this.prevPelvisVel.set(0, 0, 0);
    }
    _v.subVectors(body.com, this.prevCom).scale(1 / dt);
    body.comVelocity.lerp(_v, body.initialized ? Math.min(1, dt * 30) : 1);
    this.prevCom.copy(body.com);

    // Pelvis kinematics for inertial atoms.
    body.pelvisWorld.copy(this.world.position[0]);
    _v.subVectors(body.pelvisWorld, this.prevPelvis).scale(1 / dt);
    _c.subVectors(_v, this.prevPelvisVel).scale(1 / dt);
    body.pelvisAcceleration.lerp(_c, body.initialized ? Math.min(1, dt * 25) : 0);
    body.pelvisVelocity.copy(_v);
    this.prevPelvisVel.copy(_v);
    this.prevPelvis.copy(body.pelvisWorld);

    // Support polygon from contact corners of planted feet.
    let n = 0;
    body.supportCenter.set(0, 0, 0);
    let wsum = 0;
    for (const f of loc.feet) {
      if (f.mode !== 'stance') continue;
      _q.setFromYaw(f.yaw);
      const zs = f.pivot === 'heel' ? [-geo.heelBack, -geo.heelBack * 0.4] : f.pivot === 'ball' ? [geo.ballForward * 0.85, geo.toeForward] : [-geo.heelBack, geo.toeForward];
      for (const z of zs) {
        for (const x of [-geo.halfWidth, geo.halfWidth]) {
          if (n >= SUPPORT_SCRATCH.length) break;
          SUPPORT_SCRATCH[n++].set(x, 0, z).applyQuat(_q).add(f.anchor);
        }
      }
      const zc = f.pivot === 'heel' ? -geo.heelBack * 0.7 : f.pivot === 'ball' ? geo.ballForward : (geo.toeForward - geo.heelBack) * 0.3;
      _c.set(0, 0, zc).applyQuat(_q).add(f.anchor);
      body.supportCenter.addScaled(_c, f.supportWeight);
      wsum += f.supportWeight;
    }
    if (wsum > 0) body.supportCenter.scale(1 / wsum);
    else body.supportCenter.set(body.com.x, 0, body.com.z);
    convexHullXZ(SUPPORT_SCRATCH, n, body.supportPolygon);
    const omega = lipmOmega(this.physics.gravity, body.com.y - this.terrain.heightAt(body.com.x, body.com.z));
    capturePoint(body.com, body.comVelocity, omega, body.capturePoint);
    _c.set(body.com.x, 0, body.com.z);
    body.balanceMargin = signedDistanceToPolygonXZ(_c, body.supportPolygon);
    body.captureMargin = signedDistanceToPolygonXZ(body.capturePoint, body.supportPolygon);

    // Exertion: builds with running speed, decays slowly.
    const speed = this.state.root.speed;
    const target = clamp((speed - 1.6) / 3, 0, 1) ** 1.2 + (this.state.mode === 'jumping' ? 0.3 : 0);
    body.exertion = damp(body.exertion, clamp01(target), target > body.exertion ? 4 : 12, dt);
    body.initialized = true;
  }

  private updateSlip(): void {
    const geo = this.skeleton.proportions.foot;
    const feet = this.state.locomotion.feet;
    let maxNow = 0;
    for (let i = 0; i < 2; i++) {
      const f = feet[i];
      if (f.mode !== 'stance' || f.pinned) {
        f.slip = 0;
        this.diagnostics.slip[i] = 0;
        continue;
      }
      const ankle = i === 0 ? this.composer.limbs.leftLeg.end : this.composer.limbs.rightLeg.end;
      contactPointFromAnkle(this.world.position[ankle], this.world.rotation[ankle], f.lockedPivot, geo, _c);
      // Only meaningful when the leg is IK driven.
      const w = this.state.ikWeight[i === 0 ? 'leftLeg' : 'rightLeg'];
      f.slip = w > 0.999 ? _c.distanceTo(f.lockedContact) : 0;
      f.maxSlipThisStance = Math.max(f.maxSlipThisStance, f.slip);
      this.diagnostics.slip[i] = f.slip;
      maxNow = Math.max(maxNow, f.slip);
    }
    this.slipWindow.push(maxNow);
    if (this.slipWindow.length > 240) this.slipWindow.shift();
    this.diagnostics.maxSlip = Math.max(...this.slipWindow);
    this.diagnostics.peakSlip = Math.max(this.diagnostics.peakSlip, maxNow);
  }

  // ---------------------------------------------------------------------------
  // High-level API (level 3). None of these touch bones.
  // ---------------------------------------------------------------------------

  /** Desired planar velocity in world space (m/s). */
  setDesiredVelocity(v: Readonly<Vec3>): this {
    this.intent.desiredVelocity.set(v.x, 0, v.z);
    this.intent.moveTarget = null;
    return this;
  }

  /** Desired speed along the current movement direction. */
  setDesiredSpeed(speed: number): this {
    const d = this.intent.desiredVelocity;
    const len = d.length();
    if (len > 1e-6) d.scale(speed / len);
    else d.set(Math.sin(this.state.root.yaw) * speed, 0, Math.cos(this.state.root.yaw) * speed);
    this.intent.moveTarget = null;
    return this;
  }

  /** Movement direction as a world yaw (radians), keeping the speed. */
  setMovementDirection(yaw: number): this {
    const s = this.intent.desiredVelocity.length();
    this.intent.desiredVelocity.set(Math.sin(yaw) * s, 0, Math.cos(yaw) * s);
    this.intent.moveTarget = null;
    return this;
  }

  /** Face a fixed yaw (strafe/back-step), or null to face the travel direction. */
  setFacing(yaw: number | null): this {
    this.intent.facingYaw = yaw;
    return this;
  }

  moveTo(target: Readonly<Vec3>, speed = 1.2, finalFacing: number | null = null): this {
    this.intent.moveTarget = new Vec3(target.x, 0, target.z);
    this.intent.moveSpeed = speed;
    this.intent.moveTargetRadius = 0.15;
    this.intent.facingYaw = finalFacing;
    this.intent.desiredVelocity.set(0, 0, 0);
    return this;
  }

  setStyle(style: Partial<StyleParams>): this {
    Object.assign(this.style, style);
    return this;
  }

  lookAt(target: Readonly<Vec3> | null): this {
    if (!target) this.intent.lookTarget = null;
    else if (this.intent.lookTarget) this.intent.lookTarget.copy(target);
    else this.intent.lookTarget = new Vec3().copy(target);
    return this;
  }

  /** User IK influence per limb (0 = FK, 1 = IK where a goal exists). */
  setIKWeight(limb: LimbId | EffectorId, weight: number): this {
    const id: LimbId = limb === 'leftHand' ? 'leftArm' : limb === 'rightHand' ? 'rightArm' : limb === 'leftFoot' ? 'leftLeg' : limb === 'rightFoot' ? 'rightLeg' : limb;
    this.intent.ikInfluence[id] = clamp01(weight);
    return this;
  }

  atom(id: string): MotionAtom {
    const a = this.atoms.find((x) => x.id === id);
    if (!a) throw new Error(`unknown atom ${id}`);
    return a;
  }

  setAtomWeight(id: string, weight: number): this {
    this.atom(id).weight = Math.max(0, weight);
    return this;
  }

  setAtomEnabled(id: string, enabled: boolean): this {
    this.atom(id).enabled = enabled;
    return this;
  }

  setAtomParam(id: string, key: string, value: number): this {
    this.atom(id).setParam(key, value);
    return this;
  }

  /** Reach for a world target with a hand (FK→IK), or release (IK→FK). */
  reach(hand: 'leftHand' | 'rightHand', target: Readonly<Vec3> | null, duration = 0.8): this {
    const g = this.intent.reach[hand];
    if (target) {
      g.target.copy(target);
      g.active = true;
      g.duration = duration;
    } else g.active = false;
    return this;
  }

  /** Persistently anchor an effector at a world point, or release it. */
  anchor(effector: EffectorId, target: Readonly<Vec3> | null): this {
    this.intent.anchors[effector] = target ? new Vec3().copy(target) : null;
    return this;
  }

  sit(seat: Seat): this {
    this.intent.sitRequest = seat;
    return this;
  }

  standUp(): this {
    this.intent.standRequest = true;
    return this;
  }

  jump(): this {
    this.intent.jumpRequest = 1;
    return this;
  }

  /** Apply a horizontal velocity impulse (m/s) to the body. */
  push(dv: Readonly<Vec3>): this {
    this.intent.pendingImpulse.add(dv);
    return this;
  }

  resetSlipStats(): void {
    this.slipWindow = [];
    this.diagnostics.maxSlip = 0;
    this.diagnostics.peakSlip = 0;
  }
}
