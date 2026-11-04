import { Quat } from '../../../math/Quat';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

const _q = new Quat();

/**
 * Head stabilization: a world-space orientation goal that keeps the head
 * level and pointed along the heading regardless of trunk rotation, lean and
 * bounce (vestibulo-collic behavior). Implemented as a task-space goal over
 * neck → head, so it composes with gaze (higher priority overrides it).
 */
export class HeadStabilizationAtom extends MotionAtom {
  readonly id = 'headStabilization';
  readonly label = 'Head stabilization';
  readonly category = 'locomotion' as const;
  readonly description = 'Keeps the head level and facing the heading; cancels trunk rotation/lean.';
  readonly regions = ['neck', 'head'] as const;
  readonly produces = ['orientation'] as const;
  readonly priority = Priority.Secondary + 30;
  private chain: number[] = [];
  private shares: number[] = [];

  constructor() {
    super();
    this.defineParams([
      { key: 'strength', label: 'Strength', min: 0, max: 1, step: 0.05, default: 0.75 },
      { key: 'neckShare', label: 'Neck share', min: 0, max: 1, step: 0.05, default: 0.45 },
    ]);
  }

  override initialize(ctx: MotionContext): void {
    const s = ctx.skeleton;
    this.chain = [s.index('neck'), s.req('head')].filter((i) => i >= 0);
    this.shares = this.chain.length === 2 ? [0.45, 0.55] : [1];
  }

  evaluate(ctx: MotionContext, _dt: number, out: ContributionBuffer): void {
    if (this.chain.length === 2) {
      this.shares[0] = this.params.neckShare;
      this.shares[1] = 1 - this.params.neckShare;
    }
    _q.setFromYawPitchRoll(ctx.state.root.yaw, ctx.params.headPitch, 0);
    out.orientRotation(this.chain, this.shares, _q, this.params.strength, this.priority);
    this.activity = this.params.strength;
  }
}
