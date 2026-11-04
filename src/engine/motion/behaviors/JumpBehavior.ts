import { Quat } from '../../math/Quat';
import { Vec3 } from '../../math/Vec3';
import { stepSpring } from '../../math/Spring';
import { DEG, clamp, lerp, minJerk, smoothstep } from '../../math/scalar';
import { footPoseFromContact } from '../../locomotion/FootState';
import type { MotionContext } from '../../state/MotionContext';
import type { Behavior } from './Behavior';

const _a = new Vec3();
const _q = new Quat();

export type JumpPhase = 'none' | 'wait' | 'crouch' | 'push' | 'flight' | 'land';

/**
 * Standing / walking two-foot jump (level-2 behavior).
 *
 * Countermovement crouch → propulsion → ballistic flight → landing
 * absorption. Take-off velocity follows from the requested apex height
 * (v0 = sqrt(2 g h)); propulsion time follows from the extension distance at
 * a constant-acceleration push (T = 2 d / v0). Flight is ballistic for both
 * the pelvis (vertical) and the motion root (horizontal momentum is kept).
 * Landing is detected from the descending feet reaching the ground and is
 * absorbed by a spring-damper on pelvis height initialised with the impact
 * velocity, so the dip depth depends on how hard the character lands.
 */
export class JumpBehavior implements Behavior {
  readonly id = 'jump';
  readonly label = 'Jump / land';
  activity = 0;
  phase: JumpPhase = 'none';
  t = 0;
  /** Pelvis vertical offset relative to standing (m) and its velocity. */
  offset = 0;
  velocity = 0;
  takeoffVelocity = 0;
  crouchDepth = 0;
  private pushTime = 0.2;
  private extension = 0.05;
  /** 0..1 blend of the jump plan. */
  blend = 0;
  trunkFlex = 0;
  /** Shoulder flexion command for the arm swing (rad). */
  armAngle = 0;
  /** Leg tuck in flight 0..1. */
  tuck = 0;
  landImpact = 0;
  /** Foot pitch command applied by the JumpAtom after foot roll (rad). */
  footPitch = 0;
  private ramp = 0;

  initialize(): void {}

