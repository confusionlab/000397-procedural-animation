import { DEG } from '../../../math/scalar';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

/**
 * Head orientation in joint space: style head carriage (confidence lifts the
 * chin, low energy drops it) plus manual yaw/pitch/tilt offsets.
 */
export class HeadOrientationAtom extends MotionAtom {
  readonly id = 'headOrientation';
  readonly label = 'Head orientation';
  readonly category = 'posture' as const;
  readonly description = 'Style head carriage and manual head offsets (neck/head joint space).';
  readonly regions = ['neck', 'head'] as const;
  readonly produces = ['joint'] as const;
  readonly priority = Priority.Primary + 50;
  private neck = -1;
  private head = -1;

  constructor() {
    super();
    this.defineParams([
      { key: 'yaw', label: 'Yaw (deg)', min: -70, max: 70, step: 1, default: 0 },
      { key: 'pitch', label: 'Pitch down (deg)', min: -40, max: 40, step: 1, default: 0 },
      { key: 'tilt', label: 'Tilt (deg)', min: -30, max: 30, step: 1, default: 0 },
    ]);
  }

  override initialize(ctx: MotionContext): void {
    this.neck = ctx.skeleton.index('neck');
    this.head = ctx.skeleton.req('head');
  }

  evaluate(ctx: MotionContext, _dt: number, out: ContributionBuffer): void {
    const pitch = ctx.params.headPitch + this.params.pitch * DEG;
    const yaw = this.params.yaw * DEG;
    const tilt = -this.params.tilt * DEG;
    if (this.neck >= 0) out.rotateVector(this.neck, pitch * 0.4, yaw * 0.4, tilt * 0.4, 1, this.priority);
    out.rotateVector(this.head, pitch * (this.neck >= 0 ? 0.6 : 1), yaw * 0.6, tilt * 0.6, 1, this.priority);
    this.activity = Math.min(1, Math.abs(pitch) / (10 * DEG) + Math.abs(yaw) / (20 * DEG));
  }
}
