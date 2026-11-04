import { Vec3 } from '../../../math/Vec3';
import { DEG, clamp, lerp, smoothstep } from '../../../math/scalar';
import { Spring } from '../../../math/Spring';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { gaitDrive } from '../common';
import { MotionAtom } from '../MotionAtom';

/**
 * Arm swing, coordinated with the legs but separately adjustable.
 *
 * The drive is the actual forward separation of the feet (contralateral:
 * the left arm goes forward with the right leg). The commanded shoulder angle
 * passes through a lightly under-damped spring per arm, modelling the arm's
 * partly passive pendular behavior: follow-through on stops and slight lag.
 * Elbow flexion grows with speed and transitions to the ~90° running carry.
 * An interaction that claims an arm region (reach, hold) suppresses this
 * atom for that arm only.
 */
export class ArmSwingAtom extends MotionAtom {
  readonly id = 'armSwing';
  readonly label = 'Arm swing';
  readonly category = 'locomotion' as const;
  readonly description = 'Contralateral, spring-damped shoulder swing with speed-dependent elbow carry.';
  readonly regions = ['leftArm', 'rightArm'] as const;
  readonly produces = ['joint'] as const;
  readonly priority = Priority.Secondary + 20;
  override readonly uses = ['locomotion.feet', 'locomotion.runBlend'];
  private readonly springs = [new Spring(0, 1.6, 0.6), new Spring(0, 1.6, 0.6)];
  private readonly elbowSprings = [new Spring(0, 2.4, 0.8), new Spring(0, 2.4, 0.8)];
  private idx: { upper: number; lower: number; hand: number; side: number }[] = [];
  readonly angles = [0, 0];

  constructor() {
    super();
    this.defineParams([
      { key: 'amplitude', label: 'Amplitude scale', min: 0, max: 2.5, step: 0.05, default: 1 },
      { key: 'forwardBias', label: 'Forward bias (deg)', min: -15, max: 25, step: 0.5, default: 3 },
      { key: 'elbow', label: 'Elbow carry scale', min: 0, max: 2, step: 0.05, default: 1 },
      { key: 'stiffness', label: 'Spring frequency (Hz)', min: 0.5, max: 6, step: 0.1, default: 1.9 },
      { key: 'damping', label: 'Spring damping', min: 0.1, max: 1.5, step: 0.05, default: 0.62 },
    ]);
  }

  override initialize(ctx: MotionContext): void {
    const s = ctx.skeleton;
    this.idx = [
      { upper: s.req('leftUpperArm'), lower: s.req('leftLowerArm'), hand: s.req('leftHand'), side: 1 },
      { upper: s.req('rightUpperArm'), lower: s.req('rightLowerArm'), hand: s.req('rightHand'), side: -1 },
    ];
  }

  override reset(): void {
    for (const s of this.springs) s.reset(0);
  }

  evaluate(ctx: MotionContext, dt: number, out: ContributionBuffer): void {
    const loc = ctx.state.locomotion;
    const p = ctx.params;
    const v = ctx.state.root.speed;
    const r = loc.runBlend;
    const drive = gaitDrive(ctx); // +1: left foot ahead
    const act = loc.activity;
    const walkAmp = (4 + 9.5 * Math.min(v, 2.2)) * DEG;
    const runAmp = (26 + 4 * Math.min(v, 6)) * DEG;
    const amp = lerp(walkAmp, runAmp, r) * p.armSwingGain * this.params.amplitude * act;
    const bias = (this.params.forwardBias + 6 * r) * DEG * (0.3 + 0.7 * act);
    const freq = this.params.stiffness * (0.75 + 0.25 * p.secondaryGain ** -0.5) + loc.gait.cycleRate * 0.8;
    let a = 0;
    for (let i = 0; i < 2; i++) {
      const arm = this.idx[i];
      // Left arm forward when the right foot is ahead (drive < 0).
      const target = bias - arm.side * drive * amp;
      const sp = this.springs[i];
      sp.frequency = freq;
      sp.damping = this.params.damping;
      const ang = sp.update(target, dt);
      this.angles[i] = ang;
      // Shoulder flexion: rotation about the parent's lateral axis (-X = forward).
      out.rotateAxis(arm.upper, Vec3.X, -ang, 1, this.priority);
      // Slight outward carry when running so hands clear the hips.
      out.rotateAxis(arm.upper, Vec3.Z, arm.side * 4 * DEG * r, 1, this.priority);
      // Elbow: flex more on the forward swing; ~85 deg carry when running.
      const fwd = Math.max(0, ang) / Math.max(1e-3, amp + 0.2);
      const elbowWalk = (4 + 8 * smoothstep(0.3, 2, v) + 7 * fwd) * DEG;
      const elbowRun = (78 + 22 * clamp((ang - bias) / Math.max(1e-3, amp), -1, 1)) * DEG;
      const es = this.elbowSprings[i];
      es.frequency = freq * 1.4;
      const elbow = es.update(lerp(elbowWalk * act, elbowRun, r) * p.elbowBend * this.params.elbow, dt);
      out.rotateAxis(arm.lower, arm.side > 0 ? NEG_Y : Vec3.Y, elbow, 1, this.priority);
      // Forward swing crosses slightly toward the midline (running).
      out.rotateAxis(arm.upper, Vec3.Y, -arm.side * Math.max(0, ang) * 0.35 * r, 1, this.priority);
      a = Math.max(a, Math.abs(ang) / (25 * DEG));
    }
    this.activity = clamp(a, 0, 1);
  }
}

const NEG_Y = new Vec3(0, -1, 0);
