import { Quat } from '../../../math/Quat';
import { Vec3 } from '../../../math/Vec3';
import { clamp, lerp, smoothstep } from '../../../math/scalar';
import { footPoseFromContact } from '../../../locomotion/FootState';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

const _hip = new Vec3();
const _ankle = new Vec3();
const _q = new Quat();

/**
 * Pelvis vertical motion derived from leg geometry and support mechanics
 * rather than an authored sine wave.
 *
 * Walking — inverted pendulum. Every foot on (or about to reach) the ground
 * bounds the hip-joint height: h_i = y_ankle + sqrt(R^2 - d_i^2), with R the
 * comfortable leg reach and d_i the horizontal hip–ankle distance. The pelvis
 * follows a smooth minimum of these bounds, so the body vaults over the
 * stance leg (high at mid-stance) and descends into double support. The
 * landing foot's bound is blended in during late swing (anticipation), so the
 * COM starts dropping before heel strike instead of being yanked down by the
 * contact constraint. Heel rise at push-off lengthens the trailing leg and
 * flattens the trough — one of the classic "determinants of gait".
 *
 * Running — spring-mass. The touchdown height follows from the leg geometry
 * at contact (foot ≈ v·T_stance/2 ahead); during stance the pelvis
 * compresses by C·sin(πs) and in flight follows the ballistic parabola
 * y = g/2 · t_since · t_remaining. Matching vertical velocity at take-off
 * gives C = g·T_f·T_st / (2π): compression is derived from the flight time.
 */
export class PelvisVerticalAtom extends MotionAtom {
  readonly id = 'pelvisVertical';
  readonly label = 'Pelvis vertical (pendulum / spring-mass)';
  readonly category = 'locomotion' as const;
  readonly description = 'Leg-geometry inverted pendulum (walk) and spring-mass + ballistic flight (run).';
  readonly regions = ['pelvis'] as const;
  readonly produces = ['pelvis'] as const;
  readonly priority = Priority.Primary;
  override readonly uses = ['locomotion.feet', 'locomotion.gait', 'locomotion.runBlend'];
  /** Last computed offset (diagnostics). */
  offset = 0;

  constructor() {
    super();
    this.defineParams([
      { key: 'pendulum', label: 'Pendulum participation', min: 0, max: 1, step: 0.05, default: 0.55 },
      { key: 'compression', label: 'Run compression scale', min: 0, max: 2.5, step: 0.05, default: 1 },
      { key: 'crouch', label: 'Gait crouch (m)', min: 0, max: 0.12, step: 0.005, default: 0.012 },
      { key: 'reach', label: 'Leg reach fraction', min: 0.85, max: 1, step: 0.005, default: 0.985 },
    ]);
  }

