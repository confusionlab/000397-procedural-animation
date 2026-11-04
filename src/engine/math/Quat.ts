import { Vec3 } from './Vec3';

const _v0 = new Vec3();
const _v1 = new Vec3();
const _v2 = new Vec3();

/**
 * Unit quaternion for skeletal rotation. Hamilton convention, (x, y, z, w).
 * `a.multiply(b)` yields a*b: apply b first, then a.
 */
export class Quat {
  constructor(public x = 0, public y = 0, public z = 0, public w = 1) {}

  static readonly IDENTITY: Readonly<Quat> = Object.freeze(new Quat()) as Quat;

  set(x: number, y: number, z: number, w: number): this {
    this.x = x;
    this.y = y;
    this.z = z;
    this.w = w;
    return this;
  }

  identity(): this {
    return this.set(0, 0, 0, 1);
  }

  copy(q: Readonly<Quat>): this {
    this.x = q.x;
    this.y = q.y;
    this.z = q.z;
    this.w = q.w;
    return this;
  }

  clone(): Quat {
    return new Quat(this.x, this.y, this.z, this.w);
  }

  setAxisAngle(axis: Readonly<Vec3>, angle: number): this {
    const h = angle * 0.5;
    const s = Math.sin(h);
    this.x = axis.x * s;
    this.y = axis.y * s;
    this.z = axis.z * s;
    this.w = Math.cos(h);
    return this;
  }

  /** Rotation from a rotation vector (axis * angle). */
  setFromRotationVector(rx: number, ry: number, rz: number): this {
    const angle = Math.sqrt(rx * rx + ry * ry + rz * rz);
    if (angle < 1e-12) return this.set(rx * 0.5, ry * 0.5, rz * 0.5, 1).normalize();
    const s = Math.sin(angle * 0.5) / angle;
    return this.set(rx * s, ry * s, rz * s, Math.cos(angle * 0.5));
  }

  /** Writes the rotation vector (axis * angle, angle in [0, pi]) into out. */
  toRotationVector(out: Vec3): Vec3 {
    let { x, y, z, w } = this;
    if (w < 0) {
      x = -x; y = -y; z = -z; w = -w;
    }
    const s = Math.sqrt(x * x + y * y + z * z);
    if (s < 1e-12) return out.set(2 * x, 2 * y, 2 * z);
    const angle = 2 * Math.atan2(s, w);
    const k = angle / s;
    return out.set(x * k, y * k, z * k);
  }

  /** Intrinsic yaw (Y), then pitch (X), then roll (Z): q = Ry * Rx * Rz. */
  setFromYawPitchRoll(yaw: number, pitch: number, roll: number): this {
    const cy = Math.cos(yaw * 0.5), sy = Math.sin(yaw * 0.5);
    const cp = Math.cos(pitch * 0.5), sp = Math.sin(pitch * 0.5);
    const cr = Math.cos(roll * 0.5), sr = Math.sin(roll * 0.5);
    // Ry * Rx
    const ax = cy * sp, ay = sy * cp, az = -sy * sp, aw = cy * cp;
    // (Ry*Rx) * Rz
    this.x = ax * cr + ay * sr;
    this.y = ay * cr - ax * sr;
    this.z = aw * sr + az * cr;
    this.w = aw * cr - az * sr;
    return this;
  }

  setFromYaw(yaw: number): this {
    return this.set(0, Math.sin(yaw * 0.5), 0, Math.cos(yaw * 0.5));
  }

  /** this = this * q */
  multiply(q: Readonly<Quat>): this {
    return this.multiplyQuats(this, q);
  }

  /** this = q * this */
  premultiply(q: Readonly<Quat>): this {
    return this.multiplyQuats(q, this);
  }

  multiplyQuats(a: Readonly<Quat>, b: Readonly<Quat>): this {
    const ax = a.x, ay = a.y, az = a.z, aw = a.w;
    const bx = b.x, by = b.y, bz = b.z, bw = b.w;
    this.x = ax * bw + aw * bx + ay * bz - az * by;
    this.y = ay * bw + aw * by + az * bx - ax * bz;
    this.z = az * bw + aw * bz + ax * by - ay * bx;
    this.w = aw * bw - ax * bx - ay * by - az * bz;
    return this;
  }

