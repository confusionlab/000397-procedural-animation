import { Vec3 } from '../../../math/Vec3';
import { approach, minJerk, smoothstep } from '../../../math/scalar';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

const _goal = new Vec3();

/**
 * Hand anchoring: a persistent world-space hand constraint (e.g. holding a
 * rail or a door handle) at constraint priority. It engages from the current
 * hand position, keeps the hand fixed while the body moves, and releases
 * itself (fading back to FK) when the anchor gets beyond reach.
 */
export class HandAnchorAtom extends MotionAtom {
  readonly id: string;
  readonly label: string;
  readonly category = 'interaction' as const;
  readonly description = 'Persistent world-space hand constraint with auto-release beyond reach.';
  readonly regions: readonly ('leftArm' | 'rightArm')[];
  readonly produces = ['effector', 'claim'] as const;
  readonly priority = Priority.Constraint + 20;
  override readonly uses = ['intent.anchors'];
  private hand = -1;
  private shoulder = -1;
  private blend = 0;
  private ramp = 0;
  private readonly start = new Vec3();
  private readonly anchor = new Vec3();
  private had = false;
  /** Set when the constraint released itself (stretched). */
  released = false;

  constructor(readonly effector: 'leftHand' | 'rightHand') {
    super();
    this.id = effector === 'leftHand' ? 'anchorLeftHand' : 'anchorRightHand';
    this.label = effector === 'leftHand' ? 'Hand anchor (left)' : 'Hand anchor (right)';
    this.regions = [effector === 'leftHand' ? 'leftArm' : 'rightArm'];
    this.defineParams([
      { key: 'engageTime', label: 'Engage time (s)', min: 0.1, max: 2, step: 0.05, default: 0.6 },
      { key: 'releaseRatio', label: 'Auto-release stretch', min: 0.9, max: 1.6, step: 0.01, default: 1.08 },
    ]);
  }

  override initialize(ctx: MotionContext): void {
    this.hand = ctx.skeleton.req(this.effector);
    this.shoulder = ctx.skeleton.req(this.effector === 'leftHand' ? 'leftUpperArm' : 'rightUpperArm');
  }

  evaluate(ctx: MotionContext, dt: number, out: ContributionBuffer): void {
    const target = ctx.intent.anchors[this.effector];
    const w = ctx.lastWorld;
    if (target && !this.had) {
      this.start.copy(w.position[this.hand]);
      this.released = false;
    }
    if (target) this.anchor.copy(target);
    this.had = !!target;
    this.ramp = approach(this.ramp, target ? 1 : 0, dt / this.params.engageTime);
    this.blend = smoothstep(0, 1, this.ramp);
    ctx.state.anchored[this.effector] = this.blend > 0.5;
    if (target) ctx.state.grip[this.effector] = Math.max(ctx.state.grip[this.effector], smoothstep(0.7, 1, this.ramp));
    if (this.blend <= 1e-4) {
      this.activity = 0;
      return;
    }
    // Auto-release when the anchor is out of reach.
    const reach = ctx.skeleton.proportions.armLength;
    if (target && w.position[this.shoulder].distanceTo(this.anchor) > reach * this.params.releaseRatio) {
      ctx.intent.anchors[this.effector] = null;
      this.released = true;
    }
    _goal.lerpVectors(this.start, this.anchor, target ? minJerk(this.ramp) : 1);
    out.effector(this.effector, _goal, null, 0, this.blend, this.priority, 'contact');
    out.claim(this.effector === 'leftHand' ? 'leftArm' : 'rightArm', this.blend, Priority.Secondary);
    this.activity = this.blend;
  }
}
