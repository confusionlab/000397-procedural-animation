import { Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import {
  BONE_PARENT,
  HUMAN_BONES,
  REQUIRED_BONES,
  validateHumanoid,
  type HumanBoneName,
} from '../src/engine/rig/semantics';

const EXPECTED_PARENTS = {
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
} as const;

const EXPECTED_REQUIRED = [
  'hips', 'spine', 'head',
  'leftUpperLeg', 'leftLowerLeg', 'leftFoot',
  'rightUpperLeg', 'rightLowerLeg', 'rightFoot',
  'leftUpperArm', 'leftLowerArm', 'leftHand',
  'rightUpperArm', 'rightLowerArm', 'rightHand',
] as const;

type Mapping = Partial<Record<HumanBoneName, Object3D>>;

function createRig(names: readonly HumanBoneName[] = EXPECTED_REQUIRED): Mapping {
  const mapping: Mapping = {};
  for (const bone of names) {
    const object = new Object3D();
    object.name = bone;
    mapping[bone] = object;
  }
  for (const bone of names) {
    let parent: HumanBoneName | null = EXPECTED_PARENTS[bone];
    while (parent !== null && !mapping[parent]) parent = EXPECTED_PARENTS[parent];
    if (parent !== null) mapping[parent]!.add(mapping[bone]!);
  }
  return mapping;
}

describe('VRM 1.0 humanoid bone definitions', () => {
  it('exports exactly the 55 official bone names, including all 30 fingers', () => {
    expect(HUMAN_BONES).toHaveLength(55);
    expect(new Set(HUMAN_BONES).size).toBe(55);
    expect([...HUMAN_BONES].sort()).toEqual(Object.keys(EXPECTED_PARENTS).sort());
    expect(HUMAN_BONES.filter((bone) => /Thumb|Index|Middle|Ring|Little/.test(bone))).toHaveLength(30);
  });

  it('marks exactly the 15 required bones and leaves all others optional', () => {
    expect([...REQUIRED_BONES].sort()).toEqual([...EXPECTED_REQUIRED].sort());
  });

  it('defines the official immediate semantic parent for every bone', () => {
    expect(BONE_PARENT).toEqual(EXPECTED_PARENTS);
  });
});

describe('validateHumanoid', () => {
  it('accepts a rig containing only required bones', () => {
    expect(validateHumanoid(createRig())).toEqual([]);
  });

  it('accepts a complete rig, including every optional bone and finger', () => {
    expect(validateHumanoid(createRig(HUMAN_BONES))).toEqual([]);
  });

  it('reports every missing required bone on an empty mapping', () => {
    expect(validateHumanoid({})).toEqual(
      EXPECTED_REQUIRED.map((bone) => `Missing required bone: ${bone}`),
    );
  });

  it.each(EXPECTED_REQUIRED)('reports missing required %s', (bone) => {
    const mapping = createRig();
    delete mapping[bone];
    expect(validateHumanoid(mapping)).toContain(`Missing required bone: ${bone}`);
  });

  it('accepts arbitrary non-humanoid ancestors above hips', () => {
    const mapping = createRig();
    const root = new Object3D();
    const armature = new Object3D();
    root.add(armature);
    armature.add(mapping.hips!);
    expect(validateHumanoid(mapping)).toEqual([]);
  });

  it('accepts multiple intervening non-humanoid nodes at every semantic edge', () => {
    const mapping = createRig(HUMAN_BONES);
    for (const bone of HUMAN_BONES) {
      const object = mapping[bone]!;
      const parent = object.parent;
      if (!parent) continue;
      const firstHelper = new Object3D();
      const secondHelper = new Object3D();
      parent.add(firstHelper);
      firstHelper.add(secondHelper);
      secondHelper.add(object);
    }
    expect(validateHumanoid(mapping)).toEqual([]);
  });

  const torsoVariants: HumanBoneName[][] = [[], ['chest'], ['chest', 'upperChest']];
  const fallbackCases = torsoVariants.flatMap((torso) =>
    [false, true].flatMap((neck) =>
      [false, true].flatMap((leftShoulder) =>
        [false, true].map((rightShoulder) => ({
          torso,
          neck,
          leftShoulder,
          rightShoulder,
        })),
      ),
    ),
  );

  it.each(fallbackCases)('accepts optional-parent fallback: %j', (variant) => {
    const optional: HumanBoneName[] = [...variant.torso];
    if (variant.neck) optional.push('neck');
    if (variant.leftShoulder) optional.push('leftShoulder');
    if (variant.rightShoulder) optional.push('rightShoulder');
    expect(validateHumanoid(createRig([...EXPECTED_REQUIRED, ...optional]))).toEqual([]);
  });

  it('rejects upperChest without a mapped chest, even if a chest object exists', () => {
    const mapping = createRig(HUMAN_BONES);
    delete mapping.chest;
    expect(validateHumanoid(mapping)).toContain('Bone upperChest requires parent bone chest');
  });

  const fingerDependencies = HUMAN_BONES.filter((bone) => {
    const parent = EXPECTED_PARENTS[bone];
    return /Thumb|Index|Middle|Ring|Little/.test(bone) && parent !== 'leftHand' && parent !== 'rightHand';
  });

  it.each(fingerDependencies)('requires the immediate phalanx parent of %s', (bone) => {
    const mapping = createRig(HUMAN_BONES);
    const parent = EXPECTED_PARENTS[bone]!;
    delete mapping[parent];
    expect(validateHumanoid(mapping)).toContain(`Bone ${bone} requires parent bone ${parent}`);
  });

  const fingerRoots = HUMAN_BONES.filter((bone) =>
    /ThumbMetacarpal|(?:Index|Middle|Ring|Little)Proximal/.test(bone),
  );

  it.each(fingerRoots)('allows %s without its optional descendants', (bone) => {
    expect(validateHumanoid(createRig([...EXPECTED_REQUIRED, bone]))).toEqual([]);
  });

  it('rejects two semantic bones sharing the same Object3D', () => {
    const mapping = createRig();
    const sharedEye = new Object3D();
    mapping.head!.add(sharedEye);
    mapping.leftEye = sharedEye;
    mapping.rightEye = sharedEye;
    expect(validateHumanoid(mapping)).toContain('Duplicate object assigned to bones leftEye and rightEye');
  });

  it('does not confuse identical object names with duplicate objects', () => {
    const mapping = createRig(HUMAN_BONES);
    for (const object of Object.values(mapping)) object.name = 'same-name';
    expect(validateHumanoid(mapping)).toEqual([]);
  });

  const wrongHierarchy: [HumanBoneName, HumanBoneName][] = [
    ['spine', 'leftUpperLeg'],
    ['head', 'hips'],
    ['leftUpperArm', 'neck'],
    ['leftLowerArm', 'rightUpperArm'],
    ['leftFoot', 'hips'],
    ['leftEye', 'jaw'],
    ['leftIndexProximal', 'rightHand'],
    ['leftIndexDistal', 'leftIndexProximal'],
  ];

  it.each(wrongHierarchy)('rejects %s below wrong humanoid ancestor %s', (bone, wrongParent) => {
    const mapping = createRig(HUMAN_BONES);
    const helper = new Object3D();
    mapping[wrongParent]!.add(helper);
    helper.add(mapping[bone]!);
    expect(validateHumanoid(mapping)).toContain(
      `Bone ${bone} must have nearest humanoid ancestor ${EXPECTED_PARENTS[bone]}; found ${wrongParent}`,
    );
  });

  it('rejects a mapped parent on a different branch, not just an absent ancestor', () => {
    const mapping = createRig(HUMAN_BONES);
    mapping.spine!.add(mapping.head!);
    expect(validateHumanoid(mapping)).toContain(
      'Bone head must have nearest humanoid ancestor neck; found spine',
    );
  });

  it('rejects a disconnected humanoid subtree', () => {
    const mapping = createRig();
    new Object3D().add(mapping.leftUpperArm!);
    expect(validateHumanoid(mapping)).toContain(
      'Bone leftUpperArm must have nearest humanoid ancestor spine; found none',
    );
  });

  const invalidScales = (['x', 'y', 'z'] as const).flatMap((axis) =>
    [0, -1, Number.NaN, Number.POSITIVE_INFINITY].map((value) => ({ axis, value })),
  );

  it.each(invalidScales)('rejects invalid scale component %j', ({ axis, value }) => {
    const mapping = createRig();
    mapping.leftHand!.scale[axis] = value;
    expect(validateHumanoid(mapping)).toContain('Bone leftHand must have positive, finite scale components');
  });

  it('accepts positive non-unit scales and does not mutate the rig', () => {
    const mapping = createRig(HUMAN_BONES);
    mapping.leftHand!.scale.set(0.25, 2, 3);
    const before = Object.values(mapping).map((object) => ({
      object,
      parent: object.parent,
      children: [...object.children],
      scale: object.scale.toArray(),
    }));
    expect(validateHumanoid(mapping)).toEqual([]);
    for (const entry of before) {
      expect(entry.object.parent).toBe(entry.parent);
      expect(entry.object.children).toEqual(entry.children);
      expect(entry.object.scale.toArray()).toEqual(entry.scale);
    }
  });
});
