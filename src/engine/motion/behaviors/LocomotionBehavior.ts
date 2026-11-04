import { Vec3 } from '../../math/Vec3';
import { DEG, angleDelta, approach, clamp, clamp01, damp, smoothstep, wrap01 } from '../../math/scalar';
import { computeGait } from '../../locomotion/GaitModel';
import type { FootState } from '../../locomotion/FootState';
import type { MotionContext } from '../../state/MotionContext';
import type { Behavior } from './Behavior';

const _v = new Vec3();
const _desired = new Vec3();
const _tgt = new Vec3();

/** Lateral toe-out of a neutral stance (rad). */
export const TOE_OUT = 6 * DEG;

/**
 * Locomotion coordinator (level 2).
 *
 * Owns the motion root dynamics, the shared gait phase, the stance/swing
 * state machine of both feet, contact events and support weights. Atoms
 * (step placement, foot roll, swing trajectory, foot contact, pelvis, arms…)
 * consume this shared state; legs are never driven by independent
 * oscillators.
 *
 * Phase model: one global phase φ in [0,1) per gait cycle; foot i has local
 * phase ψ_i = φ - offset_i (left 0, right 0.5). Swing occupies ψ in
 * [0, swingFrac), stance the rest. The clock only runs while the gait is
 * engaged; when stopping it runs until the next lift-off point and freezes
 * with both feet planted, so stopping always completes the current step.
 */
export class LocomotionBehavior implements Behavior {
  readonly id = 'locomotion';
  readonly label = 'Locomotion coordinator';
  activity = 0;
  private wasEngaged = false;
  private runTarget = 0;
  /** Seconds the gait has been disengaged (for settling). */
  private idleTime = 0;
  /** Stay engaged until this many touchdowns have happened (step commitment). */
  private commitTouchdowns = 0;

  initialize(ctx: MotionContext): void {
    const { state, skeleton } = ctx;
    const p = skeleton.proportions;
    const loc = state.locomotion;
    loc.phase = 0.25;
    for (const f of loc.feet) {
      f.mode = 'stance';
      f.yaw = state.root.yaw + f.sign * TOE_OUT;
      _v.set(f.sign * p.hipWidth * 0.5, 0, 0).rotateY(state.root.yaw).add(state.root.position);
      f.anchor.set(_v.x, ctx.terrain.heightAt(_v.x, _v.z), _v.z);
      f.supportWeight = 0.5;
      f.pitch = 0;
      f.stanceProgress = 0.5;
    }
    this.updateLocalPhases(ctx);
  }

