import { Quaternion, Vector3 } from 'three';
import type { RigAdapter, Side } from '../rig/RigAdapter';
import { angleDelta, clamp, damp, UP } from '../math/scalar';
import { gaitAnchor } from '../motion/profiles';
import { mapGait } from '../motion/parameters';
import type { GaitParameters, MotionParameters, Style } from '../motion/parameters';

export interface FootState {
  side: Side; contact: boolean; phase: number; swing: number; duty: number;
  anchor: Vector3; start: Vector3; landing: Vector3; target: Vector3;
  orientation: Quaternion; startOrientation: Quaternion; landingOrientation: Quaternion;
  cycle: number; contactAge: number; pivot: Vector3; swingRun: number; swingActivity: number;
}
export interface ContactEvent { side: Side; type: 'lift' | 'land'; time: number; }

export class LocomotionCoordinator {
  readonly position = new Vector3();
  readonly velocity = new Vector3();
  readonly acceleration = new Vector3();
  readonly desiredVelocity = new Vector3();
  readonly rotation = new Quaternion();
  readonly feet: Record<Side, FootState>;
  readonly events: ContactEvent[] = [];
  readonly previousVelocity = new Vector3();
  gait: GaitParameters;
  heading = 0;
  desiredHeading = 0;
  desiredSpeed = 1.2;
  phase = 0;
  time = 0;
  moving = false;
  private readonly delta = new Vector3();
  private readonly offset = new Vector3();
  private readonly futureRoot = new Vector3();
  private readonly futureVelocity = new Vector3();
  private readonly plannedLanding = new Vector3();

  constructor(readonly rig: RigAdapter, style: Style, parameters: MotionParameters) {
    this.gait = mapGait(0, rig.legLength, style, parameters);
    const foot = (side: Side, phase: number): FootState => {
      const anchor = rig.bone(`${side}Foot`).getWorldPosition(new Vector3());
      return {
        side, contact: true, phase, swing: 0, duty: 0.64,
        anchor, start: anchor.clone(), landing: anchor.clone(), target: anchor.clone(),
        orientation: new Quaternion(), startOrientation: new Quaternion(), landingOrientation: new Quaternion(),
        cycle: -1, contactAge: 0, pivot: new Vector3(), swingRun: 0, swingActivity: 0,
      };
    };
    this.feet = { left: foot('left', 0), right: foot('right', 0.5) };
  }

  update(dt: number, style: Style, parameters: MotionParameters): void {
    this.events.length = 0;
    this.time += dt;
    this.desiredVelocity.set(Math.sin(this.desiredHeading), 0, Math.cos(this.desiredHeading)).multiplyScalar(this.desiredSpeed);
    this.previousVelocity.copy(this.velocity);
    this.delta.subVectors(this.desiredVelocity, this.velocity);
    const response = parameters.responsiveness * (0.55 + style.energy * 0.65);
    const maxChange = response * dt;
    if (this.delta.length() > maxChange) this.delta.setLength(maxChange);
    this.velocity.add(this.delta);
    this.acceleration.subVectors(this.velocity, this.previousVelocity).multiplyScalar(1 / dt);
    this.position.addScaledVector(this.velocity, dt);
    const speed = this.velocity.length();
    if (speed > 0.02) {
      const targetHeading = Math.atan2(this.velocity.x, this.velocity.z);
      this.heading += angleDelta(this.heading, targetHeading) * (1 - Math.exp(-response * dt));
    } else if (this.desiredSpeed > 0.02) this.heading += angleDelta(this.heading, this.desiredHeading) * (1 - Math.exp(-response * dt));
    this.rotation.setFromAxisAngle(UP, this.heading);
    const nextGait = mapGait(speed, this.rig.legLength, style, parameters);
    this.gait.frequency = damp(this.gait.frequency, nextGait.frequency, 8, dt);
    this.gait.duty = nextGait.duty;
    this.gait.stepLength = nextGait.stepLength;
    this.gait.clearance = nextGait.clearance;
    this.gait.run = nextGait.run;
    this.gait.activity = damp(this.gait.activity, nextGait.activity, 12, dt);
    const wasMoving = this.moving;
    this.moving = speed > 1e-5 || this.desiredSpeed > 1e-5;
    if (this.moving && !wasMoving) {
      this.phase = 0.15;
      this.feet.left.cycle = -1; this.feet.right.cycle = -1;
    }
    if (this.moving) {
      for (const side of ['left', 'right'] as const) {
        const foot = this.feet[side];
        if (!foot.contact) continue;
        const phase = (this.phase + (side === 'left' ? 0 : 0.5)) % 1;
        if (phase >= foot.duty) continue;
        this.offset.set((side === 'left' ? 1 : -1) * this.rig.hipWidth * 0.5, 0, 0).applyQuaternion(this.rotation).add(this.position).sub(foot.target);
        const trailing = this.offset.dot(this.velocity) / Math.max(speed, 1e-8);
        const remaining = Math.max(0.015 * this.rig.legLength / 0.86, this.rig.legLength * 0.62 - trailing);
        if (trailing > 0) this.gait.frequency = Math.max(this.gait.frequency, (foot.duty - phase) * speed / remaining);
      }
    }
    this.gait.frequency = Math.min(this.gait.frequency, Math.max(nextGait.frequency, 6 * Math.sqrt(0.86 / this.rig.legLength)));
    for (const side of ['left', 'right'] as const) {
      const foot = this.feet[side];
      if (foot.contact) continue;
      const minimumSwingTime = 0.16 * Math.sqrt(this.rig.legLength / 0.86);
      this.gait.frequency = Math.min(this.gait.frequency, (1 - foot.duty) / minimumSwingTime);
    }
    if (this.moving || !this.feet.left.contact || !this.feet.right.contact) this.phase += this.gait.frequency * dt;
    for (const side of ['left', 'right'] as const) this.updateFoot(this.feet[side], side === 'left' ? 0 : 0.5, dt, parameters);
  }

