import type { Object3D } from 'three';

export const HUMAN_BONES = [
  'hips',
  'spine',
  'chest',
  'upperChest',
  'neck',
  'head',
  'leftEye',
  'rightEye',
  'jaw',
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'leftToes',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot',
  'rightToes',
  'leftShoulder',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightShoulder',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
  'leftThumbMetacarpal',
  'leftThumbProximal',
  'leftThumbDistal',
  'leftIndexProximal',
  'leftIndexIntermediate',
  'leftIndexDistal',
  'leftMiddleProximal',
  'leftMiddleIntermediate',
  'leftMiddleDistal',
  'leftRingProximal',
  'leftRingIntermediate',
  'leftRingDistal',
  'leftLittleProximal',
  'leftLittleIntermediate',
  'leftLittleDistal',
  'rightThumbMetacarpal',
  'rightThumbProximal',
  'rightThumbDistal',
  'rightIndexProximal',
  'rightIndexIntermediate',
  'rightIndexDistal',
  'rightMiddleProximal',
  'rightMiddleIntermediate',
  'rightMiddleDistal',
  'rightRingProximal',
  'rightRingIntermediate',
  'rightRingDistal',
  'rightLittleProximal',
  'rightLittleIntermediate',
  'rightLittleDistal',
] as const;

export type HumanBoneName = (typeof HUMAN_BONES)[number];

export const REQUIRED_BONES = [
  'hips',
  'spine',
  'head',
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
] as const satisfies readonly HumanBoneName[];

export const BONE_PARENT: Record<HumanBoneName, HumanBoneName | null> = {
  hips: null,
  spine: 'hips',
  chest: 'spine',
  upperChest: 'chest',
  neck: 'upperChest',
  head: 'neck',
  leftEye: 'head',
  rightEye: 'head',
  jaw: 'head',
  leftUpperLeg: 'hips',
  leftLowerLeg: 'leftUpperLeg',
  leftFoot: 'leftLowerLeg',
  leftToes: 'leftFoot',
  rightUpperLeg: 'hips',
  rightLowerLeg: 'rightUpperLeg',
  rightFoot: 'rightLowerLeg',
  rightToes: 'rightFoot',
  leftShoulder: 'upperChest',
  leftUpperArm: 'leftShoulder',
  leftLowerArm: 'leftUpperArm',
  leftHand: 'leftLowerArm',
  rightShoulder: 'upperChest',
  rightUpperArm: 'rightShoulder',
  rightLowerArm: 'rightUpperArm',
  rightHand: 'rightLowerArm',
  leftThumbMetacarpal: 'leftHand',
  leftThumbProximal: 'leftThumbMetacarpal',
  leftThumbDistal: 'leftThumbProximal',
  leftIndexProximal: 'leftHand',
  leftIndexIntermediate: 'leftIndexProximal',
  leftIndexDistal: 'leftIndexIntermediate',
  leftMiddleProximal: 'leftHand',
  leftMiddleIntermediate: 'leftMiddleProximal',
  leftMiddleDistal: 'leftMiddleIntermediate',
  leftRingProximal: 'leftHand',
  leftRingIntermediate: 'leftRingProximal',
  leftRingDistal: 'leftRingIntermediate',
  leftLittleProximal: 'leftHand',
  leftLittleIntermediate: 'leftLittleProximal',
  leftLittleDistal: 'leftLittleIntermediate',
  rightThumbMetacarpal: 'rightHand',
  rightThumbProximal: 'rightThumbMetacarpal',
  rightThumbDistal: 'rightThumbProximal',
  rightIndexProximal: 'rightHand',
  rightIndexIntermediate: 'rightIndexProximal',
  rightIndexDistal: 'rightIndexIntermediate',
  rightMiddleProximal: 'rightHand',
  rightMiddleIntermediate: 'rightMiddleProximal',
  rightMiddleDistal: 'rightMiddleIntermediate',
  rightRingProximal: 'rightHand',
  rightRingIntermediate: 'rightRingProximal',
  rightRingDistal: 'rightRingIntermediate',
  rightLittleProximal: 'rightHand',
  rightLittleIntermediate: 'rightLittleProximal',
  rightLittleDistal: 'rightLittleIntermediate',
};

const NEEDS_PARENT_BONES: readonly HumanBoneName[] = [
  'upperChest',
  'leftThumbProximal',
  'leftThumbDistal',
  'leftIndexIntermediate',
  'leftIndexDistal',
  'leftMiddleIntermediate',
  'leftMiddleDistal',
  'leftRingIntermediate',
  'leftRingDistal',
  'leftLittleIntermediate',
  'leftLittleDistal',
  'rightThumbProximal',
  'rightThumbDistal',
  'rightIndexIntermediate',
  'rightIndexDistal',
  'rightMiddleIntermediate',
  'rightMiddleDistal',
  'rightRingIntermediate',
  'rightRingDistal',
  'rightLittleIntermediate',
  'rightLittleDistal',
];

export function validateHumanoid(
  mapping: Partial<Record<HumanBoneName, Object3D>>,
): string[] {
  const errors: string[] = [];
  const objectBones = new Map<Object3D, HumanBoneName>();

  for (const bone of REQUIRED_BONES) {
    if (!mapping[bone]) errors.push(`Missing required bone: ${bone}`);
  }

  for (const bone of HUMAN_BONES) {
    const object = mapping[bone];
    if (!object) continue;

    const previousBone = objectBones.get(object);
    if (previousBone) {
      errors.push(`Duplicate object assigned to bones ${previousBone} and ${bone}`);
    } else {
      objectBones.set(object, bone);
    }

    if (!object.scale.toArray().every((scale) => Number.isFinite(scale) && scale > 0)) {
      errors.push(`Bone ${bone} must have positive, finite scale components`);
    }
  }

  for (const bone of NEEDS_PARENT_BONES) {
    const parent = BONE_PARENT[bone];
    if (mapping[bone] && parent !== null && !mapping[parent]) {
      errors.push(`Bone ${bone} requires parent bone ${parent}`);
    }
  }

  for (const bone of HUMAN_BONES) {
    const object = mapping[bone];
    if (!object) continue;

    let expectedParent = BONE_PARENT[bone];
    while (expectedParent !== null && !mapping[expectedParent]) {
      expectedParent = BONE_PARENT[expectedParent];
    }

    let ancestor = object.parent;
    while (ancestor !== null && !objectBones.has(ancestor)) {
      ancestor = ancestor.parent;
    }

    const actualParent = ancestor === null ? null : objectBones.get(ancestor)!;
    if (actualParent !== expectedParent) {
      errors.push(
        `Bone ${bone} must have nearest humanoid ancestor ${expectedParent ?? 'none'}; found ${actualParent ?? 'none'}`,
      );
    }
  }

  return errors;
}
