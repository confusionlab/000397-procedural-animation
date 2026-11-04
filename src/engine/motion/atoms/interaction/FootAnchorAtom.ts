import { Quat } from '../../../math/Quat';
import { Vec3 } from '../../../math/Vec3';
import { approach, smoothstep } from '../../../math/scalar';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

const _goal = new Vec3();
const _q = new Quat();

/**
 * Foot anchoring: pins a foot to a user target (e.g. resting a foot on a
 * step). The locomotion coordinator is told the foot is pinned so it will not
 * lift it; on release, a foot left near the ground becomes the new stance
 * anchor, otherwise it steps back down to a neutral placement.
 */
export class FootAnchorAtom extends MotionAtom {
  readonly id: string;
  readonly label: string;
  readonly category = 'interaction' as const;
  readonly description = 'User-pinned foot target overriding stance/swing (with re-planting on release).';
  readonly regions: readonly ('leftLeg' | 'rightLeg')[];
  readonly produces = ['effector', 'plan'] as const;
  readonly priority = Priority.Constraint;
  private blend = 0;
  private ramp = 0;
  private readonly start = new Vec3();
  private readonly last = new Vec3();
  private had = false;
  private readonly index: 0 | 1;

  constructor(readonly effector: 'leftFoot' | 'rightFoot') {
    super();
    this.index = effector === 'leftFoot' ? 0 : 1;
    this.id = effector === 'leftFoot' ? 'anchorLeftFoot' : 'anchorRightFoot';
    this.label = effector === 'leftFoot' ? 'Foot anchor (left)' : 'Foot anchor (right)';
    this.regions = [effector === 'leftFoot' ? 'leftLeg' : 'rightLeg'];
    this.defineParams([{ key: 'engageTime', label: 'Engage time (s)', min: 0.1, max: 2, step: 0.05, default: 0.45 }]);
  }

  override plan(ctx: MotionContext, dt: number): void {
    const target = ctx.intent.anchors[this.effector];
    const f = ctx.state.locomotion.feet[this.index];
    if (target && !this.had) this.start.copy(f.anklePosition);
    if (target) this.last.copy(target);
    if (!target && this.had) {
      // Released: re-plant where it is if close to the ground, else step down.
      const ground = ctx.terrain.heightAt(this.last.x, this.last.z);
      if (this.last.y - ground < ctx.skeleton.proportions.foot.ankleHeight * 1.6) {
        f.anchor.set(this.last.x, ground, this.last.z);
        f.mode = 'stance';
        f.stanceTime = 0;
        f.relock = true;
      }
    }
    this.had = !!target;
    f.pinned = !!target;
    this.ramp = approach(this.ramp, target ? 1 : 0, dt / this.params.engageTime);
    this.blend = smoothstep(0, 1, this.ramp);
    ctx.state.anchored[this.effector] = this.blend > 0.5;
  }

  evaluate(ctx: MotionContext, _dt: number, out: ContributionBuffer): void {
    if (this.blend <= 1e-4) {
      this.activity = 0;
      return;
    }
    const f = ctx.state.locomotion.feet[this.index];
    _goal.lerpVectors(this.start, this.last, smoothstep(0, 1, this.ramp));
    _q.setFromYaw(f.yaw);
    out.effector(this.effector, _goal, _q, 0.8, this.blend, this.priority, 'contact');
    this.activity = this.blend;
  }
}