  evaluate(ctx: MotionContext, _dt: number, out: ContributionBuffer): void {
    const { state, skeleton, params } = ctx;
    const loc = state.locomotion;
    const gait = loc.gait;
    const p = skeleton.proportions;
    const root = state.root;
    const g = ctx.physics.gravity;
    const r = loc.runBlend;
    const engage = loc.rollScale;
    const R = p.legLength * this.params.reach;
    const hipRest = p.hipJointHeight;
    const crouch = this.params.crouch * (0.5 + 0.5 * smoothstep(0, 1.5, root.speed)) * lerp(0.7, 1.5, params.compressionGain * 0.5) * (1 - 0.5 * r);
    const lead = 0.4 * root.speed * gait.stanceTime;

    // --- walking: smooth minimum of per-leg height bounds ------------------------
    const k = 0.012;
    let sum = 0, any = false;
    // Landing anticipation is applied linearly in height (not inside the soft
    // minimum) so the pelvis descent rate stays bounded even when a sudden
    // acceleration lengthens the coming step.
    let anticip = 0;
    for (const f of loc.feet) {
      if (f.mode === 'stance') {
        _hip.set(f.sign * p.hipWidth * 0.5, 0, 0).rotateY(root.yaw).add(root.position);
        const d = Math.min(R * 0.97, _hip.distanceToXZ(f.anklePosition));
        let bound = f.anklePosition.y + Math.sqrt(R * R - d * d);
        // An unloading foot (pre-swing) flexes its knee and no longer props
        // the pelvis up or holds it down; fade its bound with its load.
        const load = f.stanceProgress < 0.5 ? 1 : f.supportWeight;
        bound += (1 - smoothstep(0, 0.6, load)) * 0.25;
        sum += Math.exp(-(bound - hipRest) / k);
        any = true;
      } else if (f.mode === 'swing') {
        // Anticipate the landing pose at the predicted hip position.
        const a = smoothstep(0.15, 0.97, f.swing.progress);
        if (a <= 0) continue;
        const tRem = (1 - f.swing.progress) * gait.swingTime;
        _hip.set(f.sign * p.hipWidth * 0.5, 0, 0).rotateY(root.yaw).add(root.position).addScaled(root.velocity, tRem);
        footPoseFromContact(f.swing.target, f.swing.targetYaw, gait.heelStrikePitch, p.foot, _ankle, _q);
        const d = Math.min(R * 0.97, _hip.distanceToXZ(_ankle));
        const landing = _ankle.y + Math.sqrt(R * R - d * d) - hipRest;
        anticip = Math.min(anticip, a * landing);
      }
    }
    const stanceBound = any ? -k * Math.log(sum) : 0;
    const bound = Math.min(0, stanceBound, stanceBound + Math.min(0, anticip - Math.min(0, stanceBound)));
    // Predicted double-support trough: leading ankle ~lead·v·T_st ahead with
    // the heel-strike roll. The pelvis moves between this trough and the
    // geometric bound; "pendulum participation" sets how much of the vault
    // is expressed (knee flexion at mid-stance absorbs the rest). Staying at
    // or below the bound keeps every contact reachable.
    const ankleTd = p.foot.ankleHeight + p.foot.heelBack * Math.sin(gait.heelStrikePitch);
    const trough = Math.min(0, ankleTd + Math.sqrt(Math.max(0.1, R * R - lead * lead)) - hipRest);
    const k2 = clamp(this.params.pendulum * params.bounceGain, 0, 1);
    let walk = Math.min(bound, trough + (bound - trough) * k2);
    walk -= crouch;

    // --- running: geometric touchdown height + spring-mass ------------------------
    let run = 0;
    if (r > 0) {
      // Touchdown geometry: the foot lands `lead` ahead of the hip (same rule
      // as step placement), leg nearly extended.
      const ankleTd = p.foot.ankleHeight * 1.1;
      const base = ankleTd + Math.sqrt(Math.max(0.1, R * R - lead * lead)) - hipRest;
      const Tf = gait.flightTime;
      const Tst = gait.stanceTime;
      const C = ((g * Tf * Tst) / (2 * Math.PI) + 0.012) * this.params.compression * params.compressionGain;
      run = Math.min(0, base) - crouch;
      let inStance = false;
      for (const f of loc.feet) {
        if (f.mode === 'stance') {
          run -= C * Math.sin(Math.PI * clamp(f.stanceProgress, 0, 1));
          inStance = true;
        }
      }
      if (!inStance) {
        let since = Infinity, remain = Infinity;
        for (const f of loc.feet) {
          if (f.mode !== 'swing') continue;
          since = Math.min(since, f.swingTime);
          remain = Math.min(remain, (1 - f.swing.progress) * gait.swingTime);
        }
        if (Number.isFinite(since) && Number.isFinite(remain)) run += 0.5 * g * since * remain * params.bounceGain;
      }
    }

    const standing = -0.008;
    this.offset = lerp(standing, lerp(walk, run, r), engage);
    out.pelvisOffset(0, this.offset, 0, 1, this.priority);
    this.activity = clamp(Math.abs(this.offset) / 0.05, 0, 1);
  }
}
