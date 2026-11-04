import { Vec3 } from '../../../math/Vec3';
import { DEG, TAU, lerp, wrap01 } from '../../../math/scalar';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

/**
 * Breathing. Rate and depth follow accumulated exertion (which builds up
 * while running and decays at rest), so a character keeps breathing harder
 * for a while after a sprint. Inhalation is shorter than exhalation.
 */
export class BreathingAtom extends MotionAtom {
  readonly id = 'breathing';
  readonly label = 'Breathing';
  readonly category = 'secondary' as const;
  readonly description = 'Chest expansion and shoulder rise; rate/depth driven by exertion.';
  readonly regions = ['spine', 'leftArm', 'rightArm'] as const;
  readonly produces = ['joint'] as const;
  readonly priority = Priority.Style;
  override readonly uses = ['body.exertion'];
  phase = 0;
  private chest = -1;
  private upper = -1;
  private spine = -1;
  private ls = -1;
  private rs = -1;

  constructor() {
    super();
    this.defineParams([
      { key: 'depth', label: 'Depth scale', min: 0, max: 3, step: 0.05, default: 1 },
      { key: 'rate', label: 'Rate scale', min: 0.2, max: 3, step: 0.05, default: 1 },
    ]);
  }

  override initialize(ctx: MotionContext): void {
    const s = ctx.skeleton;
    this.spine = s.index('spine');
    this.chest = s.index('chest');
    this.upper = s.index('upperChest');
    this.ls = s.index('leftShoulder');
    this.rs = s.index('rightShoulder');
  }

  evaluate(ctx: MotionContext, dt: number, out: ContributionBuffer): void {
    const ex = ctx.state.body.exertion;
    const rate = lerp(0.24, 0.75, ex) * ctx.params.breathRate * this.params.rate;
    this.phase = wrap01(this.phase + rate * dt);
    // Asymmetric cycle: inhale ~40%, exhale ~60%.
    const ph = this.phase < 0.4 ? (this.phase / 0.4) * 0.5 : 0.5 + ((this.phase - 0.4) / 0.6) * 0.5;
    const breath = 0.5 - 0.5 * Math.cos(TAU * ph); // 0 exhaled .. 1 inhaled
    const depth = lerp(1.1, 2.8, ex) * DEG * this.params.depth;
    const a = breath * depth;
    if (this.upper >= 0) out.rotateAxis(this.upper, Vec3.X, -a * 0.8, 1, this.priority);
    if (this.chest >= 0) out.rotateAxis(this.chest, Vec3.X, -a * 0.6, 1, this.priority);
    if (this.spine >= 0) out.rotateAxis(this.spine, Vec3.X, a * 0.3, 1, this.priority);
    if (this.ls >= 0) out.rotateAxis(this.ls, Vec3.Z, a * 0.9, 1, this.priority);
    if (this.rs >= 0) out.rotateAxis(this.rs, Vec3.Z, -a * 0.9, 1, this.priority);
    this.activity = breath;
  }
}
