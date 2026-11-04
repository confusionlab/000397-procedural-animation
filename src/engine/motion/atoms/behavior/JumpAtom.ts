import { Vec3 } from '../../../math/Vec3';
import { DEG, smoothstep } from '../../../math/scalar';
import { footPoseFromContact } from '../../../locomotion/FootState';
import type { MotionContext } from '../../../state/MotionContext';
import type { JumpBehavior } from '../../behaviors/JumpBehavior';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

const _hip = new Vec3();
const _anchor = new Vec3();

/**
 * Jump realization: pelvis height from the JumpBehavior's ballistic/absorption
 * model, trunk flexion, coordinated arm swing (back during the countermovement,
 * up through take-off) and free-foot targets during flight (tucked under the
 * hips, leading slightly in the travel direction for landing).
 */
export class JumpAtom extends MotionAtom {
  readonly id = 'jump';
  readonly label = 'Jump (crouch / flight / land)';
  readonly category = 'behavior' as const;
  readonly description = 'Countermovement, ballistic flight, landing absorption; flight foot targets.';
  readonly regions = ['pelvis', 'spine', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'] as const;
  readonly produces = ['plan', 'pelvis', 'joint', 'effector', 'claim'] as const;
  readonly priority = Priority.Balance - 2;
  override readonly uses = ['behavior.jump', 'locomotion.feet'];
  private spine: number[] = [];
  private arms: { upper: number; lower: number; side: number }[] = [];
  private readonly target = new Vec3();

  constructor(readonly jump: JumpBehavior) {
    super();
  }

  override initialize(ctx: MotionContext): void {
    const s = ctx.skeleton;
    this.spine = [s.index('spine'), s.index('chest'), s.index('upperChest')].filter((i) => i >= 0);
    this.arms = [
      { upper: s.req('leftUpperArm'), lower: s.req('leftLowerArm'), side: 1 },
      { upper: s.req('rightUpperArm'), lower: s.req('rightLowerArm'), side: -1 },
    ];
  }

  /** Flight foot targets (after foot roll, before contact/swing planners). */
  override plan(ctx: MotionContext): void {
    const j = this.jump;
    // Foot pitch overrides run after the foot-roll planner (push-off on the
    // toes, pointed feet in flight, forefoot-first landing).
    if (j.phase === 'push' || j.phase === 'flight' || j.phase === 'land') {
      for (const f of ctx.state.locomotion.feet) f.pitch = j.footPitch;
    }
    if (j.phase !== 'flight') return;
    const root = ctx.state.root;
    const p = ctx.skeleton.proportions;
    const geo = p.foot;
    const hipsY = p.hipsHeight + j.offset;
    const L = p.legLength;
    for (const f of ctx.state.locomotion.feet) {
      if (f.mode !== 'air') continue;
      _hip.set(f.sign * p.hipWidth * 0.5, 0, 0.0).rotateY(root.yaw).add(root.position);
      const legReach = L * (0.97 - 0.32 * j.tuck);
      // Lead the feet slightly along the travel direction for landing.
      _anchor.set(_hip.x + root.velocity.x * 0.06, 0, _hip.z + root.velocity.z * 0.06);
      footPoseFromContact(_anchor, f.yaw, f.pitch, geo, f.anklePosition, f.footRotation);
      const hipJointY = hipsY - (p.hipsHeight - p.hipJointHeight);
      f.anklePosition.y = hipJointY - legReach;
      // Leave the take-off pose smoothly instead of jumping to the tuck.
      const k = smoothstep(0, 0.16, j.t);
      f.anklePosition.lerpVectors(f.swing.from, f.anklePosition, k);
    }
  }

  evaluate(ctx: MotionContext, _dt: number, out: ContributionBuffer): void {
    const j = this.jump;
    const b = j.blend;
    if (b <= 1e-4) {
      this.activity = 0;
      return;
    }
    const p = ctx.skeleton.proportions;
    out.claim('pelvis', b, this.priority);
    this.target.copy(ctx.skeleton.bones[0].restPosition);
    this.target.y = p.hipsHeight + j.offset;
    out.pelvisTarget(this.target, b, this.priority);
    out.rotateAxis(0, Vec3.X, j.trunkFlex * 0.5 * b, 1, this.priority);
    for (const i of this.spine) out.rotateAxis(i, Vec3.X, (j.trunkFlex * 0.5 * b) / this.spine.length, 1, this.priority);
    for (const a of this.arms) {
      out.rotateAxis(a.upper, Vec3.X, -j.armAngle * b, 1, this.priority);
      out.rotateAxis(a.lower, a.side > 0 ? NEG_Y : Vec3.Y, 20 * DEG * b, 1, this.priority);
    }
    out.claim('leftArm', b * 0.9, Priority.Secondary);
    out.claim('rightArm', b * 0.9, Priority.Secondary);
    for (const f of ctx.state.locomotion.feet) {
      if (f.mode !== 'air') continue;
      out.effector(f.side === 'left' ? 'leftFoot' : 'rightFoot', f.anklePosition, f.footRotation, 1, 1, Priority.Primary, 'goal');
    }
    this.activity = b;
  }
}

const NEG_Y = new Vec3(0, -1, 0);