  update(ctx: MotionContext, dt: number): void {
    const { state, intent, locomotionSettings: settings, params } = ctx;
    const loc = state.locomotion;
    const root = state.root;
    const p = ctx.skeleton.proportions;

    // ---- 1. Intent -> desired velocity -----------------------------------
    _desired.copy(intent.desiredVelocity);
    _desired.y = 0;
    let facing = intent.facingYaw;
    if (intent.moveTarget) {
      _v.subVectors(intent.moveTarget, root.position);
      _v.y = 0;
      const dist = _v.length();
      const remaining = dist - intent.moveTargetRadius;
      if (remaining <= 0) {
        _desired.set(0, 0, 0);
        if (root.speed < 0.05) intent.moveTarget = null;
      } else {
        // Arrival profile: v = sqrt(2 a d), capped by requested speed.
        const vArr = Math.sqrt(2 * ctx.rootLimits.maxDecel * 0.6 * remaining);
        const s = Math.min(intent.moveSpeed, vArr + 0.05);
        _desired.copy(_v).scale(s / Math.max(dist, 1e-6));
        if (remaining < 0.35 && intent.facingYaw !== null) facing = intent.facingYaw;
        else if (intent.facingYaw !== null && remaining > 0.35) facing = null;
      }
    }
    if (state.mode !== 'locomotion' || loc.holdStepping) _desired.set(0, 0, 0);

    // ---- 2. Root dynamics -------------------------------------------------
    if (intent.pendingImpulse.lengthSq() > 0) {
      root.applyImpulse(intent.pendingImpulse);
      intent.pendingImpulse.set(0, 0, 0);
    }
    root.update(_desired, facing, ctx.rootLimits, dt);

    // ---- 3. Gait parameters ------------------------------------------------
    const speed = root.speed;
    const thr = settings.runThreshold * params.runThresholdScale;
    if (settings.gaitMode === 'run') this.runTarget = 1;
    else if (settings.gaitMode === 'walk') this.runTarget = 0;
    else if (this.runTarget < 0.5 && speed > thr) this.runTarget = 1;
    else if (this.runTarget > 0.5 && speed < thr * 0.82) this.runTarget = 0;
    if (loc.airborne && this.runTarget > 0.5 && loc.runBlend > 0.5) {
      // Do not change the contact pattern mid-flight.
    } else {
      loc.runBlend = approach(loc.runBlend, this.runTarget, dt * 2.2);
    }
    const desiredSpeed = _desired.length();
    const settling = desiredSpeed < 0.05 && speed < 0.25;
    computeGait(
      {
        speed: settling ? Math.max(speed, 0.65) : Math.max(speed, 0.25),
        runBlend: loc.runBlend,
        legLength: p.legLength,
        gravity: ctx.physics.gravity,
        cadenceScale: settings.cadenceScale * params.cadenceScale,
        strideScale: settings.strideScale,
        pushOffGain: params.pushOffGain,
        clearanceGain: params.clearanceGain,
        stanceWidthScale: params.stanceWidthScale,
        hipWidth: p.hipWidth,
      },
      loc.gait,
    );
    // Real stride length reflects actual speed (cadence floor at standstill).
    loc.gait.stepLength = speed / loc.gait.cadence;

    // ---- 4. Engagement ------------------------------------------------------
    const bothPlanted = loc.feet[0].mode === 'stance' && loc.feet[1].mode === 'stance';
    const anySwing = loc.feet[0].mode === 'swing' || loc.feet[1].mode === 'swing';
    const canStep = state.mode === 'locomotion' && !loc.holdStepping;
    const needMove = desiredSpeed > 0.05 || speed > 0.12;
    let needSettle = false;
    if (!needMove && bothPlanted && canStep) {
      this.idleTime += dt;
      this.settleRoot(ctx, dt);
      needSettle = this.needsSettlingStep(ctx);
    } else {
      this.idleTime = 0;
    }
    const touchdowns = loc.feet[0].touchdowns + loc.feet[1].touchdowns;
    if (!this.wasEngaged && (needSettle || loc.balanceStepRequest)) this.commitTouchdowns = touchdowns + 1;
    const committed = touchdowns < this.commitTouchdowns;
    const engaged = canStep && (needMove || needSettle || loc.balanceStepRequest || committed || (anySwing && this.wasEngaged));
    loc.balanceStepRequest = false;

    if (engaged && !this.wasEngaged && bothPlanted) this.initiateGait(ctx);
    loc.engaged = engaged;
    this.wasEngaged = engaged;

    const engageTarget = engaged ? 1 : 0;
    loc.rollScale = approach(loc.rollScale, engageTarget, dt / (engaged ? 0.12 : 0.35));
    const actTarget = engaged ? clamp01(0.25 + smoothstep(0.1, 1.0, speed) * 0.75) : 0;
    loc.activity = damp(loc.activity, actTarget, engaged ? 0.12 : 0.3, dt);
    this.activity = Math.max(loc.activity, anySwing ? 1 : 0);

    // ---- 5. Phase clock & contact events ------------------------------------
    const gait = loc.gait;
    if (engaged) {
      loc.initiation = Math.max(0, loc.initiation - dt);
      loc.phase = wrap01(loc.phase + gait.cycleRate * dt);
    } else if (anySwing) {
      // Finish the step in progress without starting new ones.
      const adv = gait.cycleRate * dt;
      let cap = adv;
      for (const f of loc.feet) if (f.mode === 'stance') cap = Math.min(cap, Math.max(0, 0.999 - f.psi));
      loc.phase = wrap01(loc.phase + cap);
    }
    const prevPsi0 = loc.feet[0].psi;
    const prevPsi1 = loc.feet[1].psi;
    this.updateLocalPhases(ctx);
    this.handleFoot(ctx, loc.feet[0], prevPsi0, engaged, dt);
    this.handleFoot(ctx, loc.feet[1], prevPsi1, engaged, dt);

    // ---- 6. Support weights --------------------------------------------------
    this.updateSupportWeights(ctx);
    loc.airborne = loc.feet[0].mode !== 'stance' && loc.feet[1].mode !== 'stance';
  }

