import { Vec3 } from '../../../math/Vec3';
import { DEG, clamp, lerp } from '../../../math/scalar';
import { Spring } from '../../../math/Spring';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

/**
 * Forward/backward and lateral lean.
 *
 * Physically motivated: to accelerate at a, the body leans so the
 * gravito-inertial force passes through the support: θ ≈ atan(a/g).
 * In turns the body leans inward by atan(v·ω/g) (centripetal acceleration).
 * A speed-dependent baseline (running forward lean) and the style bias are
 * added. The lean is distributed over pelvis and spine.
 */
export class LeanAtom extends MotionAtom {
  readonly id = 'lean';
  readonly label = 'Lean (accel / turn / style)';
  readonly category = 'posture' as const;
  readonly description = 'Trunk lean from acceleration atan(a/g), turning atan(vω/g), speed and style.';
  readonly regions = ['pelvis', 'spine'] as const;
  readonly produces = ['joint', 'pelvis'] as const;
  readonly priority = Priority.Balance + 40;
  override readonly uses = ['root.acceleration', 'root.travelRate'];
  private readonly pitchSpring = new Spring(0, 1.6, 1);
  private readonly rollSpring = new Spring(0, 1.4, 1);
  private bones: number[] = [];
  private readonly shares = [0.35, 0.28, 0.22, 0.15];
  pitch = 0;
  roll = 0;

  constructor() {
    super();
    this.defineParams([
      { key: 'accelGain', label: 'Acceleration lean gain', min: 0, max: 1.5, step: 0.05, default: 0.65 },
      { key: 'turnGain', label: 'Turn lean gain', min: 0, max: 1.5, step: 0.05, default: 0.7 },
      { key: 'speedLean', label: 'Speed lean (deg)', min: -5, max: 15, step: 0.5, default: 1.5 },
      { key: 'bias', label: 'Manual lean (deg)', min: -20, max: 30, step: 0.5, default: 0 },
    ]);
  }

  override initialize(ctx: MotionContext): void {
    const s = ctx.skeleton;
    this.bones = [0, s.index('spine'), s.index('chest'), s.index('upperChest')];
  }

  evaluate(ctx: MotionContext, dt: number, out: ContributionBuffer): void {
    const root = ctx.state.root;
    const g = ctx.physics.gravity;
    const r = ctx.state.locomotion.runBlend;
    const aT = clamp(root.tangentialAccel, -6, 6);
    const accelLean = Math.atan(aT / g) * this.params.accelGain;
    const speedLean = (this.params.speedLean * clamp(root.speed / 1.6, 0, 1) + lerp(0, 5, r)) * DEG;
    const target = accelLean + speedLean + ctx.params.leanBias + this.params.bias * DEG;
    this.pitch = this.pitchSpring.update(target, dt);
    const centripetal = root.speed * root.travelRate;
    this.roll = this.rollSpring.update(-Math.atan(clamp(centripetal, -8, 8) / g) * this.params.turnGain, dt);
    for (let i = 0; i < this.bones.length; i++) {
      const b = this.bones[i];
      if (b < 0) continue;
      out.rotateAxis(b, Vec3.X, this.pitch * this.shares[i], 1, this.priority);
      out.rotateAxis(b, Vec3.Z, this.roll * this.shares[i], 1, this.priority);
    }
    // Leaning into a turn shifts the COM toward the inside.
    const h = ctx.skeleton.proportions.hipsHeight;
    out.pelvisOffset(-this.roll * h * 0.35, 0, this.pitch * h * 0.12, 1, this.priority);
    this.activity = clamp((Math.abs(this.pitch) + Math.abs(this.roll)) / (10 * DEG), 0, 1);
  }
}
