import { Vec3 } from '../math/Vec3';
import { angleDelta, approach, clamp, smoothstep, wrapAngle } from '../math/scalar';

/**
 * Inertial motion-root dynamics.
 *
 * The motion root is the planned ground-level body trajectory. Velocity is
 * tracked in polar form (speed, travel direction) so turns produce curved
 * paths: the travel direction rotates at a rate bounded by a maximum lateral
 * (centripetal) acceleration, and speed is reduced for sharp turns. Speed is
 * changed with bounded acceleration and bounded jerk, giving smooth
 * acceleration profiles (which in turn drive lean and step placement).
 */
export interface RootMotionLimits {
  maxAccel: number;
  maxDecel: number;
  /** Max change of acceleration (m/s^3). */
  maxJerk: number;
  /** Centripetal acceleration bound for turning (m/s^2). */
  maxLateralAccel: number;
  /** Facing yaw rate bound (rad/s). */
  maxYawRate: number;
  /** Facing yaw acceleration bound (rad/s^2). */
  maxYawAccel: number;
}

export class RootMotion {
  readonly position = new Vec3();
  yaw = 0;
  yawRate = 0;
  /** World velocity (y = 0). */
  readonly velocity = new Vec3();
  /** Smoothed world acceleration. */
  readonly acceleration = new Vec3();
  /** Tangential acceleration along travel direction (m/s^2). */
  tangentialAccel = 0;
  speed = 0;
  travelDir = 0;
  /** Travel direction rate (rad/s); speed * rate = centripetal accel. */
  travelRate = 0;
  /** When true velocity is held (ballistic flight) and only integrated. */
  ballistic = false;
  private readonly prevVelocity = new Vec3();

  reset(position: Readonly<Vec3>, yaw: number): void {
    this.position.copy(position);
    this.position.y = 0;
    this.yaw = yaw;
    this.travelDir = yaw;
    this.yawRate = 0;
    this.speed = 0;
    this.tangentialAccel = 0;
    this.velocity.set(0, 0, 0);
    this.prevVelocity.set(0, 0, 0);
    this.acceleration.set(0, 0, 0);
  }

  /** Apply an instantaneous horizontal velocity change (e.g. a push). */
  applyImpulse(dv: Readonly<Vec3>): void {
    this.velocity.x += dv.x;
    this.velocity.z += dv.z;
    this.syncPolar();
  }

  private syncPolar(): void {
    this.speed = this.velocity.lengthXZ();
    if (this.speed > 1e-4) this.travelDir = Math.atan2(this.velocity.x, this.velocity.z);
  }

  /**
   * @param desired desired world velocity (y ignored)
   * @param facingYaw desired facing yaw, or null to face the travel direction
   */
  update(desired: Readonly<Vec3>, facingYaw: number | null, limits: RootMotionLimits, dt: number): void {
    this.prevVelocity.copy(this.velocity);
    if (!this.ballistic) {
      const desSpeed = Math.sqrt(desired.x * desired.x + desired.z * desired.z);
      const desDir = desSpeed > 1e-4 ? Math.atan2(desired.x, desired.z) : this.travelDir;
      const dirErr = angleDelta(this.travelDir, desDir);

      // Turning: rate bounded by lateral acceleration (and a cap at low speed).
      const maxTurn = Math.min(6, limits.maxLateralAccel / Math.max(0.35, this.speed));
      if (this.speed < 0.12) {
        // Nearly stopped: travel direction is free to align with intent.
        this.travelDir = wrapAngle(this.travelDir + dirErr * Math.min(1, dt * 12));
        this.travelRate = 0;
      } else {
        const targetRate = clamp(dirErr * 4, -maxTurn, maxTurn);
        this.travelRate = approach(this.travelRate, targetRate, maxTurn * 6 * dt);
        this.travelDir = wrapAngle(this.travelDir + this.travelRate * dt);
      }

      // Slow down for sharp turns (a reversal decelerates through a stop).
      const align = smoothstep(Math.PI * 0.75, Math.PI * 0.25, Math.abs(dirErr));
      const targetSpeed = desSpeed * (0.15 + 0.85 * align) * (Math.abs(dirErr) > Math.PI * 0.8 && this.speed > 0.15 ? 0 : 1);
      const err = targetSpeed - this.speed;
      const aLim = err > 0 ? limits.maxAccel : limits.maxDecel;
      // Proportional command with bounded acceleration and jerk.
      const aCmd = clamp(err * 3.2, -aLim, aLim);
      this.tangentialAccel = approach(this.tangentialAccel, aCmd, limits.maxJerk * dt);
      // Avoid overshooting the target speed when close.
      let newSpeed = this.speed + this.tangentialAccel * dt;
      if ((err > 0 && newSpeed > targetSpeed) || (err < 0 && newSpeed < targetSpeed)) {
        newSpeed = targetSpeed;
        this.tangentialAccel *= 0.5;
      }
      this.speed = Math.max(0, newSpeed);
      this.velocity.set(Math.sin(this.travelDir) * this.speed, 0, Math.cos(this.travelDir) * this.speed);
    }

    this.position.addScaled(this.velocity, dt);
    this.position.y = 0;

    // Smoothed acceleration estimate.
    const ax = (this.velocity.x - this.prevVelocity.x) / dt;
    const az = (this.velocity.z - this.prevVelocity.z) / dt;
    const k = Math.min(1, dt * 20);
    this.acceleration.x += (ax - this.acceleration.x) * k;
    this.acceleration.z += (az - this.acceleration.z) * k;

    // Facing: second-order tracking with rate and acceleration limits.
    const faceTarget = facingYaw ?? (this.speed > 0.2 ? this.travelDir : this.yaw);
    const yErr = angleDelta(this.yaw, faceTarget);
    const desiredRate = clamp(yErr * 5, -limits.maxYawRate, limits.maxYawRate);
    this.yawRate = approach(this.yawRate, desiredRate, limits.maxYawAccel * dt);
    this.yaw = wrapAngle(this.yaw + this.yawRate * dt);
  }

  /**
   * Predict the root position and facing `t` seconds ahead assuming the
   * current speed, travel-direction rate and facing rate persist, with speed
   * relaxing toward `desiredSpeed` under the acceleration limits.
   */
  predict(t: number, desiredSpeed: number, limits: RootMotionLimits, outPos: Vec3): number {
    const steps = 6;
    const h = t / steps;
    let x = this.position.x, z = this.position.z;
    let s = this.speed, dir = this.travelDir;
    let yaw = this.yaw;
    const rate = this.travelRate;
    for (let i = 0; i < steps; i++) {
      const err = desiredSpeed - s;
      const aLim = err > 0 ? limits.maxAccel : limits.maxDecel;
      s = Math.max(0, s + clamp(err * 3.2, -aLim, aLim) * h);
      dir += rate * h;
      yaw += this.yawRate * h * Math.max(0, 1 - (i * h) * 2);
      x += Math.sin(dir) * s * h;
      z += Math.cos(dir) * s * h;
    }
    outPos.set(x, 0, z);
    return yaw;
  }
}
