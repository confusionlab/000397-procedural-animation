import { Vec3 } from '../../../math/Vec3';
import { angleDelta, minJerk, skewedBump, smoothstep } from '../../../math/scalar';
import { footPoseFromContact } from '../../../locomotion/FootState';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

const _anchor = new Vec3();
const _toe = new Vec3();
const _hip = new Vec3();
const _rel = new Vec3();

/**
 * Swing-foot trajectory. The foot travels from its lift-off contact to the
 * (continuously refined) landing target along an analytic path:
 *  - horizontal: minimum-jerk profile (bell-shaped velocity, zero velocity
 *    at touchdown → no landing slide); running delays forward travel so the
 *    heel recovers up behind the body first,
 *  - vertical: a skewed lift bump peaking early in swing,
 *  - orientation: yaw interpolation plus the pitch from the foot-roll atom,
 *    evaluated through the same rolling-contact geometry as stance, so the
 *    pose at lift-off and touchdown matches the stance pose exactly.
 */
export class SwingTrajectoryAtom extends MotionAtom {
  readonly id = 'swingTrajectory';
  readonly label = 'Swing-foot trajectory';
  readonly category = 'locomotion' as const;
  readonly description = 'Min-jerk swing path with ground clearance and rolling-contact orientation.';
  readonly regions = ['leftLeg', 'rightLeg'] as const;
  readonly produces = ['plan', 'effector'] as const;
  readonly priority = Priority.Primary;
  override readonly uses = ['locomotion.feet', 'locomotion.gait'];

  constructor() {
    super();
    this.defineParams([
      { key: 'clearance', label: 'Clearance scale', min: 0, max: 2.5, step: 0.05, default: 1 },
      { key: 'minToeClearance', label: 'Min toe clearance (m)', min: 0, max: 0.05, step: 0.002, default: 0.012 },
    ]);
  }

  private hips: [number, number] = [-1, -1];

  override initialize(ctx: MotionContext): void {
    this.hips = [ctx.skeleton.req('leftUpperLeg'), ctx.skeleton.req('rightUpperLeg')];
  }

  override plan(ctx: MotionContext): void {
    const loc = ctx.state.locomotion;
    const gait = loc.gait;
    const geo = ctx.skeleton.proportions.foot;
    for (const f of loc.feet) {
      if (f.mode !== 'swing') continue;
      const u = f.swing.progress;
      const sh = minJerk(Math.pow(u, gait.swingDelay));
      _anchor.lerpVectors(f.swing.from, f.swing.target, sh);
      const yaw = f.swing.fromYaw + angleDelta(f.swing.fromYaw, f.swing.targetYaw) * minJerk(u);
      footPoseFromContact(_anchor, yaw, f.pitch, geo, f.anklePosition, f.footRotation);
      // Scale lift with step length so tiny settling steps stay low.
      const travel = f.swing.from.distanceToXZ(f.swing.target);
      const lenScale = Math.min(1, 0.35 + travel / 0.5);
      const lift = f.swing.lift * this.params.clearance * lenScale * skewedBump(u, gait.clearancePeak);
      f.anklePosition.y += lift;
      // A foot cannot be farther from its hip than the leg reaches: pull the
      // path toward the hip (the knee folds — the running heel kick).
      const hipIdx = f.side === 'left' ? this.hips[0] : this.hips[1];
      _hip.copy(ctx.lastWorld.position[hipIdx]).addScaled(ctx.state.root.velocity, ctx.dt);
      _rel.subVectors(f.anklePosition, _hip);
      // Start at the contact reach and tighten over early swing (continuous at lift-off).
      const reach = ctx.skeleton.proportions.legLength * (0.993 - 0.028 * smoothstep(0, 0.3, u));
      const len = _rel.length();
      if (len > reach) {
        // Rotate up about the hip (keep horizontal direction, raise the foot).
        const h = Math.hypot(_rel.x, _rel.z);
        const hMax = Math.min(h, reach * 0.995);
        const k = hMax / Math.max(h, 1e-6);
        _rel.x *= k;
        _rel.z *= k;
        _rel.y = -Math.sqrt(Math.max(0, reach * reach - hMax * hMax));
        f.anklePosition.addVectors(_hip, _rel);
      }
      // Keep the toe tip above ground.
      // With the heel up the toes are bent at the ball, so the ball is the lowest point.
      _toe.set(0, -geo.ankleHeight, f.pitch < 0 ? geo.ballForward : geo.toeForward).applyQuat(f.footRotation).add(f.anklePosition);
      const ground = ctx.terrain.heightAt(_toe.x, _toe.z);
      const minClear = this.params.minToeClearance * Math.sin(Math.PI * u);
      if (_toe.y < ground + minClear) f.anklePosition.y += ground + minClear - _toe.y;
    }
  }

  evaluate(ctx: MotionContext, _dt: number, out: ContributionBuffer): void {
    const loc = ctx.state.locomotion;
    let act = 0;
    for (const f of loc.feet) {
      if (f.mode !== 'swing') continue;
      out.effector(f.side === 'left' ? 'leftFoot' : 'rightFoot', f.anklePosition, f.footRotation, 1, 1, this.priority, 'goal');
      act = 1;
    }
    this.activity = act;
  }
}
