import { DEG, clamp } from '../../../math/scalar';
import { fbm1, noise1 } from '../../../math/noise';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

/**
 * Idle sway: quiet-standing postural sway (small, ~0.1–0.4 Hz COM drift) and
 * slow weight transfer between legs. The weight bias is written to shared
 * support state, so the existing weight-shift, pelvis-list and IK rules turn
 * it into a contrapposto stance rather than this atom posing the legs.
 * Deterministic seeded noise; fades out as gait activity rises.
 */
export class IdleSwayAtom extends MotionAtom {
  readonly id = 'idleSway';
  readonly label = 'Idle sway';
  readonly category = 'secondary' as const;
  readonly description = 'Postural sway and slow weight transfer (contrapposto) while standing.';
  readonly regions = ['pelvis', 'spine'] as const;
  readonly produces = ['plan', 'pelvis', 'joint'] as const;
  readonly priority = Priority.Style + 10;
  override readonly uses = ['locomotion.idleWeightBias'];
  private spine = -1;
  private seed = 0;

  constructor() {
    super();
    this.defineParams([
      { key: 'sway', label: 'Sway (m)', min: 0, max: 0.03, step: 0.001, default: 0.007 },
      { key: 'weightBias', label: 'Weight transfer', min: 0, max: 1, step: 0.05, default: 0.55 },
      { key: 'period', label: 'Weight period (s)', min: 3, max: 40, step: 1, default: 13 },
    ]);
  }

  override initialize(ctx: MotionContext): void {
    this.spine = ctx.skeleton.index('spine');
    this.seed = ctx.seed * 7 + 3;
  }

  override plan(ctx: MotionContext): void {
    const loc = ctx.state.locomotion;
    const t = ctx.time;
    const idle = 1 - loc.activity;
    const b = clamp(fbm1(t / this.params.period, this.seed) * 1.8, -1, 1);
    loc.idleWeightBias = b * this.params.weightBias * ctx.params.idleSwayGain * this.gain * idle;
  }

  evaluate(ctx: MotionContext, _dt: number, out: ContributionBuffer): void {
    const t = ctx.time;
    const idle = 1 - ctx.state.locomotion.activity;
    const a = this.params.sway * ctx.params.idleSwayGain * idle;
    const x = noise1(t * 0.31, this.seed + 1) * a;
    const z = noise1(t * 0.23, this.seed + 2) * a * 1.3;
    out.pelvisOffset(x, 0, z, 1, this.priority);
    if (this.spine >= 0) {
      out.rotateVector(this.spine, noise1(t * 0.19, this.seed + 3) * 1.2 * DEG * idle, noise1(t * 0.13, this.seed + 4) * 2 * DEG * idle, 0, 1, this.priority);
    }
    this.activity = idle;
  }
}