  update(ctx: MotionContext, dt: number): void {
    const { state, intent } = ctx;
    const loc = state.locomotion;
    const g = ctx.physics.gravity;
    const style = ctx.style;
    const L = ctx.skeleton.proportions.legLength;

    if (intent.jumpRequest > 0 && this.phase === 'none' && state.mode === 'locomotion') {
      this.phase = 'wait';
      this.t = 0;
    }
    intent.jumpRequest = 0;

    switch (this.phase) {
      case 'none':
        break;
      case 'wait': {
        // Need both feet planted (idle or walking double support).
        this.t += dt;
        const planted = loc.feet[0].mode === 'stance' && loc.feet[1].mode === 'stance';
        if (planted && loc.runBlend < 0.5) {
          this.phase = 'crouch';
          this.t = 0;
          state.mode = 'jumping';
          loc.holdStepping = true;
          const h = lerp(0.22, 0.42, style.energy) * (L / 0.86);
          this.takeoffVelocity = Math.sqrt(2 * g * h);
          this.crouchDepth = lerp(0.12, 0.2, style.energy) * (L / 0.86);
          this.extension = 0.05 * (L / 0.86);
          this.pushTime = (2 * (this.crouchDepth + this.extension)) / this.takeoffVelocity;
          this.offset = 0;
          this.velocity = 0;
        } else if (this.t > 1.5) this.phase = 'none';
        break;
      }
      case 'crouch': {
        const T = lerp(0.42, 0.3, style.energy);
        this.t += dt;
        const u = Math.min(1, this.t / T);
        this.offset = -this.crouchDepth * minJerk(u);
        this.trunkFlex = 32 * DEG * minJerk(u);
        this.armAngle = -45 * DEG * minJerk(u);
        if (u >= 1) {
          this.phase = 'push';
          this.t = 0;
        }
        break;
      }
      case 'push': {
        this.t += dt;
        const T = this.pushTime;
        const u = Math.min(1, this.t / T);
        const a = this.takeoffVelocity / T;
        const tt = Math.min(this.t, T);
        this.offset = -this.crouchDepth + 0.5 * a * tt * tt;
        this.velocity = a * tt;
        this.trunkFlex = 32 * DEG * (1 - smoothstep(0, 1, u)) - 4 * DEG * u;
        this.armAngle = lerp(-45 * DEG, 95 * DEG, smoothstep(0, 1, u));
        this.footPitch = -42 * DEG * smoothstep(0.35, 1, u);
        if (u >= 1) {
          this.phase = 'flight';
          this.t = 0;
          for (const f of loc.feet) {
            f.mode = 'air';
            f.swingTime = 0;
            f.swing.from.copy(f.anklePosition);
          }
          state.root.ballistic = true;
        }
        break;
      }
      case 'flight': {
        this.t += dt;
        // Ballistic pelvis.
        this.velocity -= g * dt;
        this.offset += this.velocity * dt;
        const apexT = this.takeoffVelocity / g;
        this.tuck = smoothstep(0, apexT, this.t) * (1 - smoothstep(apexT, apexT * 1.9, this.t));
        this.armAngle = lerp(95 * DEG, 25 * DEG, smoothstep(0, apexT * 1.8, this.t));
        this.trunkFlex = lerp(-4 * DEG, 10 * DEG, smoothstep(apexT * 0.8, apexT * 2, this.t));
        this.footPitch = lerp(-42 * DEG, -14 * DEG, smoothstep(0, apexT * 1.6, this.t));
        for (const f of loc.feet) f.pitch = this.footPitch;
        // Landing: feet have reached the ground while descending.
        if (this.velocity < 0) {
          let touched = false;
          for (const f of loc.feet) {
            const ground = ctx.terrain.heightAt(f.anklePosition.x, f.anklePosition.z);
            const sole = f.anklePosition.y - ctx.skeleton.proportions.foot.ankleHeight * Math.cos(f.pitch) - ctx.skeleton.proportions.foot.ballForward * Math.sin(-f.pitch);
            if (sole <= ground + 0.004) touched = true;
          }
          if (touched) this.land(ctx);
        }
        break;
      }
      case 'land': {
        this.t += dt;
        // Spring-damper absorption around a slightly crouched rest.
        const rest = -0.01;
        const r = stepSpring(this.offset - rest, this.velocity, lerp(2.4, 1.7, style.heaviness), lerp(0.9, 0.75, style.heaviness), dt);
        this.offset = rest + r.x;
        this.velocity = r.v;
        const depth = clamp(-this.offset / 0.25, 0, 1);
        this.trunkFlex = depth * 35 * DEG;
        this.armAngle = lerp(this.armAngle, 30 * DEG * depth, Math.min(1, dt * 6));
        this.tuck = 0;
        this.footPitch = -14 * DEG * (1 - smoothstep(0, 0.12, this.t));
        if (this.t > 0.55 && Math.abs(this.velocity) < 0.08 && Math.abs(this.offset - rest) < 0.015) {
          this.phase = 'none';
          state.mode = 'locomotion';
          loc.holdStepping = false;
        }
        break;
      }
    }
    const engaged = this.phase !== 'none' && this.phase !== 'wait';
    this.ramp = clamp(this.ramp + (engaged ? dt / 0.12 : -dt / 0.25), 0, 1);
    this.blend = smoothstep(0, 1, this.ramp);
    if (!engaged) {
      this.offset *= Math.exp(-dt * 6);
      this.trunkFlex *= Math.exp(-dt * 6);
      this.armAngle *= Math.exp(-dt * 6);
    }
    this.activity = engaged ? 1 : 0;
  }

  private land(ctx: MotionContext): void {
    const { state } = ctx;
    const loc = state.locomotion;
    this.landImpact = -this.velocity;
    for (const f of loc.feet) {
      f.mode = 'stance';
      // Find the ground anchor whose rolled (forefoot-first) pose matches the
      // ankle at contact, so the switch to stance is seamless.
      const geo = ctx.skeleton.proportions.foot;
      f.anchor.set(f.anklePosition.x, ctx.terrain.heightAt(f.anklePosition.x, f.anklePosition.z), f.anklePosition.z);
      footPoseFromContact(f.anchor, f.yaw, f.pitch, geo, _a, _q);
      f.anchor.x += f.anklePosition.x - _a.x;
      f.anchor.z += f.anklePosition.z - _a.z;
      f.stanceTime = 0;
      f.stanceProgress = 0.5;
      f.touchdowns++;
      f.relock = true;
    }
    state.root.ballistic = false;
    this.phase = 'land';
    this.t = 0;
  }
}
