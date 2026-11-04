import { Vec3 } from '../../../math/Vec3';
import { clamp } from '../../../math/scalar';
import { Spring } from '../../../math/Spring';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

const _a = new Vec3();

/**
 * Inertial response of the upper body: the trunk is modelled as a mass on a
 * spring-damper riding on the pelvis. Pelvis acceleration acts as an
 * inertial pseudo-force; the trunk deflects against it and settles with the
 * configured stiffness/damping (follow-through on stops, sway on turns,
 * shoulder drop at running foot-strikes). Deflection x maps to tilt x/ℓ.
 */
export class InertialResponseAtom extends MotionAtom {
  readonly id = 'inertialResponse';
  readonly label = 'Inertial response';
  readonly category = 'secondary' as const;
  readonly description = 'Spring-damped trunk/shoulder deflection driven by pelvis acceleration.';
  readonly regions = ['spine', 'leftArm', 'rightArm'] as const;
  readonly produces = ['joint'] as const;
  readonly priority = Priority.Style + 20;
  override readonly uses = ['body.pelvisAcceleration', 'physics.secondary*'];
  private readonly fwd = new Spring(0, 2, 0.5);
  private readonly lat = new Spring(0, 2, 0.5);
  private readonly vert = new Spring(0, 3, 0.4);
  private chest = -1;
  private spine = -1;
  private ls = -1;
  private rs = -1;

  constructor() {
    super();
    this.defineParams([{ key: 'gain', label: 'Gain', min: 0, max: 3, step: 0.05, default: 1 }]);
  }

  override initialize(ctx: MotionContext): void {
    const s = ctx.skeleton;
    this.chest = s.first('upperChest', 'chest');
    this.spine = s.index('spine');
    this.ls = s.index('leftShoulder');
    this.rs = s.index('rightShoulder');
  }

  override reset(): void {
    this.fwd.reset(0);
    this.lat.reset(0);
    this.vert.reset(0);
  }

  evaluate(ctx: MotionContext, dt: number, out: ContributionBuffer): void {
    const phys = ctx.physics;
    const looseness = ctx.params.secondaryGain;
    const f = phys.secondaryFrequency / Math.sqrt(looseness);
    this.fwd.frequency = this.lat.frequency = f;
    this.fwd.damping = this.lat.damping = phys.secondaryDamping;
    this.vert.frequency = f * 1.6;
    this.vert.damping = phys.secondaryDamping * 0.8;
    const w = 2 * Math.PI * f;
    _a.copy(ctx.state.body.pelvisAcceleration).rotateY(-ctx.state.root.yaw);
    const g = this.params.gain;
    // Equilibrium deflection under pseudo-force -a: x = -a / w^2.
    const xF = this.fwd.update(clamp(-_a.z, -15, 15) / (w * w), dt);
    const xL = this.lat.update(clamp(-_a.x, -15, 15) / (w * w), dt);
    const xV = this.vert.update(clamp(-_a.y, -25, 25) / ((w * 1.6) ** 2), dt);
    const len = 0.45;
    const pitch = clamp((xF / len) * g, -0.25, 0.25);
    const roll = clamp((-xL / len) * g, -0.2, 0.2);
    if (this.spine >= 0) out.rotateVector(this.spine, pitch * 0.4, 0, roll * 0.4, 1, this.priority);
    if (this.chest >= 0) out.rotateVector(this.chest, pitch * 0.6 - xV * 2 * g, 0, roll * 0.6, 1, this.priority);
    const drop = clamp(xV * 6 * g, -0.12, 0.12);
    if (this.ls >= 0) out.rotateAxis(this.ls, Vec3.Z, drop, 1, this.priority);
    if (this.rs >= 0) out.rotateAxis(this.rs, Vec3.Z, -drop, 1, this.priority);
    this.activity = clamp((Math.abs(pitch) + Math.abs(roll) + Math.abs(drop)) / 0.08, 0, 1);
  }
}