  private updateFoot(foot: FootState, phaseOffset: number, dt: number, parameters: MotionParameters): void {
    const totalPhase = this.phase + phaseOffset;
    const cycle = Math.floor(totalPhase);
    const phase = totalPhase - cycle;
    if (cycle !== foot.cycle && foot.contact) { foot.duty = this.gait.duty; foot.cycle = cycle; }
    foot.phase = phase;
    foot.contactAge = foot.contact ? foot.contactAge + dt : 0;
    if (foot.contact && phase >= foot.duty && this.moving) {
      foot.contact = false;
      foot.swingRun = this.gait.run;
      foot.swingActivity = Math.max(this.gait.activity, this.desiredSpeed > 0.25 ? 0.4 : 0);
      foot.start.copy(foot.target);
      foot.startOrientation.copy(foot.orientation);
      const swingTime = (1 - foot.duty) / this.gait.frequency;
      const stanceTime = foot.duty / this.gait.frequency;
      this.planLanding(foot, swingTime, stanceTime, parameters);
      foot.landing.copy(this.plannedLanding);
      foot.landingOrientation.copy(this.rotation);
      this.events.push({ side: foot.side, type: 'lift', time: this.time });
    }
    if (!foot.contact && (phase < foot.duty || cycle !== foot.cycle)) {
      foot.contact = true;
      foot.anchor.copy(foot.landing);
      foot.target.copy(foot.anchor);
      foot.orientation.copy(foot.landingOrientation);
      foot.cycle = cycle;
      foot.duty = this.gait.duty;
      foot.contactAge = 0;
      this.events.push({ side: foot.side, type: 'land', time: this.time });
    }
    foot.swing = foot.contact ? 0 : clamp((phase - foot.duty) / (1 - foot.duty), 0, 1);
    if (!foot.contact && foot.swing < 0.85) {
      this.planLanding(foot, (1 - phase) / this.gait.frequency, foot.duty / this.gait.frequency, parameters);
      foot.landing.lerp(this.plannedLanding, 1 - Math.exp(-18 * dt));
      foot.landingOrientation.slerp(this.rotation, 1 - Math.exp(-12 * dt));
    }
    if (!foot.contact) {
      const remainingTime = (1 - phase) / this.gait.frequency;
      this.offset.set((foot.side === 'left' ? 1 : -1) * this.rig.hipWidth * 0.56, 0, 0).applyQuaternion(this.rotation).add(this.position);
      this.delta.subVectors(foot.landing, this.offset); this.delta.y = 0;
      const reachableLanding = this.rig.legLength * 0.6 + this.velocity.length() * remainingTime;
      if (this.delta.length() > reachableLanding) {
        foot.landing.copy(this.offset).add(this.delta.setLength(reachableLanding));
        foot.landing.y = this.rig.ankleHeight;
      }
    }
    if (foot.contact) foot.target.copy(foot.anchor);
  }

  private planLanding(foot: FootState, swingTime: number, stanceTime: number, parameters: MotionParameters): void {
    this.delta.subVectors(this.desiredVelocity, this.velocity);
    const acceleration = Math.max(0.01, this.acceleration.length());
    const accelerationTime = Math.min(swingTime, this.delta.length() / acceleration);
    if (this.delta.lengthSq() > 1e-10) this.delta.normalize().multiplyScalar(acceleration);
    this.futureRoot.copy(this.position).addScaledVector(this.velocity, swingTime).addScaledVector(this.delta, accelerationTime * (swingTime - accelerationTime * 0.5));
    this.futureVelocity.copy(this.velocity).addScaledVector(this.delta, accelerationTime);
    const stride = this.futureVelocity.length() / Math.max(0.1, this.gait.frequency * this.rig.legLength);
    gaitAnchor(foot.side, this.gait.run, foot.duty, stride, this.offset);
    const lateral = this.offset.x * this.rig.hipWidth / 0.2575;
    const forward = this.offset.z * this.rig.legLength;
    this.offset.set(lateral, 0, 0).applyQuaternion(this.rotation);
    this.plannedLanding.copy(this.futureRoot).add(this.offset);
    this.delta.copy(this.futureVelocity);
    if(this.delta.lengthSq()>1e-10) this.plannedLanding.addScaledVector(this.delta.normalize(), forward);
    void stanceTime;
    this.delta.subVectors(this.plannedLanding, this.futureRoot).sub(this.offset);
    const maxTravel = this.rig.legLength * Math.min(0.48, 0.66 * parameters.stride);
    if (this.delta.length() > maxTravel) this.plannedLanding.copy(this.futureRoot).add(this.offset).add(this.delta.setLength(maxTravel));
    this.plannedLanding.y = this.rig.ankleHeight;
  }
}
