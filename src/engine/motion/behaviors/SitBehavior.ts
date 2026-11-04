import { Vec3 } from '../../math/Vec3';
import { DEG, angleDelta, clamp, clamp01, lerp, minJerk, smoothstep } from '../../math/scalar';
import type { Seat } from '../../state/CharacterState';
import type { MotionContext } from '../../state/MotionContext';
import type { Behavior } from './Behavior';

export type SitPhase = 'none' | 'approach' | 'lower' | 'seated' | 'rise';

const _v = new Vec3();

/**
 * Procedural sitting / standing (level-2 behavior).
 *
 * Sit: approach a point in front of the seat (locomotion, with arrival
 * deceleration and final facing), settle the feet, then move the pelvis back
 * and down onto the seat. While the pelvis is unsupported the trunk leans
 * forward by the angle needed to keep the COM over the feet (a static moment
 * balance using segment masses); as seat contact is established the
 * requirement relaxes and the trunk returns upright. Knees and hips bend
 * purely through leg IK against the planted feet.
 *
 * Stand: flex the trunk forward first (momentum transfer), lift off the seat
 * when the COM is over the feet, then extend to standing.
 *
 * The behavior writes a plan (pelvis path, trunk lean, seat contact) that
 * the SeatAtom turns into contributions.
 */
export class SitBehavior implements Behavior {
  readonly id = 'sit';
  readonly label = 'Sit / stand';
  activity = 0;
  phase: SitPhase = 'none';
  seat: Seat | null = null;
  /** Progress within the current transition phase 0..1. */
  progress = 0;
  /** Blend of the seat plan into the body (ramps in/out). */
  blend = 0;
  /** Planned hips position (motion-root frame). */
  readonly pelvis = new Vec3();
  readonly startPelvis = new Vec3();
  readonly seatPelvis = new Vec3();
  readonly standPelvis = new Vec3();
  /** Planned trunk flexion (rad). */
  trunkLean = 0;
  /** 0..1 how much of the body weight the seat carries. */
  seatSupport = 0;
  /** Hands resting on thighs weight. */
  handsOnThighs = 0;
  private claimRamp = 0;

  initialize(): void {}

