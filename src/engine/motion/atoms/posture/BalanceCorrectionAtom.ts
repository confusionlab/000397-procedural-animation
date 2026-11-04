import { Vec3 } from '../../../math/Vec3';
import { clamp } from '../../../math/scalar';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

const _e = new Vec3();

/**
 * Balance correction.
 *
 * Quasi-static: closed-loop (integral) control of the pelvis so the measured
 * whole-body COM projects onto the support-weighted centre of the feet. This
 * compensates for anything that shifts mass (reaching, leaning, gaze turns)
 * without knowing about it explicitly.
 *
 * Dynamic: when the capture point leaves the support polygon by more than a
 * margin and the character is not already stepping, it requests a step from
 * the locomotion coordinator; step placement then lands at the capture point.
 */
export class BalanceCorrectionAtom extends MotionAtom {
  readonly id = 'balanceCorrection';
  readonly label = 'Balance correction';
  readonly category = 'posture' as const;
  readonly description = 'COM-over-support integral control (static) and capture-point step triggering (dynamic).';
  readonly regions = ['pelvis'] as const;
  readonly produces = ['pelvis', 'plan'] as const;
  readonly priority = Priority.Balance;
  override readonly uses = ['body.com', 'body.capturePoint', 'body.supportPolygon'];
  readonly offset = new Vec3();
  private outside = 0;

  constructor() {
    super();
    this.defineParams([
      { key: 'gain', label: 'Integral gain (1/s)', min: 0, max: 10, step: 0.1, default: 2.5 },
      { key: 'limit', label: 'Max pelvis shift (m)', min: 0, max: 0.2, step: 0.005, default: 0.07 },
      { key: 'stepTrigger', label: 'Step trigger', min: 0, max: 1, step: 1, default: 1 },
    ]);
  }

  override reset(): void {
    this.offset.set(0, 0, 0);
  }

  override plan(ctx: MotionContext): void {
    const body = ctx.state.body;
    const loc = ctx.state.locomotion;
    if (!body.initialized || this.gain <= 0 || this.params.stepTrigger < 0.5) return;
    if (ctx.state.mode !== 'locomotion') return;
    const bothPlanted = loc.feet[0].mode === 'stance' && loc.feet[1].mode === 'stance';
    // Debounced: the capture point must stay outside the support region.
    const out = bothPlanted && !loc.engaged && body.captureMargin < -ctx.physics.balanceStepMargin;
    this.outside = out ? this.outside + 1 : 0;
    if (this.outside >= 6 && ctx.time > 0.5) {
      loc.balanceStepRequest = true;
      this.outside = 0;
    }
  }

  evaluate(ctx: MotionContext, dt: number, out: ContributionBuffer): void {
    const body = ctx.state.body;
    const loc = ctx.state.locomotion;
    const quasiStatic = 1 - loc.rollScale;
    if (body.initialized && !loc.airborne && ctx.state.mode === 'locomotion') {
      // Error in the root frame (COM → support centre), horizontal only.
      _e.subVectors(body.supportCenter, body.com).rotateY(-ctx.state.root.yaw);
      _e.y = 0;
      const k = this.params.gain * ctx.physics.balanceGain * quasiStatic * dt;
      this.offset.x += _e.x * k;
      this.offset.z += _e.z * k;
    }
    // Leak away while walking (dynamic balance is handled by stepping).
    const leak = Math.exp(-dt * (0.3 + 4 * (1 - quasiStatic)));
    this.offset.scale(leak);
    const lim = this.params.limit;
    this.offset.x = clamp(this.offset.x, -lim, lim);
    this.offset.z = clamp(this.offset.z, -lim, lim);
    out.pelvisOffset(this.offset.x, 0, this.offset.z, 1, this.priority);
    this.activity = clamp(this.offset.length() / 0.03, 0, 1);
  }
}
