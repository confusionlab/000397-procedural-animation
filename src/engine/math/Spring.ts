import { Vec3 } from './Vec3';

/**
 * Second-order spring-damper  x'' = w^2 (target - x) - 2 zeta w x'.
 *
 * Integrated with the exact closed-form solution for a constant target over
 * the step (for zeta = 1, < 1 and > 1), which makes it unconditionally stable
 * and frame-rate independent for a held target.
 */
export class Spring {
  value: number;
  velocity = 0;

  constructor(
    initial = 0,
    /** Natural frequency in Hz. */
    public frequency = 2,
    /** Damping ratio: 1 = critical, <1 = overshoot. */
    public damping = 1,
  ) {
    this.value = initial;
  }

  reset(value: number, velocity = 0): void {
    this.value = value;
    this.velocity = velocity;
  }

  update(target: number, dt: number): number {
    const r = stepSpring(this.value - target, this.velocity, this.frequency, this.damping, dt);
    this.value = target + r.x;
    this.velocity = r.v;
    return this.value;
  }
}

const _res = { x: 0, v: 0 };

/** Advances (x, v) of a spring centred at 0 for dt seconds. */
export function stepSpring(x0: number, v0: number, frequencyHz: number, zeta: number, dt: number): { x: number; v: number } {
  const w = Math.max(1e-4, frequencyHz * 2 * Math.PI);
  if (dt <= 0) {
    _res.x = x0;
    _res.v = v0;
    return _res;
  }
  if (Math.abs(zeta - 1) < 1e-4) {
    const e = Math.exp(-w * dt);
    const c = v0 + w * x0;
    _res.x = (x0 + c * dt) * e;
    _res.v = (v0 - w * c * dt) * e;
  } else if (zeta < 1) {
    const wd = w * Math.sqrt(1 - zeta * zeta);
    const e = Math.exp(-zeta * w * dt);
    const cos = Math.cos(wd * dt), sin = Math.sin(wd * dt);
    const b = (v0 + zeta * w * x0) / wd;
    _res.x = e * (x0 * cos + b * sin);
    // Derivative of e*(x0 cos + b sin).
    _res.v = e * (-zeta * w * (x0 * cos + b * sin) - x0 * wd * sin + b * wd * cos);
  } else {
    const s = Math.sqrt(zeta * zeta - 1);
    const r1 = -w * (zeta - s);
    const r2 = -w * (zeta + s);
    const c2 = (v0 - r1 * x0) / (r2 - r1);
    const c1 = x0 - c2;
    const e1 = Math.exp(r1 * dt), e2 = Math.exp(r2 * dt);
    _res.x = c1 * e1 + c2 * e2;
    _res.v = c1 * r1 * e1 + c2 * r2 * e2;
  }
  return _res;
}

export class SpringVec3 {
  readonly value = new Vec3();
  readonly velocity = new Vec3();

  constructor(public frequency = 2, public damping = 1) {}

  reset(v: Readonly<Vec3>): void {
    this.value.copy(v);
    this.velocity.set(0, 0, 0);
  }

  update(target: Readonly<Vec3>, dt: number): Vec3 {
    let r = stepSpring(this.value.x - target.x, this.velocity.x, this.frequency, this.damping, dt);
    this.value.x = target.x + r.x;
    this.velocity.x = r.v;
    r = stepSpring(this.value.y - target.y, this.velocity.y, this.frequency, this.damping, dt);
    this.value.y = target.y + r.x;
    this.velocity.y = r.v;
    r = stepSpring(this.value.z - target.z, this.velocity.z, this.frequency, this.damping, dt);
    this.value.z = target.z + r.x;
    this.velocity.z = r.v;
    return this.value;
  }
}
