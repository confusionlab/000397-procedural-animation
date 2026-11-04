/**
 * VRM 1.0 humanoid bone vocabulary (VRMC_vrm-1.0, humanoid.md).
 *
 * This is the canonical semantic naming used by the whole engine. The table
 * lists, per bone, the *expected* humanoid parent from the specification and
 * whether the bone is required. When an optional parent is absent the bone
 * attaches to the nearest present ancestor in the expected chain (e.g. a rig
 * without `leftShoulder` and `upperChest` parents `leftUpperArm` to `chest`).
 */

export const HUMAN_BONE_NAMES = [
  // Torso
  'hips', 'spine', 'chest', 'upperChest', 'neck',
  // Head
  'head', 'leftEye', 'rightEye', 'jaw',
  // Legs
  'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'leftToes',
  'rightUpperLeg', 'rightLowerLeg', 'rightFoot', 'rightToes',
  // Arms
  'leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand',
  'rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand',
  // Left fingers
  'leftThumbMetacarpal', 'leftThumbProximal', 'leftThumbDistal',
  'leftIndexProximal', 'leftIndexIntermediate', 'leftIndexDistal',
  'leftMiddleProximal', 'leftMiddleIntermediate', 'leftMiddleDistal',
  'leftRingProximal', 'leftRingIntermediate', 'leftRingDistal',
  'leftLittleProximal', 'leftLittleIntermediate', 'leftLittleDistal',
  // Right fingers
  'rightThumbMetacarpal', 'rightThumbProximal', 'rightThumbDistal',
  'rightIndexProximal', 'rightIndexIntermediate', 'rightIndexDistal',
  'rightMiddleProximal', 'rightMiddleIntermediate', 'rightMiddleDistal',
  'rightRingProximal', 'rightRingIntermediate', 'rightRingDistal',
  'rightLittleProximal', 'rightLittleIntermediate', 'rightLittleDistal',
] as const;

export type HumanBoneName = (typeof HUMAN_BONE_NAMES)[number];

/** Coarse anatomical regions used for masking, claims and the inspector. */
export type BodyRegion =
  | 'root'
  | 'pelvis'
  | 'spine'
  | 'neck'
  | 'head'
  | 'eyes'
  | 'face'
  | 'leftArm'
  | 'rightArm'
  | 'leftHand'
  | 'rightHand'
  | 'leftLeg'
  | 'rightLeg';

export const BODY_REGIONS: readonly BodyRegion[] = [
  'root', 'pelvis', 'spine', 'neck', 'head', 'eyes', 'face',
  'leftArm', 'rightArm', 'leftHand', 'rightHand', 'leftLeg', 'rightLeg',
];

export interface HumanBoneSpec {
  readonly name: HumanBoneName;
  /** Expected parent per the VRM 1.0 specification. */
  readonly parent: HumanBoneName | null;
  readonly required: boolean;
  readonly region: BodyRegion;
  /** Other bones that must be present if this bone is present. */
  readonly requires?: readonly HumanBoneName[];
}

const R = true;
const O = false;

function finger(side: 'left' | 'right'): HumanBoneSpec[] {
  const region: BodyRegion = side === 'left' ? 'leftHand' : 'rightHand';
  const hand = `${side}Hand` as HumanBoneName;
  const out: HumanBoneSpec[] = [];
  const n = (s: string) => `${side}${s}` as HumanBoneName;
  out.push({ name: n('ThumbMetacarpal'), parent: hand, required: O, region });
  out.push({ name: n('ThumbProximal'), parent: n('ThumbMetacarpal'), required: O, region });
  out.push({ name: n('ThumbDistal'), parent: n('ThumbProximal'), required: O, region });
  for (const f of ['Index', 'Middle', 'Ring', 'Little']) {
    out.push({ name: n(`${f}Proximal`), parent: hand, required: O, region });
    out.push({ name: n(`${f}Intermediate`), parent: n(`${f}Proximal`), required: O, region });
    out.push({ name: n(`${f}Distal`), parent: n(`${f}Intermediate`), required: O, region });
  }
  return out;
}

