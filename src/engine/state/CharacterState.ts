import { Vec3 } from '../math/Vec3';
import type { EffectorId, LimbId } from '../rig/HumanoidBones';
import { FootState } from '../locomotion/FootState';
import { createGaitParams, type GaitParams } from '../locomotion/GaitModel';
import { RootMotion } from '../locomotion/RootMotion';

/** Physical configuration. Values genuinely used by the procedural model. */
export interface PhysicsConfig {
  gravity: number;
  massKg: number;
  /** Stiffness (Hz) of secondary spring-dampers. */
  secondaryFrequency: number;
  /** Damping ratio of secondary spring-dampers. */
  secondaryDamping: number;
  /** Gain of the closed-loop COM-over-support correction. */
  balanceGain: number;
  /** Capture-point margin (m) beyond the support region that triggers a step. */
  balanceStepMargin: number;
}

export function defaultPhysicsConfig(massKg = 70): PhysicsConfig {
  return {
    gravity: 9.81,
    massKg,
    secondaryFrequency: 2.2,
    secondaryDamping: 0.55,
    balanceGain: 1,
    balanceStepMargin: 0.03,
  };
}

/** Locomotion parameters exposed to the user (multiplied with style). */
export interface LocomotionSettings {
  /** Multiplier on acceleration/deceleration limits. */
  responsiveness: number;
  /** >1 = longer strides at the same speed (lower cadence). */
  strideScale: number;
  /** Multiplier on cadence. */
  cadenceScale: number;
  /** 'auto' picks walk/run by speed; otherwise forced. */
  gaitMode: 'auto' | 'walk' | 'run';
  /** Speed (m/s) where auto mode switches walk -> run (hysteresis applied). */
  runThreshold: number;
}

export function defaultLocomotionSettings(): LocomotionSettings {
  return { responsiveness: 1, strideScale: 1, cadenceScale: 1, gaitMode: 'auto', runThreshold: 2.1 };
}

export class LocomotionState {
  /** Global gait phase in [0, 1). Left foot offset 0, right foot offset 0.5. */
  phase = 0;
  readonly gait: GaitParams = createGaitParams();
  runBlend = 0;
  /** Smoothed 0..1 amount of active gait (scales rhythmic motion). */
  activity = 0;
  /** True while the phase clock runs. */
  engaged = false;
  /** Time spent preparing the first step (weight shift before lift-off). */
  initiation = 0;
  /** Requests from other behaviors to suspend stepping (e.g. sitting). */
  holdStepping = false;
  /** Foot roll amplitude scale; fades out when standing. */
  rollScale = 0;
  /** Lateral foot to load first when initiating gait. */
  readonly feet: [FootState, FootState] = [new FootState('left'), new FootState('right')];
  /** Balance-triggered step request (set by the balance atom). */
  balanceStepRequest = false;
  /** Weight distribution bias used when idle (-1 right .. +1 left). */
  idleWeightBias = 0;
  stepsTaken = 0;
  /** True when no foot is in contact. */
  airborne = false;

  get left(): FootState {
    return this.feet[0];
  }

  get right(): FootState {
    return this.feet[1];
  }
}

export interface ReachGoal {
  active: boolean;
  target: Vec3;
  /** Seconds to reach the target. */
  duration: number;
}

export interface Seat {
  id: string;
  /** Seat surface centre (top), world. */
  position: Vec3;
  /** Yaw the sitter faces. */
  facingYaw: number;
  height: number;
  depth: number;
}

/** High-level commands (level 3). Never touches bones. */
export class Intent {
  readonly desiredVelocity = new Vec3();
  /** Desired facing yaw (null = face travel direction). */
  facingYaw: number | null = null;
  moveTarget: Vec3 | null = null;
  /** Arrival radius for moveTarget. */
  moveTargetRadius = 0.15;
  moveSpeed = 1.2;
  lookTarget: Vec3 | null = null;
  readonly reach: Record<'leftHand' | 'rightHand', ReachGoal> = {
    leftHand: { active: false, target: new Vec3(0.3, 1.1, 0.5), duration: 0.8 },
    rightHand: { active: false, target: new Vec3(-0.3, 1.1, 0.5), duration: 0.8 },
  };
  readonly anchors: Record<EffectorId, Vec3 | null> = { leftHand: null, rightHand: null, leftFoot: null, rightFoot: null };
  /** User IK influence per limb (multiplies behavior-requested influence). */
  readonly ikInfluence: Record<LimbId, number> = { leftLeg: 1, rightLeg: 1, leftArm: 1, rightArm: 1 };
  sitRequest: Seat | null = null;
  standRequest = false;
  jumpRequest = 0;
  readonly pendingImpulse = new Vec3();
}

export class BodyState {
  readonly com = new Vec3();
  readonly comVelocity = new Vec3();
  readonly capturePoint = new Vec3();
  readonly supportCenter = new Vec3();
  /** Convex support polygon (XZ, y = ground). */
  readonly supportPolygon: Vec3[] = [];
  /** Signed distance of COM projection to the support polygon edge (+ inside). */
  balanceMargin = 0;
  captureMargin = 0;
  readonly pelvisWorld = new Vec3();
  readonly pelvisVelocity = new Vec3();
  readonly pelvisAcceleration = new Vec3();
  /** Lazily accumulated exertion 0..1 (drives breathing). */
  exertion = 0;
  initialized = false;
}

export type BehaviorMode = 'locomotion' | 'sitting' | 'jumping';

export class CharacterState {
  time = 0;
  tick = 0;
  readonly root = new RootMotion();
  readonly locomotion = new LocomotionState();
  readonly body = new BodyState();
  mode: BehaviorMode = 'locomotion';
  /** Effectors currently under a hard anchor (diagnostics). */
  readonly anchored: Record<EffectorId, boolean> = { leftHand: false, rightHand: false, leftFoot: false, rightFoot: false };
  /** Resolved IK influence per limb after the last solve (inspector). */
  readonly ikWeight: Record<LimbId, number> = { leftLeg: 0, rightLeg: 0, leftArm: 0, rightArm: 0 };
  /** Expression channel values (blink, etc). */
  readonly expressions: Record<string, number> = {};
  /** Grip request per hand 0..1 (written by interaction atoms). */
  readonly grip: Record<'leftHand' | 'rightHand', number> = { leftHand: 0, rightHand: 0 };
  /** Incremented on large gaze shifts (blink trigger). */
  gazeShift = 0;
}
