import { Quaternion, Vector3 } from 'three';
import type { JointGoal, LimbGoal, MotionAtom, MotionContext } from '../types';
import type { HumanBoneName } from '../../rig/semantics';
import type { Limb } from '../../rig/RigAdapter';
import { clamp } from '../../math/scalar';

export interface ComposedLimbGoal extends LimbGoal { orientationWeight: number; }
const identity = new Quaternion();

export class Composer {
  readonly pelvis = new Vector3();
  readonly joints = new Map<HumanBoneName, Quaternion>();
  readonly limbs = new Map<Limb, ComposedLimbGoal>();
  private readonly jointInputs: { goal: JointGoal; weight: number; id: string }[] = [];
  private readonly orderedAtoms: MotionAtom[] = [];
  private readonly inputPool: { goal: JointGoal; weight: number; id: string }[] = [];
  private readonly remaining = new Map<HumanBoneName, number>();
  private readonly limbPool = new Map<Limb, { goal: ComposedLimbGoal; orientation: Quaternion; pole: Vector3 }>();
  private readonly delta = new Quaternion();

  evaluate(atoms: readonly MotionAtom[], context: MotionContext, dt: number): void {
    this.pelvis.set(0, 0, 0);
    for (const rotation of this.joints.values()) rotation.identity();
    this.limbs.clear();
    this.jointInputs.length = 0;
    this.orderedAtoms.length = 0;
    this.orderedAtoms.push(...atoms);
    this.orderedAtoms.sort((first, second) => first.id.localeCompare(second.id));
    for (const atom of this.orderedAtoms) {
      if (!atom.enabled || atom.weight <= 0) continue;
      const contribution = atom.evaluate(context, dt);
      const atomWeight = clamp(atom.weight, 0, 1);
      this.pelvis.addScaledVector(contribution.pelvis, contribution.pelvisWeight * atomWeight);
      for (const goal of contribution.joints) {
        const index = this.jointInputs.length;
        const input = this.inputPool[index] ?? (this.inputPool[index] = { goal, weight: 0, id: atom.id });
        input.goal = goal; input.weight = clamp(goal.weight * atomWeight, 0, 1); input.id = atom.id;
        this.jointInputs.push(input);
      }
      for (const goal of contribution.limbs) this.addLimb(goal, atomWeight);
    }
    this.jointInputs.sort((first, second) => second.goal.priority - first.goal.priority || first.id.localeCompare(second.id));
    const remaining = this.remaining;
    remaining.clear();
    for (const { goal, weight } of this.jointInputs) {
      let rotation = this.joints.get(goal.bone);
      if (!rotation) { rotation = new Quaternion(); this.joints.set(goal.bone, rotation); }
      const budget = remaining.get(goal.bone) ?? 1;
      const influence = weight * budget;
      this.delta.slerpQuaternions(identity, goal.rotation, influence);
      rotation.multiply(this.delta).normalize();
      if (goal.mode === 'preference') remaining.set(goal.bone, budget * (1 - weight));
    }
  }

  private addLimb(goal: LimbGoal, atomWeight: number): void {
    const weight = clamp(goal.weight * atomWeight, 0, 1);
    if (weight === 0) return;
    const current = this.limbs.get(goal.limb);
    if (current?.hard && !goal.hard) return;
    if (current?.hard && goal.hard && current.priority >= goal.priority) return;
    if (current && goal.hard && !current.hard) {
      this.limbs.delete(goal.limb);
      this.addLimb(goal, atomWeight);
      return;
    }
    if (current && current.priority > goal.priority) return;
    if (!current || current.priority < goal.priority) {
      let pooled = this.limbPool.get(goal.limb);
      if (!pooled) {
        pooled = { goal: { ...goal, position: new Vector3(), orientationWeight: 0 }, orientation: new Quaternion(), pole: new Vector3() };
        this.limbPool.set(goal.limb, pooled);
      }
      const composed = pooled.goal;
      composed.position.copy(goal.position); composed.limb = goal.limb; composed.priority = goal.priority;
      composed.hard = goal.hard; composed.weight = weight; composed.orientationWeight = goal.orientation ? weight : 0;
      composed.orientation = goal.orientation ? pooled.orientation.copy(goal.orientation) : undefined;
      composed.pole = goal.pole ? pooled.pole.copy(goal.pole) : undefined;
      this.limbs.set(goal.limb, composed);
      return;
    }
    current.position.lerp(goal.position, weight / (current.weight + weight));
    if (goal.orientation) {
      if (current.orientation) current.orientation.slerp(goal.orientation, weight / (current.orientationWeight + weight));
      else current.orientation = this.limbPool.get(goal.limb)!.orientation.copy(goal.orientation);
      current.orientationWeight += weight;
    }
    current.weight += weight;
    current.hard ||= goal.hard;
  }
}