function limbs(side: 'left' | 'right'): HumanBoneSpec[] {
  const n = (s: string) => `${side}${s}` as HumanBoneName;
  const leg: BodyRegion = side === 'left' ? 'leftLeg' : 'rightLeg';
  const arm: BodyRegion = side === 'left' ? 'leftArm' : 'rightArm';
  return [
    { name: n('UpperLeg'), parent: 'hips', required: R, region: leg },
    { name: n('LowerLeg'), parent: n('UpperLeg'), required: R, region: leg },
    { name: n('Foot'), parent: n('LowerLeg'), required: R, region: leg },
    { name: n('Toes'), parent: n('Foot'), required: O, region: leg },
    { name: n('Shoulder'), parent: 'upperChest', required: O, region: arm },
    { name: n('UpperArm'), parent: n('Shoulder'), required: R, region: arm },
    { name: n('LowerArm'), parent: n('UpperArm'), required: R, region: arm },
    { name: n('Hand'), parent: n('LowerArm'), required: R, region: arm },
  ];
}

export const HUMAN_BONE_SPECS: readonly HumanBoneSpec[] = [
  { name: 'hips', parent: null, required: R, region: 'pelvis' },
  { name: 'spine', parent: 'hips', required: R, region: 'spine' },
  { name: 'chest', parent: 'spine', required: O, region: 'spine' },
  // VRM 1.0: upperChest may only be present when chest is present.
  { name: 'upperChest', parent: 'chest', required: O, region: 'spine', requires: ['chest'] },
  { name: 'neck', parent: 'upperChest', required: O, region: 'neck' },
  { name: 'head', parent: 'neck', required: R, region: 'head' },
  { name: 'leftEye', parent: 'head', required: O, region: 'eyes' },
  { name: 'rightEye', parent: 'head', required: O, region: 'eyes' },
  { name: 'jaw', parent: 'head', required: O, region: 'face' },
  ...limbs('left'),
  ...limbs('right'),
  ...finger('left'),
  ...finger('right'),
];

export const HUMAN_BONE_SPEC: Readonly<Record<HumanBoneName, HumanBoneSpec>> = Object.fromEntries(
  HUMAN_BONE_SPECS.map((s) => [s.name, s]),
) as Record<HumanBoneName, HumanBoneSpec>;

export const REQUIRED_HUMAN_BONES: readonly HumanBoneName[] = HUMAN_BONE_SPECS.filter((s) => s.required).map((s) => s.name);

export type Side = 'left' | 'right';
export type LimbId = 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg';
export type EffectorId = 'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot';
export const LIMB_IDS: readonly LimbId[] = ['leftLeg', 'rightLeg', 'leftArm', 'rightArm'];
export const EFFECTOR_IDS: readonly EffectorId[] = ['leftFoot', 'rightFoot', 'leftHand', 'rightHand'];

export const EFFECTOR_TO_LIMB: Readonly<Record<EffectorId, LimbId>> = {
  leftFoot: 'leftLeg',
  rightFoot: 'rightLeg',
  leftHand: 'leftArm',
  rightHand: 'rightArm',
};

export interface LimbChain {
  readonly id: LimbId;
  readonly effector: EffectorId;
  readonly side: Side;
  readonly upper: HumanBoneName;
  readonly lower: HumanBoneName;
  readonly end: HumanBoneName;
}

export const LIMB_CHAINS: Readonly<Record<LimbId, LimbChain>> = {
  leftLeg: { id: 'leftLeg', effector: 'leftFoot', side: 'left', upper: 'leftUpperLeg', lower: 'leftLowerLeg', end: 'leftFoot' },
  rightLeg: { id: 'rightLeg', effector: 'rightFoot', side: 'right', upper: 'rightUpperLeg', lower: 'rightLowerLeg', end: 'rightFoot' },
  leftArm: { id: 'leftArm', effector: 'leftHand', side: 'left', upper: 'leftUpperArm', lower: 'leftLowerArm', end: 'leftHand' },
  rightArm: { id: 'rightArm', effector: 'rightHand', side: 'right', upper: 'rightUpperArm', lower: 'rightLowerArm', end: 'rightHand' },
};

/** Mirror a left/right bone name. Central bones map to themselves. */
export function mirrorBoneName(name: HumanBoneName): HumanBoneName {
  if (name.startsWith('left')) return ('right' + name.slice(4)) as HumanBoneName;
  if (name.startsWith('right')) return ('left' + name.slice(5)) as HumanBoneName;
  return name;
}

export function sideSign(side: Side): number {
  return side === 'left' ? 1 : -1;
}
