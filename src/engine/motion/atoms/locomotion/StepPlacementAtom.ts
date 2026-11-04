import { Vec3 } from '../../../math/Vec3';
import { angleDelta, clamp, lerp } from '../../../math/scalar';
import { lipmOmega } from '../../../physics/Support';
import type { MotionContext } from '../../../state/MotionContext';
import { TOE_OUT } from '../../behaviors/LocomotionBehavior';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

const _pred = new Vec3();
const _target = new Vec3();
const _fallback = new Vec3();
const _rel = new Vec3();
const _cp = new Vec3();

/**
 * Step placement (planner). During each swing it predicts where the body
 * will be at mid-stance of the coming step and places the foot there
 * (a Raibert-style neutral point with trajectory prediction, so curved paths and
 * acceleration are anticipated). A capture-point term moves the step toward
 * the instantaneous capture point when the COM deviates from the plan, which
 * is what produces recovery steps after a push. Steps are constrained to
 * avoid leg crossing and over-long strides.
 */
export class StepPlacementAtom extends MotionAtom {
  readonly id = 'stepPlacement';
  readonly label = 'Step placement';
  readonly category = 'locomotion' as const;
  readonly description = 'Predicts landing targets from velocity, turning and balance (capture point).';
  readonly regions = ['leftLeg', 'rightLeg'] as const;
  readonly produces = ['plan'] as const;
  readonly priority = Priority.Primary;
  override readonly uses = ['locomotion.feet', 'root.prediction', 'body.capturePoint'];

  constructor() {
    super();
    this.defineParams([
      { key: 'lead', label: 'Touchdown lead (stance fraction)', min: 0.2, max: 0.6, step: 0.01, default: 0.4 },
      { key: 'balanceGain', label: 'Capture-point gain', min: 0, max: 1.5, step: 0.05, default: 0.6 },
      { key: 'retarget', label: 'Mid-swing retarget rate', min: 0, max: 30, step: 1, default: 14 },
      { key: 'minWidth', label: 'Min step width (m)', min: 0, max: 0.2, step: 0.005, default: 0.06 },
    ]);
  }

  override plan(ctx: MotionContext, dt: number): void {
    const loc = ctx.state.locomotion;
    const root = ctx.state.root;
    const gait = loc.gait;
    const w = this.gain;
    let active = 0;
    for (let i = 0; i < 2; i++) {
      const f = loc.feet[i];
      if (f.mode !== 'swing') continue;
      active = 1;
      const other = loc.feet[1 - i];
      const u = f.swing.progress;
      const tRemain = (1 - u) * Math.max(0.1, gait.swingTime);
      // Land so the hip passes over the foot after `lead` of the stance: real
      // gait lands ~0.4 ahead (shorter leading leg angle than trailing).
      const tMid = tRemain + gait.stanceTime * this.params.lead;
      const desiredSpeed = ctx.intent.desiredVelocity.length();
      const predYaw = root.predict(tMid, ctx.state.mode === 'locomotion' ? desiredSpeed : 0, ctx.rootLimits, _pred);
      const width = gait.stepWidth;
      _target.set(f.sign * width * 0.5, 0, 0).rotateY(predYaw).add(_pred);

      // Capture-point correction from the measured COM state.
      const body = ctx.state.body;
      if (body.initialized) {
        const omega = lipmOmega(ctx.physics.gravity, Math.max(0.5, body.com.y - f.anchor.y));
        // Planned capture point uses the root velocity; the residual is the
        // part of the COM motion the plan does not account for.
        _cp.set(
          body.capturePoint.x - (root.position.x + root.velocity.x / omega),
          0,
          body.capturePoint.z - (root.position.z + root.velocity.z / omega),
        );
        _cp.clampLength(0.25);
        _target.addScaled(_cp, this.params.balanceGain * ctx.physics.balanceGain);
      }

      // Constraints relative to the stance foot (in predicted heading frame).
      if (other.mode === 'stance') {
        _rel.subVectors(_target, other.anchor).rotateY(-predYaw);
        const minW = this.params.minWidth * (1 - 0.6 * loc.runBlend);
        if (f.sign * _rel.x < minW) _rel.x = f.sign * minW;
        const maxStep = ctx.skeleton.proportions.legLength * lerp(1.15, 2.3, loc.runBlend);
        const len = Math.hypot(_rel.x, _rel.z);
        if (len > maxStep) {
          _rel.x *= maxStep / len;
          _rel.z *= maxStep / len;
        }
        _rel.y = 0;
        _target.copy(_rel).rotateY(predYaw).add(other.anchor);
      }

      // Fallback (no prediction): under the current hip.
      _fallback.set(f.sign * width * 0.5, 0, 0).rotateY(root.yaw).add(root.position);
      _target.lerpVectors(_fallback, _target, clamp(w, 0, 1));
      _target.y = ctx.terrain.heightAt(_target.x, _target.z);

      // Retarget smoothly; freeze progressively toward touchdown.
      const k = Math.min(1, dt * this.params.retarget * Math.max(0, 1 - u) * 1.6);
      const first = f.swingTime <= dt * 1.01;
      if (first) f.swing.target.copy(_target);
      else f.swing.target.lerp(_target, k);
      const yawTarget = predYaw + f.sign * TOE_OUT;
      f.swing.targetYaw = first ? yawTarget : f.swing.targetYaw + angleDelta(f.swing.targetYaw, yawTarget) * k;
    }
    this.activity = active * w;
  }

  evaluate(): void {}
}
