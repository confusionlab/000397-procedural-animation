import { Vector3 } from 'three';
import type { RigAdapter } from '../rig/RigAdapter';
import type { LocomotionCoordinator } from '../locomotion/LocomotionCoordinator';
import type { HumanBoneName } from '../rig/semantics';
import { clamp } from '../math/scalar';

const SEGMENTS: readonly [HumanBoneName, HumanBoneName, number][] = [
  ['hips', 'head', 0.50], ['head', 'head', 0.08],
  ['leftUpperLeg', 'leftLowerLeg', 0.10], ['rightUpperLeg', 'rightLowerLeg', 0.10],
  ['leftLowerLeg', 'leftFoot', 0.05], ['rightLowerLeg', 'rightFoot', 0.05],
  ['leftUpperArm', 'leftLowerArm', 0.035], ['rightUpperArm', 'rightLowerArm', 0.035],
  ['leftLowerArm', 'leftHand', 0.025], ['rightLowerArm', 'rightHand', 0.025],
];

export class BalanceModel {
  readonly centerOfMass = new Vector3();
  readonly correction = new Vector3();
  readonly supportPoint = new Vector3();
  readonly capturePoint = new Vector3();
  supported = true;
  supportCount = 2;
  supportError = 0;
  private readonly first = new Vector3();
  private readonly second = new Vector3();
  private readonly segment = new Vector3();

  update(rig: RigAdapter, gait: LocomotionCoordinator, dt: number, gravity: number): void {
    this.centerOfMass.set(0, 0, 0);
    let mass = 0;
    for (const [start, end, weight] of SEGMENTS) {
      rig.bone(start).getWorldPosition(this.first);
      rig.bone(end).getWorldPosition(this.second);
      this.first.lerp(this.second, 0.5);
      this.centerOfMass.addScaledVector(this.first, weight);
      mass += weight;
    }
    this.centerOfMass.multiplyScalar(1 / mass);
    const left = gait.feet.left, right = gait.feet.right;
    this.supportCount = Number(left.contact) + Number(right.contact);
    this.supported = this.supportCount > 0;
    this.capturePoint.copy(this.centerOfMass).addScaledVector(gait.velocity, Math.sqrt(Math.max(0.01, this.centerOfMass.y) / gravity));
    this.capturePoint.y = 0;
    if (!this.supported) { this.correction.multiplyScalar(Math.exp(-8 * dt)); this.supportError = 0; return; }
    this.first.copy(left.contact ? left.anchor : right.anchor); this.first.y = 0;
    this.second.copy(right.contact ? right.anchor : left.anchor); this.second.y = 0;
    this.segment.subVectors(this.second, this.first);
    const projected = clamp(this.second.subVectors(this.centerOfMass, this.first).dot(this.segment) / Math.max(1e-8, this.segment.lengthSq()), 0, 1);
    this.supportPoint.copy(this.first).addScaledVector(this.segment, projected);
    this.second.subVectors(this.supportPoint, this.centerOfMass); this.second.y = 0;
    this.supportError = Math.max(0, this.second.length() - rig.hipWidth * 0.42);
    const dynamicSuppression = 1 - clamp(gait.velocity.length() / 0.8, 0, 1);
    this.second.clampLength(0, 0.04 * rig.legLength / 0.86).multiplyScalar(dynamicSuppression);
    this.correction.lerp(this.second, 1 - Math.exp(-7 * dt));
  }
}
