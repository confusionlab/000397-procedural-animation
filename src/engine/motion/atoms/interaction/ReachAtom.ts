import { Quat } from '../../../math/Quat';
import { Vec3 } from '../../../math/Vec3';
import { approach, clamp01, minJerk, smoothstep } from '../../../math/scalar';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

const _goal = new Vec3();
const _d = new Vec3();
const _n = new Vec3();
const _rest = new Vec3();
const _palm = new Vec3(0, -1, 0);
const _q = new Quat();
const _shoulder = new Vec3();

/**
 * Hand reaching (FK → IK transition and back).
 *
 * On activation the reach path starts at the hand's *current* world position
 * (taken from the previous final pose), so the IK target initially coincides
 * with the FK hand and nothing snaps. The hand follows a minimum-jerk path
 * with a slight upward arc to the target while the IK weight ramps in; the
 * reach claims the arm, gradually suppressing arm swing for that arm only.
 * Releasing ramps the weight back to 0 from the last solved target. Distant
 * targets recruit the torso; the head glances at the target (low priority so
 * an explicit gaze command wins).
 */
export class ReachAtom extends MotionAtom {
  readonly id: string;
  readonly label: string;
  readonly category = 'interaction' as const;
  readonly description = 'Min-jerk reach to a world target with seamless FK→IK→FK blending.';
  readonly regions: readonly ('leftArm' | 'rightArm' | 'spine' | 'head')[];
  readonly produces = ['effector', 'claim', 'orientation'] as const;
  readonly priority = Priority.Primary + 10;
  override readonly uses = ['intent.reach'];
  private hand = -1;
  private upperArm = -1;
  private chestChain: number[] = [];
  private chestShares: number[] = [];
  private headChain: number[] = [];
  private headShares: number[] = [];
  /** Path progress 0..1 and blend weight. */
  progress = 0;
  blend = 0;
  private active = false;
  private readonly start = new Vec3();
  private readonly side: 1 | -1;

  constructor(readonly effector: 'leftHand' | 'rightHand') {
    super();
    this.side = effector === 'leftHand' ? 1 : -1;
    this.id = effector === 'leftHand' ? 'reachLeft' : 'reachRight';
    this.label = effector === 'leftHand' ? 'Reach (left hand)' : 'Reach (right hand)';
    this.regions = [effector === 'leftHand' ? 'leftArm' : 'rightArm', 'spine', 'head'];
    this.defineParams([
      { key: 'arc', label: 'Path arc (m)', min: 0, max: 0.3, step: 0.01, default: 0.06 },
      { key: 'torso', label: 'Torso recruitment', min: 0, max: 1, step: 0.05, default: 0.6 },
      { key: 'look', label: 'Look at target', min: 0, max: 1, step: 0.05, default: 0.6 },
      { key: 'orient', label: 'Palm orientation weight', min: 0, max: 1, step: 0.05, default: 0.6 },
    ]);
  }

  override initialize(ctx: MotionContext): void {
    const s = ctx.skeleton;
    this.hand = s.req(this.effector);
    this.upperArm = s.req(this.effector === 'leftHand' ? 'leftUpperArm' : 'rightUpperArm');
    this.chestChain = [s.index('spine'), s.index('chest'), s.index('upperChest')].filter((i) => i >= 0);
    this.chestShares = this.chestChain.map(() => 1);
    this.headChain = [s.index('neck'), s.req('head')].filter((i) => i >= 0);
    this.headShares = this.headChain.length === 2 ? [0.4, 0.6] : [1];
  }

  override reset(): void {
    this.progress = 0;
    this.blend = 0;
    this.active = false;
  }

  evaluate(ctx: MotionContext, dt: number, out: ContributionBuffer): void {
    const goal = ctx.intent.reach[this.effector];
    const w = ctx.lastWorld;
    const want = goal.active;
    if (want && !this.active) {
      // Begin from the current FK/solved hand position: no snapping.
      this.start.copy(w.position[this.hand]);
      if (this.blend <= 1e-3) this.progress = 0;
    }
    this.active = want;
    const dur = Math.max(0.15, goal.duration);
    this.progress = approach(this.progress, want ? 1 : 0, dt / dur);
    this.blend = smoothstep(0, 1, this.progress);
    ctx.state.grip[this.effector] = want ? smoothstep(0.75, 1, this.progress) : this.progress * 0.5;
    if (this.blend <= 1e-4) {
      this.activity = 0;
      return;
    }
    // The min-jerk path already blends in; after arrival track the target exactly.
    const tracked = goal.target;
    const s = minJerk(this.progress);
    _goal.lerpVectors(this.start, tracked, want ? s : 1);
    _goal.y += this.params.arc * Math.sin(Math.PI * s) * (want ? 1 : 0);

    // Palm orientation: fingers along the reach direction, palm facing medially.
    _shoulder.copy(w.position[this.upperArm]);
    _d.subVectors(_goal, _shoulder);
    const dist = _d.length();
    _d.scale(1 / Math.max(1e-4, dist));
    _n.set(-this.side, 0, 0).rotateY(ctx.state.root.yaw).projectOnPlane(_d).normalize(Vec3.Y);
    _rest.set(this.side, 0, 0);
    _q.setFromFramePair(_rest, _palm, _d, _n);
    out.effector(this.effector, _goal, _q, this.params.orient, this.blend, this.priority, 'goal');
    // Claim at the secondary band: suppresses arm swing, keeps posture/FK base.
    out.claim(this.effector === 'leftHand' ? 'leftArm' : 'rightArm', this.blend, Priority.Secondary);

    // Torso recruitment for targets beyond comfortable reach.
    const arm = ctx.skeleton.proportions.armLength;
    const excess = clamp01((dist - arm * 0.8) / (arm * 0.5));
    if (excess > 0 && this.chestChain.length > 0) {
      _n.subVectors(_goal, w.position[this.chestChain[0]]);
      out.orientDirection(this.chestChain, this.chestShares, _n, this.blend * excess * this.params.torso, this.priority, false);
    }
    // Glance at the target (lower priority than explicit gaze).
    _n.subVectors(_goal, w.position[this.headChain[this.headChain.length - 1]]);
    out.orientDirection(this.headChain, this.headShares, _n, this.blend * this.params.look, Priority.Primary + 20, true);
    this.activity = this.blend;
  }
}
