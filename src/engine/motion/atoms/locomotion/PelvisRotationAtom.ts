import { Vec3 } from '../../../math/Vec3';
import { DEG, clamp, lerp } from '../../../math/scalar';
import { Spring } from '../../../math/Spring';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { pelvisYawFromGait } from '../common';
import { MotionAtom } from '../MotionAtom';

/**
 * Pelvis rotation and list.
 *  - Yaw (transverse rotation) follows the step geometry: the hip of the
 *    forward leg advances, lengthening the step.
 *  - List (frontal tilt) drops the pelvis on the unsupported side; it is
 *    driven by the support-weight difference, so the same rule yields gait
 *    pelvic drop and the idle contrapposto (relaxed knee on the unloaded leg
 *    emerges from IK because that foot stays planted).
 *  - Tilt (anterior) grows with speed/lean.
 */
export class PelvisRotationAtom extends MotionAtom {
  readonly id = 'pelvisRotation';
  readonly label = 'Pelvis rotation & list';
  readonly category = 'locomotion' as const;
  readonly description = 'Step-driven pelvic yaw, support-driven pelvic list, speed-driven tilt.';
  readonly regions = ['pelvis'] as const;
  readonly produces = ['joint'] as const;
  readonly priority = Priority.Secondary;
  override readonly uses = ['locomotion.feet'];
  private readonly listSpring = new Spring(0, 3, 0.9);
  yaw = 0;
  roll = 0;

  constructor() {
    super();
    this.defineParams([
      { key: 'yawScale', label: 'Yaw scale', min: 0, max: 2.5, step: 0.05, default: 1 },
      { key: 'listDeg', label: 'List (deg)', min: 0, max: 10, step: 0.25, default: 4.5 },
      { key: 'tiltDeg', label: 'Anterior tilt (deg)', min: -10, max: 15, step: 0.5, default: 1 },
    ]);
  }

  evaluate(ctx: MotionContext, dt: number, out: ContributionBuffer): void {
    const loc = ctx.state.locomotion;
    const hips = 0;
    const p = ctx.params;
    this.yaw = pelvisYawFromGait(ctx, p.torsoMobility * this.params.yawScale) * loc.rollScale;
    const wDiff = loc.feet[0].supportWeight - loc.feet[1].supportWeight;
    const listAmp = this.params.listDeg * DEG * lerp(1, 0.45, loc.runBlend) * p.swayGain;
    this.listSpring.frequency = 2.5 + 2 * loc.gait.cycleRate;
    this.roll = this.listSpring.update(wDiff * listAmp * (loc.airborne ? 0 : 1), dt);
    const tilt = (this.params.tiltDeg + 3 * loc.runBlend) * DEG * (0.4 + 0.6 * loc.rollScale) + p.leanBias * 0.3;
    out.rotateAxis(hips, Vec3.X, tilt, 1, this.priority);
    out.rotateAxis(hips, Vec3.Z, this.roll, 1, this.priority);
    out.rotateAxis(hips, Vec3.Y, this.yaw, 1, this.priority);
    this.activity = clamp((Math.abs(this.yaw) + Math.abs(this.roll)) / (8 * DEG), 0, 1);
  }
}
