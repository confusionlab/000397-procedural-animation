import type { Quaternion, Vector3 } from 'three';
import type { LocomotionCoordinator } from '../locomotion/LocomotionCoordinator';
import type { MotionParameters, Style } from './parameters';
import type { HumanBoneName } from '../rig/semantics';
import type { Limb, RigAdapter } from '../rig/RigAdapter';

export type Region = 'root' | 'pelvis' | 'legs' | 'torso' | 'arms' | 'head';
export const PRIORITY = { decorative: 10, secondary: 20, movement: 40, balance: 70, contact: 100 } as const;
export interface JointGoal { bone: HumanBoneName; rotation: Quaternion; weight: number; priority: number; mode: 'additive' | 'preference'; }
export interface LimbGoal { limb: Limb; position: Vector3; orientation?: Quaternion; pole?: Vector3; weight: number; priority: number; hard: boolean; }
export interface MotionContribution { joints: JointGoal[]; limbs: LimbGoal[]; pelvis: Vector3; pelvisWeight: number; }
export interface MotionContext {
  rig: RigAdapter; gait: LocomotionCoordinator; style: Style; parameters: MotionParameters;
  gaze: Vector3 | null; balanceOffset: Vector3; time: number;
}
export interface MotionAtom {
  readonly id: string; readonly label: string; readonly responsibility: string;
  readonly regions: readonly Region[]; readonly output: string; readonly priority: number;
  readonly coordinated: boolean;
  enabled: boolean; weight: number;
  initialize(context: MotionContext): void;
  evaluate(context: MotionContext, dt: number): MotionContribution;
  reset(): void;
}
