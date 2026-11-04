import { Vec3 } from '../../../math/Vec3';
import { DEG, angleDelta } from '../../../math/scalar';
import { footPoseFromContact } from '../../../locomotion/FootState';
import { TOE_OUT } from '../../behaviors/LocomotionBehavior';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

/**
 * Foot stance / contact constraint. A planted foot is a hard constraint at
 * the highest priority: its ankle pose is derived from the fixed ground
 * anchor plus the current roll, so the active pivot (heel, sole or ball)
 * never moves in world space. The pivot point is re-locked whenever the
 * pivot changes so slip diagnostics measure real sliding only.
 *
 * Turning over a planted foot: when the body yaw departs from the foot yaw
 * beyond the ankle/knee twist range, the foot swivels about the ball of the
 * foot (a physically justified contact rotation, as people pivot on the
 * forefoot) instead of twisting the leg or sliding.
 */
const _cp = new Vec3();
const _rel = new Vec3();
const _piv = new Vec3();

export class FootContactAtom extends MotionAtom {
  readonly id = 'footContact';
  readonly label = 'Foot contact lock';
  readonly category = 'locomotion' as const;
  readonly description = 'Hard stance constraint: planted feet keep their world-space contact pivot.';
  readonly regions = ['leftLeg', 'rightLeg'] as const;
  readonly produces = ['plan', 'effector'] as const;
  readonly priority = Priority.Constraint + 10;
  override readonly uses = ['locomotion.feet'];

  constructor() {
    super();
    this.defineParams([{ key: 'swivelLimit', label: 'Swivel limit (deg)', min: 10, max: 90, step: 1, default: 28 }]);
  }

  override plan(ctx: MotionContext): void {
    const geo = ctx.skeleton.proportions.foot;
    const lim = this.params.swivelLimit * DEG;
    for (const f of ctx.state.locomotion.feet) {
      if (f.mode !== 'stance') continue;
      if (!f.pinned) {
        const rel = angleDelta(ctx.state.root.yaw + f.sign * TOE_OUT, f.yaw);
        if (Math.abs(rel) > lim) {
          const delta = (rel > 0 ? lim : -lim) - rel;
          // Swivel about the ball of the foot.
          _cp.set(0, 0, geo.ballForward).rotateY(f.yaw).add(f.anchor);
          _rel.subVectors(f.anchor, _cp).rotateY(delta);
          f.anchor.addVectors(_cp, _rel);
          f.yaw += delta;
          f.relock = true;
        }
      }
      const pivot = footPoseFromContact(f.anchor, f.yaw, f.pitch, geo, f.anklePosition, f.footRotation, f.contactPoint);
      if (pivot !== f.lockedPivot || f.relock) {
        f.relock = false;
        f.lockedPivot = pivot;
        f.lockedContact.copy(f.contactPoint);
      }
      f.pivot = pivot;
    }
  }

  evaluate(ctx: MotionContext, _dt: number, out: ContributionBuffer): void {
    let act = 0;
    for (const f of ctx.state.locomotion.feet) {
      if (f.mode !== 'stance') continue;
      const geo = ctx.skeleton.proportions.foot;
      const pz = f.pivot === 'heel' ? -geo.heelBack : f.pivot === 'ball' ? geo.ballForward : 0;
      _piv.set(0, -geo.ankleHeight, pz);
      out.effector(f.side === 'left' ? 'leftFoot' : 'rightFoot', f.anklePosition, f.footRotation, 1, 1, this.priority, 'contact', null, _piv);
      act = Math.max(act, f.supportWeight);
    }
    this.activity = act > 0 ? 1 : 0;
  }
}
