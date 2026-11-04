import { DEG } from '../../../math/scalar';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

/** Deliberate torso twist / side bend, distributed over the spine. */
export class TorsoRotationAtom extends MotionAtom {
  readonly id = 'torsoRotation';
  readonly label = 'Torso rotation';
  readonly category = 'posture' as const;
  readonly description = 'User/behavior-driven trunk twist and side bend distributed over the spine.';
  readonly regions = ['spine'] as const;
  readonly produces = ['joint'] as const;
  readonly priority = Priority.Primary + 40;
  private bones: number[] = [];

  constructor() {
    super();
    this.defineParams([
      { key: 'twist', label: 'Twist (deg)', min: -60, max: 60, step: 1, default: 0 },
      { key: 'sideBend', label: 'Side bend (deg)', min: -30, max: 30, step: 1, default: 0 },
      { key: 'flex', label: 'Flexion (deg)', min: -20, max: 50, step: 1, default: 0 },
    ]);
  }

  override initialize(ctx: MotionContext): void {
    const s = ctx.skeleton;
    this.bones = [s.index('spine'), s.index('chest'), s.index('upperChest')].filter((i) => i >= 0);
  }

  evaluate(_ctx: MotionContext, _dt: number, out: ContributionBuffer): void {
    const n = this.bones.length;
    const tw = (this.params.twist * DEG) / n;
    const sb = (this.params.sideBend * DEG) / n;
    const fx = (this.params.flex * DEG) / n;
    for (const b of this.bones) out.rotateVector(b, fx, tw, -sb, 1, this.priority);
    this.activity = Math.min(1, (Math.abs(this.params.twist) + Math.abs(this.params.sideBend) + Math.abs(this.params.flex)) / 30);
  }
}
