import { Group, Object3D, Quaternion, Vector3 } from 'three';
import type { HumanBoneName } from './semantics';
import { validateHumanoid } from './semantics';

export type Side = 'left' | 'right';
export type Limb = 'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot';
export const LIMBS: readonly Limb[] = ['leftHand', 'rightHand', 'leftFoot', 'rightFoot'];
export interface RestTransform { position: Vector3; rotation: Quaternion; }
export interface LimbChain {
  upper: Object3D;
  lower: Object3D;
  end: Object3D;
  upperLength: number;
  lowerLength: number;
  minFlexion: number;
  maxFlexion: number;
}

export interface FootGeometry { heel: number; toe: number; sole: number; }
export interface RigAdapter {
  readonly footGeometry?: FootGeometry;
  readonly motionRoot: Group;
  readonly bones: Partial<Record<HumanBoneName, Object3D>>;
  readonly rest: Map<HumanBoneName, RestTransform>;
  readonly hipHeight: number;
  readonly legLength: number;
  readonly hipWidth: number;
  readonly ankleHeight: number;
  readonly chains: Record<Limb, LimbChain>;
  bone(name: HumanBoneName): Object3D;
  resetPose(): void;
  updateWorld(): void;
}

export class CalibratedRig implements RigAdapter {
  readonly footGeometry: FootGeometry;
  readonly rest = new Map<HumanBoneName, RestTransform>();
  readonly chains: Record<Limb, LimbChain>;
  readonly hipHeight: number;
  readonly legLength: number;
  readonly hipWidth: number;
  readonly ankleHeight: number;

  constructor(readonly motionRoot: Group, readonly bones: Partial<Record<HumanBoneName, Object3D>>, footGeometry?: FootGeometry) {
    const errors = validateHumanoid(bones);
    if (errors.length) throw new Error(`Invalid humanoid: ${errors.join('; ')}`);
    motionRoot.updateWorldMatrix(true, true);
    for (const [name, bone] of Object.entries(bones)) {
      if (bone) this.rest.set(name as HumanBoneName, { position: bone.position.clone(), rotation: bone.quaternion.clone() });
    }
    const chain = (upper: HumanBoneName, lower: HumanBoneName, end: HumanBoneName, maxFlexion: number): LimbChain => {
      const upperBone = this.bone(upper), lowerBone = this.bone(lower), endBone = this.bone(end);
      return {
        upper: upperBone, lower: lowerBone, end: endBone,
        upperLength: upperBone.getWorldPosition(new Vector3()).distanceTo(lowerBone.getWorldPosition(new Vector3())),
        lowerLength: lowerBone.getWorldPosition(new Vector3()).distanceTo(endBone.getWorldPosition(new Vector3())),
        minFlexion: 0.035, maxFlexion,
      };
    };
    this.chains = {
      leftFoot: chain('leftUpperLeg', 'leftLowerLeg', 'leftFoot', 2.65),
      rightFoot: chain('rightUpperLeg', 'rightLowerLeg', 'rightFoot', 2.65),
      leftHand: chain('leftUpperArm', 'leftLowerArm', 'leftHand', 2.75),
      rightHand: chain('rightUpperArm', 'rightLowerArm', 'rightHand', 2.75),
    };
    this.legLength = this.chains.leftFoot.upperLength + this.chains.leftFoot.lowerLength;
    const hips = this.bone('hips').getWorldPosition(new Vector3());
    const feet = this.bone('leftFoot').getWorldPosition(new Vector3());
    this.hipHeight = hips.y - motionRoot.getWorldPosition(new Vector3()).y;
    this.ankleHeight = Math.max(0.03, feet.y - motionRoot.getWorldPosition(new Vector3()).y);
    this.footGeometry = footGeometry ?? {heel: -0.065 * this.ankleHeight / 0.085, toe: 0.175 * this.ankleHeight / 0.085, sole: this.ankleHeight};
    this.hipWidth = this.bone('leftUpperLeg').getWorldPosition(new Vector3()).distanceTo(this.bone('rightUpperLeg').getWorldPosition(new Vector3()));
  }

  bone(name: HumanBoneName): Object3D {
    const bone = this.bones[name];
    if (!bone) throw new Error(`Unmapped humanoid bone: ${name}`);
    return bone;
  }

  resetPose(): void {
    for (const [name, rest] of this.rest) {
      const bone = this.bone(name);
      bone.position.copy(rest.position);
      bone.quaternion.copy(rest.rotation);
    }
  }

  updateWorld(): void { this.motionRoot.updateWorldMatrix(true, true); }
}

export interface CharacterExpressions {
  setExpression(name: string, weight: number): void;
  setFingerCurl(side: Side, finger: 'thumb' | 'index' | 'middle' | 'ring' | 'little', curl: number): void;
}
