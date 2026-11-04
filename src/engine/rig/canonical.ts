import { Bone, Group } from 'three';
import { CalibratedRig } from './RigAdapter';
import type { HumanBoneName } from './semantics';

export interface Proportions { scale?: number; leg?: number; arm?: number; shoulderWidth?: number; }

export function createCanonicalRig(proportions: Proportions = {}): CalibratedRig {
  const scale = proportions.scale ?? 1;
  const leg = (proportions.leg ?? 1) * scale;
  const arm = (proportions.arm ?? 1) * scale;
  const shoulderWidth = (proportions.shoulderWidth ?? 1) * scale;
  const root = new Group();
  root.name = 'characterMotionRoot';
  const bones: Partial<Record<HumanBoneName, Bone>> = {};
  const add = (name: HumanBoneName, parent: HumanBoneName | null, x: number, y: number, z: number): void => {
    const bone = new Bone();
    bone.name = name;
    bone.position.set(x, y, z);
    (parent ? bones[parent]! : root).add(bone);
    bones[name] = bone;
  };
  add('hips', null, 0, 0.895 * leg + 0.085 * scale, 0);
  add('spine', 'hips', 0, 0.13 * scale, 0);
  add('chest', 'spine', 0, 0.14 * scale, 0);
  add('upperChest', 'chest', 0, 0.13 * scale, 0);
  add('neck', 'upperChest', 0, 0.10 * scale, 0);
  add('head', 'neck', 0, 0.09 * scale, 0);
  add('leftEye', 'head', 0.043 * scale, 0.065 * scale, 0.078 * scale);
  add('rightEye', 'head', -0.043 * scale, 0.065 * scale, 0.078 * scale);
  add('jaw', 'head', 0, -0.015 * scale, 0.045 * scale);
  for (const side of ['left', 'right'] as const) {
    const sign = side === 'left' ? 1 : -1;
    add(`${side}UpperLeg`, 'hips', sign * 0.10 * scale, -0.035 * leg, 0);
    add(`${side}LowerLeg`, `${side}UpperLeg`, 0, -0.43 * leg, 0);
    add(`${side}Foot`, `${side}LowerLeg`, 0, -0.43 * leg, 0);
    add(`${side}Toes`, `${side}Foot`, 0, -0.04 * scale, 0.13 * scale);
    add(`${side}Shoulder`, 'upperChest', sign * 0.09 * shoulderWidth, 0.025 * scale, 0);
    add(`${side}UpperArm`, `${side}Shoulder`, sign * 0.135 * shoulderWidth, -0.025 * scale, 0);
    add(`${side}LowerArm`, `${side}UpperArm`, 0, -0.285 * arm, 0);
    add(`${side}Hand`, `${side}LowerArm`, 0, -0.25 * arm, 0);
    const fingers = ['Thumb', 'Index', 'Middle', 'Ring', 'Little'] as const;
    fingers.forEach((finger, index) => {
      const segments = finger === 'Thumb' ? ['Metacarpal', 'Proximal', 'Distal'] as const : ['Proximal', 'Intermediate', 'Distal'] as const;
      let parent: HumanBoneName = `${side}Hand`;
      segments.forEach((segment, segmentIndex) => {
        const name = `${side}${finger}${segment}` as HumanBoneName;
        add(name, parent, segmentIndex === 0 ? sign * (index - 2) * 0.014 * scale : 0, -(segmentIndex === 0 ? 0.055 : 0.025) * arm, finger === 'Thumb' ? 0.02 * scale : 0);
        parent = name;
      });
    });
  }
  return new CalibratedRig(root, bones);
}
