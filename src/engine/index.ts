/**
 * Atomic Procedural Human Animation Engine — public API.
 * Rendering-agnostic: no dependency on Three.js.
 */
export * from './math';
export * from './rig/HumanoidBones';
export * from './rig/Skeleton';
export * from './rig/Mannequin';
export * from './skeleton/Pose';
export * from './skeleton/FK';
export * from './skeleton/JointLimits';
export * from './ik/TwoBoneIK';
export * from './ik/LimbSolver';
export * from './retargeting/RigAdapter';
export * from './physics/MassModel';
export * from './physics/Support';
export * from './physics/Terrain';
export * from './locomotion/FootState';
export * from './locomotion/GaitModel';
export * from './locomotion/RootMotion';
export * from './state/CharacterState';
export type { MotionContext } from './state/MotionContext';
export * from './motion/parameters/Style';
export * from './motion/composition/Priority';
export * from './motion/composition/Contribution';
export * from './motion/composition/Composer';
export * from './motion/atoms/MotionAtom';
export * from './motion/behaviors/Behavior';
export * from './motion/behaviors/LocomotionBehavior';
export * from './motion/behaviors/SitBehavior';
export * from './motion/behaviors/JumpBehavior';
export { createDefaultAtoms } from './motion/atoms/registry';
export * from './Character';
export * from './World';
