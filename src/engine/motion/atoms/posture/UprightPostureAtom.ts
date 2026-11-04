import { Quat } from '../../../math/Quat';
import { Vec3 } from '../../../math/Vec3';
import { DEG } from '../../../math/scalar';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

const _q = new Quat();
const _q2 = new Quat();
const SIDES = [1, -1] as const;

/**
 * Upright posture: the neutral standing posture as weighted absolute joint
 * preferences relative to the canonical T-pose (arms hanging with a slight
 * elbow bend, relaxed wrists, neutral spinal curve, shoulder girdle set by
 * confidence). With weight 0 the character relaxes into the rig's rest pose,
 * which makes the role of this atom directly visible.
 */
export class UprightPostureAtom extends MotionAtom {
  readonly id = 'uprightPosture';
  readonly label = 'Upright posture';
  readonly category = 'posture' as const;
  readonly description = 'Neutral standing posture preferences (arms down, spinal curve, shoulder set).';
  readonly regions = ['spine', 'neck', 'leftArm', 'rightArm'] as const;
  readonly produces = ['joint'] as const;
  readonly priority = Priority.Primary + 60;
  private b: Record<string, number> = {};

  constructor() {
    super();
    this.defineParams([
      { key: 'armHang', label: 'Arm adduction (deg)', min: 40, max: 90, step: 1, default: 79 },
      { key: 'elbow', label: 'Elbow rest flex (deg)', min: 0, max: 60, step: 1, default: 12 },
      { key: 'slouch', label: 'Slouch bias (deg)', min: -15, max: 25, step: 0.5, default: 0 },
    ]);
  }

  override initialize(ctx: MotionContext): void {
    const s = ctx.skeleton;
    for (const n of ['spine', 'chest', 'upperChest', 'neck', 'head', 'leftShoulder', 'rightShoulder', 'leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm', 'leftHand', 'rightHand', 'jaw'] as const) {
      this.b[n] = s.index(n);
    }
  }

  evaluate(ctx: MotionContext, _dt: number, out: ContributionBuffer): void {
    const p = ctx.params;
    const pr = this.priority;
    const slouch = p.slouch + this.params.slouch * DEG;
    // Spinal curve: lumbar lordosis slightly reduced by slouch; thoracic flexion.
    _q.setAxisAngle(Vec3.X, -2 * DEG + slouch * 0.25);
    out.poseTarget(this.b.spine, _q, 1, pr);
    _q.setAxisAngle(Vec3.X, 0.5 * DEG + slouch * 0.4);
    out.poseTarget(this.b.chest, _q, 1, pr);
    _q.setAxisAngle(Vec3.X, -1 * DEG + slouch * 0.35);
    out.poseTarget(this.b.upperChest, _q, 1, pr);
    _q.setAxisAngle(Vec3.X, 3 * DEG + slouch * 0.5);
    out.poseTarget(this.b.neck, _q, 1, pr);
    _q.setAxisAngle(Vec3.X, -2 * DEG - slouch * 0.4);
    out.poseTarget(this.b.head, _q, 1, pr);

    const hang = this.params.armHang * DEG;
    const retract = p.shoulderRetraction;
    for (const side of SIDES) {
      const L = side > 0;
      // Clavicle: depression + retraction (confidence) / protraction (slouch).
      _q.setFromRotationVector(0, side * (retract - slouch * 0.3), side * (-2 * DEG - slouch * 0.15));
      out.poseTarget(L ? this.b.leftShoulder : this.b.rightShoulder, _q, 1, pr);
      // Upper arm hangs down (rotation about Z), slight forward flexion.
      _q.setAxisAngle(Vec3.Z, -side * hang);
      _q2.setAxisAngle(Vec3.X, -4 * DEG - slouch * 0.3);
      _q.premultiply(_q2);
      out.poseTarget(L ? this.b.leftUpperArm : this.b.rightUpperArm, _q, 1, pr);
      // Elbow flexion about the hinge (-Y left, +Y right).
      _q.setAxisAngle(Vec3.Y, -side * this.params.elbow * DEG);
      out.poseTarget(L ? this.b.leftLowerArm : this.b.rightLowerArm, _q, 1, pr);
      // Relaxed wrist: slight flexion toward the palm.
      _q.setAxisAngle(Vec3.Z, -side * 9 * DEG);
      out.poseTarget(L ? this.b.leftHand : this.b.rightHand, _q, 1, pr);
    }
    this.activity = 1;
  }
}
