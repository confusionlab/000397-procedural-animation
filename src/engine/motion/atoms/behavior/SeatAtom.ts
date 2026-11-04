import { Quat } from '../../../math/Quat';
import { Vec3 } from '../../../math/Vec3';
import { DEG } from '../../../math/scalar';
import type { MotionContext } from '../../../state/MotionContext';
import type { SitBehavior } from '../../behaviors/SitBehavior';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

const _p = new Vec3();
const _goal = new Vec3();
const _fwd = new Vec3();
const _q = new Quat();
const _restFingers = new Vec3();
const _palm = new Vec3(0, -1, 0);
const _down = new Vec3(0, -1, 0);

/**
 * Seat contact & sitting posture. Realizes the SitBehavior plan: pelvis path
 * (absolute target that claims the pelvis from gait/balance atoms), the
 * balance-driven trunk flexion (split between hip flexion and spine), and
 * resting the hands on the thighs (task-space goals). Leg flexion is not
 * authored at all: it emerges from leg IK holding the planted feet.
 */
export class SeatAtom extends MotionAtom {
  readonly id = 'seat';
  readonly label = 'Seat contact (sit/stand)';
  readonly category = 'behavior' as const;
  readonly description = 'Pelvis path onto/off the seat, balance-driven trunk lean, hands on thighs.';
  readonly regions = ['pelvis', 'spine', 'leftArm', 'rightArm'] as const;
  readonly produces = ['pelvis', 'joint', 'effector', 'claim'] as const;
  readonly priority = Priority.Balance - 1;
  override readonly uses = ['behavior.sit'];
  private spine: number[] = [];
  private legs: { upper: number; lower: number; side: number }[] = [];

  constructor(readonly sit: SitBehavior) {
    super();
  }

  override initialize(ctx: MotionContext): void {
    const s = ctx.skeleton;
    this.spine = [s.index('spine'), s.index('chest'), s.index('upperChest')].filter((i) => i >= 0);
    this.legs = [
      { upper: s.req('leftUpperLeg'), lower: s.req('leftLowerLeg'), side: 1 },
      { upper: s.req('rightUpperLeg'), lower: s.req('rightLowerLeg'), side: -1 },
    ];
  }

  evaluate(ctx: MotionContext, _dt: number, out: ContributionBuffer): void {
    const b = this.sit.blend;
    if (b <= 1e-4) {
      this.activity = 0;
      return;
    }
    out.claim('pelvis', b, this.priority);
    out.pelvisTarget(this.sit.pelvis, b, this.priority);
    // Trunk flexion: ~45% at the hip (pelvis tilt), rest along the spine.
    const lean = this.sit.trunkLean;
    const seatedTilt = -9 * DEG * this.sit.seatSupport * (0.5 + ctx.style.relaxation);
    out.rotateAxis(0, Vec3.X, (lean * 0.45 + seatedTilt) * b, 1, this.priority);
    const n = this.spine.length;
    for (const i of this.spine) out.rotateAxis(i, Vec3.X, ((lean * 0.55 - seatedTilt * 0.6) / n) * b, 1, this.priority);

    // Hands rest on the thighs.
    const h = this.sit.handsOnThighs * b;
    if (h > 1e-3) {
      const w = ctx.lastWorld;
      _fwd.set(0, 0, 1).rotateY(ctx.state.root.yaw);
      for (const leg of this.legs) {
        _p.lerpVectors(w.position[leg.upper], w.position[leg.lower], 0.62);
        _goal.copy(_p);
        _goal.y += 0.075 * (ctx.skeleton.proportions.height / 1.75);
        _goal.addScaled(_fwd, -0.03);
        _restFingers.set(leg.side, 0, 0);
        _q.setFromFramePair(_restFingers, _palm, _fwd, _down);
        out.effector(leg.side > 0 ? 'leftHand' : 'rightHand', _goal, _q, 0.7, h, Priority.Primary + 30, 'goal');
        out.claim(leg.side > 0 ? 'leftArm' : 'rightArm', h, Priority.Secondary);
      }
    }
    this.activity = b;
  }
}
