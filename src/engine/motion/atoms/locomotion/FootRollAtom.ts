import { DEG, clamp01, smoothstep } from '../../../math/scalar';
import type { MotionContext } from '../../../state/MotionContext';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

/**
 * Foot roll & push-off (planner). Generates the foot pitch over stance and
 * swing: heel strike (toes up, pivot on heel) → foot flat → heel rise (pivot
 * on the ball, toes stay on the ground) → toe-off, then recovery to a
 * dorsiflexed landing posture during swing. The contact atom turns pitch into
 * an ankle pose that keeps the active pivot fixed in world space.
 */
export class FootRollAtom extends MotionAtom {
  readonly id = 'footRoll';
  readonly label = 'Foot roll / push-off';
  readonly category = 'locomotion' as const;
  readonly description = 'Heel-strike → flat → heel-rise → toe-off rolling contact with virtual heel/ball pivots.';
  readonly regions = ['leftLeg', 'rightLeg'] as const;
  readonly produces = ['plan'] as const;
  readonly priority = Priority.Primary;
  override readonly uses = ['locomotion.feet', 'locomotion.gait'];

  constructor() {
    super();
    this.defineParams([
      { key: 'heelStrike', label: 'Heel strike scale', min: 0, max: 2, step: 0.05, default: 1 },
      { key: 'pushOff', label: 'Push-off scale', min: 0, max: 2, step: 0.05, default: 1 },
      { key: 'swingDorsiflex', label: 'Swing dorsiflexion (deg)', min: 0, max: 25, step: 1, default: 8 },
    ]);
  }

  override plan(ctx: MotionContext): void {
    const loc = ctx.state.locomotion;
    const gait = loc.gait;
    const g = Math.min(1.5, this.gain);
    const hs = gait.heelStrikePitch * this.params.heelStrike;
    const to = gait.toeOffPitch * this.params.pushOff;
    let act = 0;
    for (const f of loc.feet) {
      if (f.mode === 'stance') {
        const s = f.stanceProgress;
        let pitch = 0;
        if (s < gait.footFlatAt) pitch = hs * (1 - smoothstep(0, gait.footFlatAt, s));
        else if (s > gait.heelOffAt) {
          const u = clamp01((s - gait.heelOffAt) / (1 - gait.heelOffAt));
          pitch = -to * Math.pow(u, 1.5);
        }
        f.pitch = pitch * g * loc.rollScale;
        f.toeAngle = Math.max(0, -f.pitch);
      } else if (f.mode === 'swing') {
        const u = f.swing.progress;
        const fromPitch = f.swing.fromPitch;
        const recover = 1 - smoothstep(0, 0.5, u);
        const land = smoothstep(0.5, 1, u);
        const bump = Math.sin(Math.PI * u) * this.params.swingDorsiflex * DEG * (1 - 0.5 * loc.runBlend);
        f.pitch = fromPitch * recover + (hs * g * loc.rollScale) * land + bump * g * (1 - land * 0.5);
        f.toeAngle = Math.max(0, -fromPitch) * (1 - smoothstep(0, 0.35, u));
      }
      act = Math.max(act, Math.abs(f.pitch) / (40 * DEG));
    }
    this.activity = clamp01(act);
  }

  evaluate(): void {}
}
