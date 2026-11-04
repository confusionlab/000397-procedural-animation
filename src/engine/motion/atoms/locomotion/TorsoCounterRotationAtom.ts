import { Vec3 } from '../../../math/Vec3';
import { DEG, clamp, lerp } from '../../../math/scalar';
import { Spring } from '../../../math/Spring';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { pelvisYawFromGait } from '../common';
import { MotionAtom } from '../MotionAtom';

/**
 * Thorax counter-rotation: the shoulders rotate opposite to the pelvis
 * (balancing the legs' angular momentum about the vertical axis), and the
 * chest counter-tilts against the pelvic list. Distributed over the spine.
 */
export class TorsoCounterRotationAtom extends MotionAtom {
  readonly id = 'torsoCounterRotation';
  readonly label = 'Torso counter-rotation';
  readonly category = 'locomotion' as const;
  readonly description = 'Thorax rotates opposite the pelvis; chest counter-tilts against pelvic list.';
  readonly regions = ['spine'] as const;
  readonly produces = ['joint'] as const;
  readonly priority = Priority.Secondary + 10;
  override readonly uses = ['locomotion.feet'];
  private spine = -1;
  private chest = -1;
  private upper = -1;
  private bones: number[] = [];
  private shares: number[] = [];
  private readonly rollSpring = new Spring(0, 2.5, 0.8);

  constructor() {
    super();
    this.defineParams([
      { key: 'counter', label: 'Counter gain', min: 0, max: 3, step: 0.05, default: 1.6 },
      { key: 'rollCounter', label: 'Roll counter gain', min: 0, max: 1.5, step: 0.05, default: 0.7 },
    ]);
  }

  override initialize(ctx: MotionContext): void {
    const s = ctx.skeleton;
    this.spine = s.index('spine');
    this.chest = s.index('chest');
    this.upper = s.index('upperChest');
    this.bones = [this.spine, this.chest, this.upper];
    this.shares = this.upper >= 0 ? [0.3, 0.35, 0.35] : this.chest >= 0 ? [0.45, 0.55, 0] : [1, 0, 0];
  }

  evaluate(ctx: MotionContext, dt: number, out: ContributionBuffer): void {
    const loc = ctx.state.locomotion;
    const p = ctx.params;
    const pelvisYaw = pelvisYawFromGait(ctx, p.torsoMobility) * loc.rollScale;
    const gain = this.params.counter * lerp(1, 1.25, loc.runBlend);
    const total = -pelvisYaw * gain;
    const wDiff = loc.feet[0].supportWeight - loc.feet[1].supportWeight;
    const roll = this.rollSpring.update(-wDiff * 4.5 * DEG * this.params.rollCounter * p.swayGain, dt);
    const shares = this.shares;
    const bones = this.bones;
    for (let i = 0; i < 3; i++) {
      if (bones[i] < 0 || shares[i] === 0) continue;
      out.rotateAxis(bones[i], Vec3.Y, total * shares[i], 1, this.priority);
      out.rotateAxis(bones[i], Vec3.Z, roll * shares[i], 1, this.priority);
    }
    this.activity = clamp(Math.abs(total) / (8 * DEG), 0, 1);
  }
}
