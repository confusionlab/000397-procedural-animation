import { Quat } from '../../../math/Quat';
import { Vec3 } from '../../../math/Vec3';
import { DEG, clamp, skewedBump } from '../../../math/scalar';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { toRootFrame } from '../common';
import { MotionAtom } from '../MotionAtom';

const _rel = new Vec3();
const _q = new Quat();

/**
 * Joint-space (FK) leg posture derived from the shared gait state. It is
 * what the legs show when their IK influence is reduced: hip flexion follows
 * the foot's fore-aft position, the knee flexes through swing. It is the FK
 * side of per-limb IK/FK blending, and also provides a natural knee bend
 * reference when feet are free (e.g. in flight).
 */
export class LegFKAtom extends MotionAtom {
  readonly id = 'legFK';
  readonly label = 'Leg FK posture';
  readonly category = 'locomotion' as const;
  readonly description = 'Joint-space hip/knee posture from gait phase (the FK side of leg IK/FK blending).';
  readonly regions = ['leftLeg', 'rightLeg'] as const;
  readonly produces = ['joint'] as const;
  readonly priority = Priority.Secondary + 40;
  private legs: { upper: number; lower: number; foot: number }[] = [];

  override initialize(ctx: MotionContext): void {
    const s = ctx.skeleton;
    this.legs = [
      { upper: s.req('leftUpperLeg'), lower: s.req('leftLowerLeg'), foot: s.req('leftFoot') },
      { upper: s.req('rightUpperLeg'), lower: s.req('rightLowerLeg'), foot: s.req('rightFoot') },
    ];
  }

  evaluate(ctx: MotionContext, _dt: number, out: ContributionBuffer): void {
    const loc = ctx.state.locomotion;
    const L = ctx.skeleton.proportions.legLength;
    for (let i = 0; i < 2; i++) {
      const f = loc.feet[i];
      const leg = this.legs[i];
      toRootFrame(ctx, f.anklePosition, _rel);
      const hipFlex = clamp(Math.atan2(_rel.z, L), -40 * DEG, 60 * DEG);
      const knee = f.mode === 'swing' ? (10 + 55 * skewedBump(f.swing.progress, 0.35)) * DEG : 6 * DEG;
      _q.setAxisAngle(Vec3.X, -hipFlex);
      out.poseTarget(leg.upper, _q, 1, this.priority);
      _q.setAxisAngle(Vec3.X, knee);
      out.poseTarget(leg.lower, _q, 1, this.priority);
      _q.setAxisAngle(Vec3.X, -(knee - hipFlex) * 0.4 - f.pitch);
      out.poseTarget(leg.foot, _q, 1, this.priority);
    }
    this.activity = 1;
  }
}
