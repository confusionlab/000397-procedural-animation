import { Random } from '../../../math/noise';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

/**
 * Procedural blinking through the expression channel (VRM 'blink').
 * Intervals are seeded-random; large gaze shifts trigger a blink, as people
 * tend to blink during big saccades/head turns.
 */
export class BlinkAtom extends MotionAtom {
  readonly id = 'blink';
  readonly label = 'Blink';
  readonly category = 'secondary' as const;
  readonly description = 'Randomized blinking, triggered also by large gaze shifts (expression channel).';
  readonly regions = ['face', 'eyes'] as const;
  readonly produces = ['expression'] as const;
  readonly priority = Priority.Style;
  override readonly uses = ['state.gazeShift'];
  private rng = new Random(1);
  private next = 2;
  private t = -1;
  private lastShift = 0;

  constructor() {
    super();
    this.defineParams([
      { key: 'interval', label: 'Mean interval (s)', min: 1, max: 10, step: 0.1, default: 3.6 },
      { key: 'duration', label: 'Duration (s)', min: 0.06, max: 0.5, step: 0.01, default: 0.17 },
    ]);
  }

  override initialize(ctx: MotionContext): void {
    this.rng = new Random(ctx.seed * 13 + 5);
    this.next = ctx.time + 1 + this.rng.next() * 2;
  }

  evaluate(ctx: MotionContext, dt: number, out: ContributionBuffer): void {
    const shift = ctx.state.gazeShift;
    if (shift !== this.lastShift) {
      this.lastShift = shift;
      if (this.t < 0) this.t = 0;
    }
    if (this.t < 0 && ctx.time >= this.next) this.t = 0;
    let v = 0;
    if (this.t >= 0) {
      this.t += dt;
      const d = this.params.duration;
      const u = this.t / d;
      // Fast close (35%), slower open.
      v = u < 0.35 ? u / 0.35 : Math.max(0, 1 - (u - 0.35) / 0.65);
      v = v * v * (3 - 2 * v);
      if (u >= 1) {
        this.t = -1;
        this.next = ctx.time + this.params.interval * (0.45 + this.rng.next() * 1.1);
      }
    }
    out.expression('blink', v, 1);
    this.activity = v;
  }
}
