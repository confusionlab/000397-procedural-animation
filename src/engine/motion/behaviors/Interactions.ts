import { Vector3 } from 'three';
import type { Limb } from '../../rig/RigAdapter';
import { LIMBS } from '../../rig/RigAdapter';
import type { LimbGoal, MotionAtom, MotionContext, MotionContribution } from '../types';
import { PRIORITY } from '../types';

export class Interactions implements MotionAtom {
  readonly id = 'handReach';
  readonly label = 'Reach & anchor';
  readonly responsibility = 'Contribute persistent world-space interaction targets; contacts override free-foot targets.';
  readonly regions = ['arms', 'legs'] as const;
  readonly output = 'IK GOAL';
  readonly priority = PRIORITY.movement + 10;
  readonly coordinated = false;
  enabled = true;
  weight = 1;
  readonly targets: Record<Limb, Vector3> = {
    leftHand: new Vector3(0.42, 1.25, 0.38), rightHand: new Vector3(-0.42, 1.25, 0.38),
    leftFoot: new Vector3(0.1, 0.085, 0), rightFoot: new Vector3(-0.1, 0.085, 0),
  };
  readonly active: Record<Limb, boolean> = { leftHand: false, rightHand: false, leftFoot: false, rightFoot: false };
  private readonly contribution: MotionContribution = { joints: [], limbs: [], pelvis: new Vector3(), pelvisWeight: 0 };
  private readonly goals = new Map<Limb, LimbGoal>();
  initialize(_context: MotionContext): void {}
  reset(): void { for (const limb of LIMBS) this.active[limb] = false; }
  evaluate(_context: MotionContext, _dt: number): MotionContribution {
    this.contribution.limbs.length = 0;
    for (const limb of LIMBS) {
      if (!this.active[limb]) continue;
      let goal = this.goals.get(limb);
      if (!goal) { goal = { limb, position: this.targets[limb], weight: 1, priority: this.priority, hard: false }; this.goals.set(limb, goal); }
      this.contribution.limbs.push(goal);
    }
    return this.contribution;
  }
}
