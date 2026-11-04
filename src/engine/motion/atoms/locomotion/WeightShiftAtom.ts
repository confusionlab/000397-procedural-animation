import { Vec3 } from '../../../math/Vec3';
import { TAU, clamp, lerp } from '../../../math/scalar';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { toRootFrame } from '../common';
import { MotionAtom } from '../MotionAtom';

const _f = new Vec3();

/**
 * Weight shifting: moves the pelvis (≈ COM) over the loaded foot.
 *
 * In gait the lateral COM excursion is synchronized to the shared phase so
 * that it peaks at each foot's mid-stance (amplitude shrinks with speed and
 * nearly vanishes in running). When standing, the pelvis is placed over the
 * support-weighted foot centroid, which is how idle weight bias (and the
 * anticipatory shift before the first step) becomes visible.
 */
export class WeightShiftAtom extends MotionAtom {
  readonly id = 'weightShift';
  readonly label = 'Weight shift';
  readonly category = 'locomotion' as const;
  readonly description = 'Lateral COM transfer toward the stance foot; idle centroid tracking.';
  readonly regions = ['pelvis'] as const;
  readonly produces = ['pelvis'] as const;
  readonly priority = Priority.Balance + 20;
  override readonly uses = ['locomotion.phase', 'locomotion.feet.supportWeight'];
  lateral = 0;

  constructor() {
    super();
    this.defineParams([
      { key: 'amplitude', label: 'Walk sway (m)', min: 0, max: 0.08, step: 0.002, default: 0.026 },
      { key: 'idleFollow', label: 'Idle support follow', min: 0, max: 1, step: 0.05, default: 0.85 },
    ]);
  }

  evaluate(ctx: MotionContext, _dt: number, out: ContributionBuffer): void {
    const loc = ctx.state.locomotion;
    const gait = loc.gait;
    const params = ctx.params;
    const speed = ctx.state.root.speed;
    const hipScale = ctx.skeleton.proportions.hipWidth / 0.175;

    // Gait: peak over the left foot at its mid-stance phase.
    const peakL = gait.swingFrac + gait.duty * 0.5;
    const wave = Math.cos(TAU * (loc.phase - peakL));
    const A = this.params.amplitude * hipScale * clamp(1.15 - 0.3 * speed, 0.35, 1.2) * lerp(1, 0.25, loc.runBlend) * params.swayGain;
    const gaitLat = A * wave;

    // Idle: follow the weighted support centroid.
    let idleLat = 0, idleFwd = 0;
    for (const f of loc.feet) {
      toRootFrame(ctx, f.anklePosition, _f);
      idleLat += _f.x * f.supportWeight;
      idleFwd += _f.z * f.supportWeight;
    }
    const k = this.params.idleFollow;
    const e = loc.rollScale;
    this.lateral = lerp(idleLat * k, gaitLat, e);
    const fwd = idleFwd * k * (1 - e);
    out.pelvisOffset(this.lateral, 0, fwd, 1, this.priority);
    this.activity = clamp(Math.abs(this.lateral) / 0.03, 0, 1);
  }
}