  /** Conjugate == inverse for unit quaternions. */
  invert(): this {
    this.x = -this.x;
    this.y = -this.y;
    this.z = -this.z;
    return this;
  }

  dot(q: Readonly<Quat>): number {
    return this.x * q.x + this.y * q.y + this.z * q.z + this.w * q.w;
  }

  length(): number {
    return Math.sqrt(this.x * this.x + this.y * this.y + this.z * this.z + this.w * this.w);
  }

  normalize(): this {
    const l = this.length();
    if (l < 1e-12) return this.identity();
    const inv = 1 / l;
    this.x *= inv;
    this.y *= inv;
    this.z *= inv;
    this.w *= inv;
    return this;
  }

  /** Spherical interpolation along the shortest arc. */
  slerp(q: Readonly<Quat>, t: number): this {
    return this.slerpQuats(this, q, t);
  }

  slerpQuats(a: Readonly<Quat>, b: Readonly<Quat>, t: number): this {
    if (t <= 0) return this.copy(a);
    if (t >= 1) return this.copy(b);
    let bx = b.x, by = b.y, bz = b.z, bw = b.w;
    let cos = a.x * bx + a.y * by + a.z * bz + a.w * bw;
    if (cos < 0) {
      cos = -cos;
      bx = -bx; by = -by; bz = -bz; bw = -bw;
    }
    let k0: number, k1: number;
    if (cos > 0.9995) {
      k0 = 1 - t;
      k1 = t;
    } else {
      const theta = Math.acos(cos);
      const sin = Math.sin(theta);
      k0 = Math.sin((1 - t) * theta) / sin;
      k1 = Math.sin(t * theta) / sin;
    }
    this.x = a.x * k0 + bx * k1;
    this.y = a.y * k0 + by * k1;
    this.z = a.z * k0 + bz * k1;
    this.w = a.w * k0 + bw * k1;
    return this.normalize();
  }

  /** Scale a rotation's angle by t (slerp from identity). */
  scaleAngle(t: number): this {
    if (t === 1) return this;
    return this.slerpQuats(Quat.IDENTITY, this, t);
  }

  /** Shortest rotation taking unit vector `from` onto unit vector `to`. */
  setFromUnitVectors(from: Readonly<Vec3>, to: Readonly<Vec3>): this {
    let r = from.dot(to) + 1;
    if (r < 1e-8) {
      // Opposite vectors: rotate 180 degrees about any perpendicular axis.
      r = 0;
      if (Math.abs(from.x) > Math.abs(from.z)) {
        this.x = -from.y;
        this.y = from.x;
        this.z = 0;
      } else {
        this.x = 0;
        this.y = -from.z;
        this.z = from.y;
      }
      this.w = r;
    } else {
      this.x = from.y * to.z - from.z * to.y;
      this.y = from.z * to.x - from.x * to.z;
      this.z = from.x * to.y - from.y * to.x;
      this.w = r;
    }
    return this.normalize();
  }

  /**
   * Rotation whose columns are the given orthonormal basis vectors, i.e. it
   * maps X->xAxis, Y->yAxis, Z->zAxis.
   */
  setFromBasis(xAxis: Readonly<Vec3>, yAxis: Readonly<Vec3>, zAxis: Readonly<Vec3>): this {
    const m00 = xAxis.x, m10 = xAxis.y, m20 = xAxis.z;
    const m01 = yAxis.x, m11 = yAxis.y, m21 = yAxis.z;
    const m02 = zAxis.x, m12 = zAxis.y, m22 = zAxis.z;
    const trace = m00 + m11 + m22;
    if (trace > 0) {
      const s = 0.5 / Math.sqrt(trace + 1);
      this.w = 0.25 / s;
      this.x = (m21 - m12) * s;
      this.y = (m02 - m20) * s;
      this.z = (m10 - m01) * s;
    } else if (m00 > m11 && m00 > m22) {
      const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
      this.w = (m21 - m12) / s;
      this.x = 0.25 * s;
      this.y = (m01 + m10) / s;
      this.z = (m02 + m20) / s;
    } else if (m11 > m22) {
      const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
      this.w = (m02 - m20) / s;
      this.x = (m01 + m10) / s;
      this.y = 0.25 * s;
      this.z = (m12 + m21) / s;
    } else {
      const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
      this.w = (m10 - m01) / s;
      this.x = (m02 + m20) / s;
      this.y = (m12 + m21) / s;
      this.z = 0.25 * s;
    }
    return this.normalize();
  }

