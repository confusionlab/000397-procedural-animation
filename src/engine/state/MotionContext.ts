import type { HumanoidSkeleton } from '../rig/Skeleton';
import type { WorldPose } from '../skeleton/Pose';
import type { JointLimitTable } from '../skeleton/JointLimits';
import type { MotionParams, StyleParams } from '../motion/parameters/Style';
import type { Terrain } from '../physics/Terrain';
import type { CharacterState, Intent, LocomotionSettings, PhysicsConfig } from './CharacterState';
import type { RootMotionLimits } from '../locomotion/RootMotion';

/** Everything an atom or behavior may read during a simulation tick. */
export interface MotionContext {
  readonly skeleton: HumanoidSkeleton;
  readonly state: CharacterState;
  readonly intent: Intent;
  readonly style: StyleParams;
  readonly params: MotionParams;
  readonly physics: PhysicsConfig;
  readonly locomotionSettings: LocomotionSettings;
  readonly rootLimits: RootMotionLimits;
  readonly terrain: Terrain;
  readonly limits: JointLimitTable;
  /** Final world pose of the previous tick (read-only feedback). */
  readonly lastWorld: WorldPose;
  readonly dt: number;
  readonly time: number;
  /** Per-character deterministic seed. */
  readonly seed: number;
}