  private updateLocalPhases(ctx: MotionContext): void {
    const loc = ctx.state.locomotion;
    loc.feet[0].psi = wrap01(loc.phase);
    loc.feet[1].psi = wrap01(loc.phase - 0.5);
  }

  private handleFoot(ctx: MotionContext, f: FootState, prevPsi: number, engaged: boolean, dt: number): void {
    const loc = ctx.state.locomotion;
    const gait = loc.gait;
    if (f.mode === 'stance') {
      f.stanceTime += dt;
      f.stanceProgress = clamp01((f.psi - gait.swingFrac) / gait.duty);
      // Lift-off when the local phase wraps through 0.
      const wrapped = f.psi < prevPsi - 0.5;
      if (wrapped && engaged && !f.pinned && ctx.state.mode === 'locomotion' && !loc.holdStepping) {
        this.liftOff(ctx, f);
      }
    } else if (f.mode === 'swing') {
      f.swingTime += dt;
      const byTime = f.swing.progress + dt / Math.max(0.12, gait.swingTime);
      const byPhase = f.psi < gait.swingFrac + 0.02 ? f.psi / gait.swingFrac : 1;
      const u = engaged ? Math.max(f.swing.progress, Math.min(byPhase, byTime + 0.1)) : byTime;
      f.swing.progress = Math.min(1, Math.max(f.swing.progress, u));
      if (f.swing.progress >= 1) this.touchDown(ctx, f);
    }
  }

  private liftOff(ctx: MotionContext, f: FootState): void {
    const gait = ctx.state.locomotion.gait;
    f.mode = 'swing';
    f.swingTime = 0;
    f.swing.from.copy(f.anchor);
    f.swing.fromYaw = f.yaw;
    f.swing.fromPitch = f.pitch;
    f.swing.progress = 0;
    f.swing.duration = gait.swingTime;
    f.swing.lift = gait.clearance;
    // Fallback placement (no prediction): under the hip, at stance width.
    // The step-placement atom refines this every tick during the swing.
    this.neutralFootPosition(ctx, f, ctx.state.root.position, ctx.state.root.yaw, _tgt);
    f.swing.target.copy(_tgt);
    f.swing.targetYaw = ctx.state.root.yaw + f.sign * TOE_OUT;
    ctx.state.locomotion.stepsTaken++;
  }

  private touchDown(ctx: MotionContext, f: FootState): void {
    f.mode = 'stance';
    f.anchor.copy(f.swing.target);
    f.anchor.y = ctx.terrain.heightAt(f.anchor.x, f.anchor.z);
    f.yaw = f.swing.targetYaw;
    f.stanceTime = 0;
    f.stanceProgress = 0;
    f.touchdowns++;
    f.maxSlipThisStance = 0;
    f.relock = true;
  }

  /** Neutral foot placement relative to a root position/yaw. */
  neutralFootPosition(ctx: MotionContext, f: FootState, rootPos: Readonly<Vec3>, yaw: number, out: Vec3): Vec3 {
    const w = ctx.state.locomotion.gait.stepWidth;
    out.set(f.sign * w * 0.5, 0, 0).rotateY(yaw).add(rootPos);
    out.y = ctx.terrain.heightAt(out.x, out.z);
    return out;
  }