  /**
   * Rotation that maps the frame (dirA, upA) onto (dirB, upB). Up vectors are
   * orthogonalised against their directions. Directions must be unit length.
   */
  setFromFramePair(dirA: Readonly<Vec3>, upA: Readonly<Vec3>, dirB: Readonly<Vec3>, upB: Readonly<Vec3>): this {
    const ua = _v0.copy(upA).projectOnPlane(dirA).normalize(Vec3.Y);
    const sa = _v1.crossVectors(dirA, ua);
    // Inverse of basis A (transpose) as a quaternion.
    const qa = _qa.setFromBasis(dirA, ua, sa).invert();
    const ub = _v2.copy(upB).projectOnPlane(dirB).normalize(Vec3.Y);
    const sb = _v0.crossVectors(dirB, ub);
    this.setFromBasis(dirB, ub, sb);
    return this.multiply(qa);
  }

  angleTo(q: Readonly<Quat>): number {
    const d = Math.min(1, Math.abs(this.dot(q)));
    return 2 * Math.acos(d);
  }

  /** Angle of this rotation in [0, pi]. */
  angle(): number {
    return 2 * Math.acos(Math.min(1, Math.abs(this.w)));
  }

  /** Flip sign so that this lies in the same hemisphere as ref. */
  alignHemisphere(ref: Readonly<Quat>): this {
    if (this.dot(ref) < 0) {
      this.x = -this.x;
      this.y = -this.y;
      this.z = -this.z;
      this.w = -this.w;
    }
    return this;
  }

  isFinite(): boolean {
    return Number.isFinite(this.x) && Number.isFinite(this.y) && Number.isFinite(this.z) && Number.isFinite(this.w);
  }

  equalsApprox(q: Readonly<Quat>, eps = 1e-6): boolean {
    return Math.abs(Math.abs(this.dot(q)) - 1) < eps;
  }
}

const _qa = new Quat();

/**
 * Swing-twist decomposition: q = swing * twist, twist is the rotation about
 * unit `axis`. Writes into the provided outputs.
 */
export function swingTwist(q: Readonly<Quat>, axis: Readonly<Vec3>, swing: Quat, twist: Quat): void {
  const d = q.x * axis.x + q.y * axis.y + q.z * axis.z;
  twist.set(axis.x * d, axis.y * d, axis.z * d, q.w);
  const l = twist.length();
  if (l < 1e-9) twist.identity();
  else twist.normalize();
  // swing = q * twist^-1
  swing.copy(twist).invert().premultiply(q);
}

/** Signed twist angle of q about axis, in (-pi, pi]. */
export function twistAngle(q: Readonly<Quat>, axis: Readonly<Vec3>): number {
  const d = q.x * axis.x + q.y * axis.y + q.z * axis.z;
  let a = 2 * Math.atan2(d, q.w);
  if (a > Math.PI) a -= 2 * Math.PI;
  if (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

export function quat(x = 0, y = 0, z = 0, w = 1): Quat {
  return new Quat(x, y, z, w);
}

/** Axis-angle helper that allocates. Intended for setup code, not per frame. */
export function quatAxisAngle(axis: Readonly<Vec3>, angle: number): Quat {
  return new Quat().setAxisAngle(axis, angle);
}
