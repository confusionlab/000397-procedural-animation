/**
 * Minimal mutable 3D vector. The engine deliberately does not depend on
 * Three.js math so it can run headless (tests, workers, servers).
 *
 * Conventions: right-handed, Y up, meters. A character at rest faces +Z and
 * its left side points to +X (the VRM 1.0 convention).
 */
export class Vec3 {
  constructor(public x = 0, public y = 0, public z = 0) {}

  static readonly ZERO: Readonly<Vec3> = Object.freeze(new Vec3(0, 0, 0)) as Vec3;
  static readonly UP: Readonly<Vec3> = Object.freeze(new Vec3(0, 1, 0)) as Vec3;
  static readonly X: Readonly<Vec3> = Object.freeze(new Vec3(1, 0, 0)) as Vec3;
  static readonly Y: Readonly<Vec3> = Object.freeze(new Vec3(0, 1, 0)) as Vec3;
  static readonly Z: Readonly<Vec3> = Object.freeze(new Vec3(0, 0, 1)) as Vec3;

  set(x: number, y: number, z: number): this {
    this.x = x;
    this.y = y;
    this.z = z;
    return this;
  }

  copy(v: Readonly<Vec3>): this {
    this.x = v.x;
    this.y = v.y;
    this.z = v.z;
    return this;
  }

  clone(): Vec3 {
    return new Vec3(this.x, this.y, this.z);
  }

  add(v: Readonly<Vec3>): this {
    this.x += v.x;
    this.y += v.y;
    this.z += v.z;
    return this;
  }

  sub(v: Readonly<Vec3>): this {
    this.x -= v.x;
    this.y -= v.y;
    this.z -= v.z;
    return this;
  }

  addScaled(v: Readonly<Vec3>, s: number): this {
    this.x += v.x * s;
    this.y += v.y * s;
    this.z += v.z * s;
    return this;
  }

  subVectors(a: Readonly<Vec3>, b: Readonly<Vec3>): this {
    this.x = a.x - b.x;
    this.y = a.y - b.y;
    this.z = a.z - b.z;
    return this;
  }

  addVectors(a: Readonly<Vec3>, b: Readonly<Vec3>): this {
    this.x = a.x + b.x;
    this.y = a.y + b.y;
    this.z = a.z + b.z;
    return this;
  }

  scale(s: number): this {
    this.x *= s;
    this.y *= s;
    this.z *= s;
    return this;
  }

  negate(): this {
    this.x = -this.x;
    this.y = -this.y;
    this.z = -this.z;
    return this;
  }

  dot(v: Readonly<Vec3>): number {
    return this.x * v.x + this.y * v.y + this.z * v.z;
  }

  cross(v: Readonly<Vec3>): this {
    return this.crossVectors(this, v);
  }

  crossVectors(a: Readonly<Vec3>, b: Readonly<Vec3>): this {
    const ax = a.x, ay = a.y, az = a.z;
    const bx = b.x, by = b.y, bz = b.z;
    this.x = ay * bz - az * by;
    this.y = az * bx - ax * bz;
    this.z = ax * by - ay * bx;
    return this;
  }

  lengthSq(): number {
    return this.x * this.x + this.y * this.y + this.z * this.z;
  }

  length(): number {
    return Math.sqrt(this.lengthSq());
  }

  /** Length of the horizontal (XZ) projection. */
  lengthXZ(): number {
    return Math.sqrt(this.x * this.x + this.z * this.z);
  }

  normalize(fallback: Readonly<Vec3> = Vec3.Z): this {
    const l = this.length();
    if (l < 1e-12) return this.copy(fallback);
    return this.scale(1 / l);
  }

  distanceTo(v: Readonly<Vec3>): number {
    return Math.sqrt(this.distanceToSq(v));
  }

  distanceToSq(v: Readonly<Vec3>): number {
    const dx = this.x - v.x, dy = this.y - v.y, dz = this.z - v.z;
    return dx * dx + dy * dy + dz * dz;
  }

  distanceToXZ(v: Readonly<Vec3>): number {
    const dx = this.x - v.x, dz = this.z - v.z;
    return Math.sqrt(dx * dx + dz * dz);
  }

  lerp(v: Readonly<Vec3>, t: number): this {
    this.x += (v.x - this.x) * t;
    this.y += (v.y - this.y) * t;
    this.z += (v.z - this.z) * t;
    return this;
  }

  lerpVectors(a: Readonly<Vec3>, b: Readonly<Vec3>, t: number): this {
    this.x = a.x + (b.x - a.x) * t;
    this.y = a.y + (b.y - a.y) * t;
    this.z = a.z + (b.z - a.z) * t;
    return this;
  }

  /** Rotate by a unit quaternion (q * v * q^-1). */
  applyQuat(q: { x: number; y: number; z: number; w: number }): this {
    const x = this.x, y = this.y, z = this.z;
    const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
    // t = 2 * cross(q.xyz, v)
    const tx = 2 * (qy * z - qz * y);
    const ty = 2 * (qz * x - qx * z);
    const tz = 2 * (qx * y - qy * x);
    // v' = v + w * t + cross(q.xyz, t)
    this.x = x + qw * tx + (qy * tz - qz * ty);
    this.y = y + qw * ty + (qz * tx - qx * tz);
    this.z = z + qw * tz + (qx * ty - qy * tx);
    return this;
  }

  /** Rotate about the world Y axis by `yaw` radians. */
  rotateY(yaw: number): this {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const x = this.x, z = this.z;
    this.x = x * c + z * s;
    this.z = -x * s + z * c;
    return this;
  }

  /** Remove the component along unit vector n. */
  projectOnPlane(n: Readonly<Vec3>): this {
    const d = this.dot(n);
    this.x -= n.x * d;
    this.y -= n.y * d;
    this.z -= n.z * d;
    return this;
  }

  clampLength(max: number): this {
    const l = this.length();
    if (l > max && l > 0) this.scale(max / l);
    return this;
  }

  isFinite(): boolean {
    return Number.isFinite(this.x) && Number.isFinite(this.y) && Number.isFinite(this.z);
  }

  toArray(): [number, number, number] {
    return [this.x, this.y, this.z];
  }
}

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  return new Vec3(x, y, z);
}
