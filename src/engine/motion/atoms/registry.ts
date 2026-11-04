import type { SitBehavior } from '../behaviors/SitBehavior';
import type { JumpBehavior } from '../behaviors/JumpBehavior';
import type { MotionAtom } from './MotionAtom';
import { StepPlacementAtom } from './locomotion/StepPlacementAtom';
import { FootRollAtom } from './locomotion/FootRollAtom';
import { SwingTrajectoryAtom } from './locomotion/SwingTrajectoryAtom';
import { FootContactAtom } from './locomotion/FootContactAtom';
import { LegFKAtom } from './locomotion/LegFKAtom';
import { PelvisVerticalAtom } from './locomotion/PelvisVerticalAtom';
import { WeightShiftAtom } from './locomotion/WeightShiftAtom';
import { PelvisRotationAtom } from './locomotion/PelvisRotationAtom';
import { TorsoCounterRotationAtom } from './locomotion/TorsoCounterRotationAtom';
import { ArmSwingAtom } from './locomotion/ArmSwingAtom';
import { HeadStabilizationAtom } from './locomotion/HeadStabilizationAtom';
import { UprightPostureAtom } from './posture/UprightPostureAtom';
import { LeanAtom } from './posture/LeanAtom';
import { TorsoRotationAtom } from './posture/TorsoRotationAtom';
import { HeadOrientationAtom } from './posture/HeadOrientationAtom';
import { BalanceCorrectionAtom } from './posture/BalanceCorrectionAtom';
import { BreathingAtom } from './secondary/BreathingAtom';
import { IdleSwayAtom } from './secondary/IdleSwayAtom';
import { InertialResponseAtom } from './secondary/InertialResponseAtom';
import { FollowThroughAtom } from './secondary/FollowThroughAtom';
import { BlinkAtom } from './secondary/BlinkAtom';
import { HandPoseAtom } from './secondary/HandPoseAtom';
import { GazeAtom } from './interaction/GazeAtom';
import { ReachAtom } from './interaction/ReachAtom';
import { HandAnchorAtom } from './interaction/HandAnchorAtom';
import { FootAnchorAtom } from './interaction/FootAnchorAtom';
import { SeatAtom } from './behavior/SeatAtom';
import { JumpAtom } from './behavior/JumpAtom';

/**
 * Default atom library in evaluation order. The order matters only for the
 * planning stage (planners refine shared state in sequence): step placement
 * → foot roll → behavior foot overrides → swing / contact poses. Evaluation
 * order is irrelevant to the result because composition is centralized.
 */
export function createDefaultAtoms(behaviors: { sit: SitBehavior; jump: JumpBehavior }): MotionAtom[] {
  return [
    // Locomotion
    new StepPlacementAtom(),
    new FootRollAtom(),
    new JumpAtom(behaviors.jump),
    new FootAnchorAtom('leftFoot'),
    new FootAnchorAtom('rightFoot'),
    new SwingTrajectoryAtom(),
    new FootContactAtom(),
    new LegFKAtom(),
    new PelvisVerticalAtom(),
    new WeightShiftAtom(),
    new PelvisRotationAtom(),
    new TorsoCounterRotationAtom(),
    new ArmSwingAtom(),
    new HeadStabilizationAtom(),
    // Posture
    new UprightPostureAtom(),
    new LeanAtom(),
    new TorsoRotationAtom(),
    new HeadOrientationAtom(),
    new BalanceCorrectionAtom(),
    // Secondary
    new BreathingAtom(),
    new IdleSwayAtom(),
    new InertialResponseAtom(),
    new FollowThroughAtom(),
    new BlinkAtom(),
    new HandPoseAtom(),
    // Interaction
    new GazeAtom(),
    new ReachAtom('leftHand'),
    new ReachAtom('rightHand'),
    new HandAnchorAtom('leftHand'),
    new HandAnchorAtom('rightHand'),
    // Behavior realization
    new SeatAtom(behaviors.sit),
  ];
}