  /** Pick the first stepping foot and pre-load the stance foot. */
  private initiateGait(ctx: MotionContext): void {
    const { state } = ctx;
    const loc = state.locomotion;
    const root = state.root;
    // Foot with the larger error to where it should go leads.
    let best = 0, bestErr = -1;
    const lead = 0.35;
    const vx = ctx.intent.desiredVelocity.x + root.velocity.x;
    const vz = ctx.intent.desiredVelocity.z + root.velocity.z;
    for (let i = 0; i < 2; i++) {
      const f = loc.feet[i];
      _v.set(root.position.x + vx * lead, 0, root.position.z + vz * lead);
      this.neutralFootPosition(ctx, f, _v, root.yaw, _tgt);
      let err = _tgt.distanceToXZ(f.anchor) + Math.abs(angleDelta(f.yaw, root.yaw)) * 0.2;
      // Turning: open-step with the foot on the side of the turn.
      err += f.sign * clamp(angleDelta(root.yaw, ctx.intent.facingYaw ?? root.travelDir), -1, 1) * 0.05;
      if (err > bestErr) {
        bestErr = err;
        best = i;
      }
    }
    // Weight-shift time before lift-off (anticipatory postural adjustment).
    const prep = clamp(0.24 / ctx.params.responsiveness, 0.08, 0.35);
    loc.initiation = prep;
    const leadPhase = clamp(prep * loc.gait.cycleRate, 0.03, 0.2);
    const offset = best === 0 ? 0 : 0.5;
    loc.phase = wrap01(offset - leadPhase);
    this.updateLocalPhases(ctx);
    loc.feet[0].stanceProgress = clamp01((loc.feet[0].psi - loc.gait.swingFrac) / loc.gait.duty);
    loc.feet[1].stanceProgress = clamp01((loc.feet[1].psi - loc.gait.swingFrac) / loc.gait.duty);
  }

  /** When standing, the body settles over its feet. */
  private settleRoot(ctx: MotionContext, dt: number): void {
    const { state } = ctx;
    const loc = state.locomotion;
    _v.addVectors(loc.feet[0].anchor, loc.feet[1].anchor).scale(0.5);
    const root = state.root;
    const k = 1 - Math.exp(-dt / 0.45);
    root.position.x += (_v.x - root.position.x) * k * smoothstep(0, 0.4, this.idleTime);
    root.position.z += (_v.z - root.position.z) * k * smoothstep(0, 0.4, this.idleTime);
  }

  private needsSettlingStep(ctx: MotionContext): boolean {
    const { state } = ctx;
    const loc = state.locomotion;
    const root = state.root;
    const fl = loc.feet[0], fr = loc.feet[1];
    // Feet expressed in the root frame.
    const dxL = fl.anchor.x - root.position.x, dzL = fl.anchor.z - root.position.z;
    const dxR = fr.anchor.x - root.position.x, dzR = fr.anchor.z - root.position.z;
    const c = Math.cos(root.yaw), s = Math.sin(root.yaw);
    const latL = dxL * c - dzL * s, fwdL = dxL * s + dzL * c;
    const latR = dxR * c - dzR * s, fwdR = dxR * s + dzR * c;
    const width = latL - latR;
    const hip = ctx.skeleton.proportions.hipWidth;
    const yawErr = Math.max(Math.abs(angleDelta(root.yaw, fl.yaw - TOE_OUT)), Math.abs(angleDelta(root.yaw, fr.yaw + TOE_OUT)));
    const stagger = Math.abs(fwdL - fwdR);
    const centre = Math.abs((fwdL + fwdR) * 0.5);
    return width < hip * 0.45 || width > hip * 2.1 || yawErr > 32 * DEG || stagger > 0.32 || centre > 0.22;
  }

  private updateSupportWeights(ctx: MotionContext): void {
    const loc = ctx.state.locomotion;
    const gait = loc.gait;
    const ds = clamp((gait.duty - 0.5) / gait.duty, 0.04, 0.4);
    const e = loc.rollScale;
    let sum = 0;
    const w = _w;
    for (let i = 0; i < 2; i++) {
      const f = loc.feet[i];
      if (f.mode !== 'stance') {
        w[i] = 0;
        continue;
      }
      const sig = f.stanceProgress;
      const gaitW = smoothstep(0, ds, sig) * (1 - smoothstep(1 - ds, 1, sig));
      const idleW = clamp01(0.5 + 0.5 * f.sign * loc.idleWeightBias);
      w[i] = idleW + (gaitW - idleW) * e;
      sum += w[i];
    }
    for (let i = 0; i < 2; i++) loc.feet[i].supportWeight = sum > 1e-6 ? w[i] / sum : 0;
  }
}

const _w = [0.5, 0.5];