  update(ctx: MotionContext, dt: number): void {
    const { state, intent, skeleton } = ctx;
    const p = skeleton.proportions;
    const loc = state.locomotion;
    const root = state.root;

    if (intent.sitRequest && (this.phase === 'none' || this.phase === 'approach')) {
      if (this.seat !== intent.sitRequest || this.phase === 'none') {
        this.seat = intent.sitRequest;
        this.phase = 'approach';
        const s = this.seat;
        _v.set(0, 0, s.depth * 0.5 + 0.17 * (p.height / 1.75)).rotateY(s.facingYaw).add(s.position);
        intent.moveTarget = new Vec3(_v.x, 0, _v.z);
        intent.moveTargetRadius = 0.06;
        intent.moveSpeed = 1.1;
        intent.facingYaw = s.facingYaw;
      }
      intent.sitRequest = null;
    }

    const heavy = ctx.style.heaviness;
    const energy = ctx.style.energy;
    switch (this.phase) {
      case 'none':
        break;
      case 'approach': {
        const s = this.seat!;
        const facingOk = Math.abs(angleDelta(root.yaw, s.facingYaw)) < 6 * DEG;
        const planted = loc.feet[0].mode === 'stance' && loc.feet[1].mode === 'stance';
        if (!intent.moveTarget && facingOk && planted && !loc.engaged && root.speed < 0.03) {
          this.phase = 'lower';
          this.progress = 0;
          state.mode = 'sitting';
          loc.holdStepping = true;
          // Plan in the root frame.
          this.startPelvis.copy(ctx.lastWorld.position[0]).sub(root.position).rotateY(-root.yaw);
          _v.set(0, 0, -s.depth * 0.08).rotateY(s.facingYaw).add(s.position).sub(root.position).rotateY(-root.yaw);
          const above = p.hipsHeight - p.hipJointHeight + 0.075 * (p.height / 1.75);
          this.seatPelvis.set(0, s.position.y + above, _v.z);
          this.standPelvis.copy(skeleton.bones[0].restPosition);
          this.pelvis.copy(this.startPelvis);
          this.claimRamp = 0;
        }
        break;
      }
      case 'lower': {
        const dur = lerp(1.9, 1.35, energy) * lerp(0.9, 1.15, heavy);
        this.progress = Math.min(1, this.progress + dt / dur);
        const u = this.progress;
        const h = minJerk(u);
        // Heavier/lower-energy characters "drop" into the seat at the end.
        const plop = lerp(1.0, 1.6, heavy * (1 - energy));
        const v = Math.pow(minJerk(Math.min(1, u * 1.05)), plop);
        this.pelvis.x = lerp(this.startPelvis.x, this.seatPelvis.x, h);
        this.pelvis.z = lerp(this.startPelvis.z, this.seatPelvis.z, h);
        this.pelvis.y = lerp(this.startPelvis.y, this.seatPelvis.y, v);
        this.seatSupport = smoothstep(0.82, 1, u);
        this.trunkLean = this.balanceLean(ctx) * (1 - this.seatSupport) + this.seatedLean(ctx) * this.seatSupport;
        this.handsOnThighs = smoothstep(0.55, 1, u);
        if (u >= 1) {
          this.phase = 'seated';
          this.progress = 0;
        }
        break;
      }
      case 'seated': {
        this.pelvis.copy(this.seatPelvis);
        this.seatSupport = 1;
        this.trunkLean += (this.seatedLean(ctx) - this.trunkLean) * Math.min(1, dt * 3);
        this.handsOnThighs = 1;
        if (intent.standRequest) {
          intent.standRequest = false;
          this.phase = 'rise';
          this.progress = 0;
        }
        break;
      }
      case 'rise': {
        const dur = lerp(1.8, 1.25, energy) * lerp(0.9, 1.2, heavy);
        this.progress = Math.min(1, this.progress + dt / dur);
        const u = this.progress;
        const flexEnd = 0.36;
        if (u < flexEnd) {
          // Momentum transfer: lean forward, slide slightly forward on the seat.
          const a = minJerk(u / flexEnd);
          this.pelvis.copy(this.seatPelvis);
          this.pelvis.z += 0.03 * a;
          this.seatSupport = 1 - 0.15 * a;
          this.trunkLean = lerp(this.seatedLean(ctx), this.maxLean(), a);
        } else {
          const a = minJerk((u - flexEnd) / (1 - flexEnd));
          const vy = minJerk(clamp01(((u - flexEnd) / (1 - flexEnd)) * 1.1 - 0.05));
          this.pelvis.x = lerp(this.seatPelvis.x, this.standPelvis.x, a);
          this.pelvis.z = lerp(this.seatPelvis.z + 0.03, this.standPelvis.z, Math.min(1, a * 1.25));
          this.pelvis.y = lerp(this.seatPelvis.y, this.standPelvis.y - 0.01, vy);
          this.seatSupport = 0.85 * (1 - smoothstep(0, 0.15, a));
          this.trunkLean = Math.max(this.balanceLean(ctx), lerp(this.maxLean(), 0, a)) * (1 - smoothstep(0.7, 1, a));
        }
        this.handsOnThighs = 1 - smoothstep(0.2, 0.6, u);
        if (u >= 1) {
          this.phase = 'none';
          this.seat = null;
          state.mode = 'locomotion';
          loc.holdStepping = false;
          intent.facingYaw = null;
          this.seatSupport = 0;
          this.trunkLean = 0;
        }
        break;
      }
    }
    const engaged = this.phase === 'lower' || this.phase === 'seated' || this.phase === 'rise';
    this.claimRamp = clamp01(this.claimRamp + (engaged ? dt / 0.3 : -dt / 0.2));
    this.blend = smoothstep(0, 1, this.claimRamp);
    this.activity = this.phase === 'none' ? 0 : 1;
  }

  /** Forward lean that keeps the COM over the feet for the current pelvis. */
  private balanceLean(ctx: MotionContext): number {
    const p = ctx.skeleton.proportions;
    const mHat = 0.678; // head, arms, trunk
    const mLeg = 0.322;
    const r = 0.3 * (p.height / 1.75); // HAT COM height above the hips
    const zp = this.pelvis.z; // feet are at z ≈ 0 in the root frame
    // Thigh COM lies between the hip and the knee (which moves forward).
    const zLegs = zp * 0.25;
    const s = (-(mLeg * zLegs) / mHat - zp) / r;
    return Math.asin(clamp(s, 0, 0.85)) * 0.9;
  }

  private maxLean(): number {
    return 42 * DEG;
  }

  private seatedLean(ctx: MotionContext): number {
    return lerp(4, -6, ctx.style.relaxation) * DEG;
  }
}
