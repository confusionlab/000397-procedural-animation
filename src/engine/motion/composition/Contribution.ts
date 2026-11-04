import { Quat } from '../../math/Quat';
import { Vec3 } from '../../math/Vec3';
import type { BodyRegion, EffectorId } from '../../rig/HumanoidBones';

/**
 * Contributions are the only way atoms influence the body. Atoms never write
 * the skeleton directly; the Composer resolves everything centrally.
 *
 * All records are pooled and reused frame to frame (no per-frame allocation
 * after warm-up).
 */

export type RotationMode = 'additive' | 'absolute';

export interface RotationRecord {
  bone: number;
  /** Additive: delta in the parent frame (pre-multiplied). Absolute: target local rotation. */
  rotation: Quat;
  mode: RotationMode;
  weight: number;
  priority: number;
}

export interface PelvisRecord {
  /** Root-frame offset (additive) or root-frame hips position (absolute). */
  position: Vec3;
  mode: RotationMode;
  weight: number;
  priority: number;
}

export type EffectorKind = 'contact' | 'goal';

export interface EffectorRecord {
  effector: EffectorId;
  /** World-space target position of the end joint (ankle / wrist). */
  position: Vec3;
  /** World-space target rotation of the end bone. */
  rotation: Quat;
  rotationWeight: number;
  /** Optional world-space direction the mid joint should bend toward. */
  pole: Vec3;
  hasPole: boolean;
  weight: number;
  priority: number;
  kind: EffectorKind;
  /** Contact pivot in the end bone's frame (ground contact point). */
  pivot: Vec3;
  hasPivot: boolean;
}

export type OrientationMode = 'direction' | 'rotation';

export interface OrientationRecord {
  /** Bones from proximal to distal; the last one is the controlled bone. */
  chain: number[];
  /** Relative share of the correction each chain bone performs. */
  shares: number[];
  mode: OrientationMode;
  /** 'direction': world direction for the end bone's local +Z axis. */
  direction: Vec3;
  /** 'rotation': full world rotation target for the end bone. */
  rotation: Quat;
  /** Keep the end bone's roll level with this world up (direction mode). */
  keepLevel: boolean;
  weight: number;
  priority: number;
  /** Insertion order, used as a deterministic tie-breaker. */
  order: number;
}

export interface ClaimRecord {
  region: BodyRegion;
  weight: number;
  priority: number;
}

export interface ExpressionRecord {
  name: string;
  value: number;
  weight: number;
}

function pool<T>(arr: T[], n: number, make: () => T): T {
  if (n < arr.length) return arr[n];
  const v = make();
  arr.push(v);
  return v;
}

export class ContributionBuffer {
  readonly rotations: RotationRecord[] = [];
  readonly pelvis: PelvisRecord[] = [];
  readonly effectors: EffectorRecord[] = [];
  readonly orientations: OrientationRecord[] = [];
  readonly claims: ClaimRecord[] = [];
  readonly expressions: ExpressionRecord[] = [];
  nRotations = 0;
  nPelvis = 0;
  nEffectors = 0;
  nOrientations = 0;
  nClaims = 0;
  nExpressions = 0;

  constructor(public defaultPriority: number) {}

  clear(): void {
    this.nRotations = 0;
    this.nPelvis = 0;
    this.nEffectors = 0;
    this.nOrientations = 0;
    this.nClaims = 0;
    this.nExpressions = 0;
  }

  get total(): number {
    return this.nRotations + this.nPelvis + this.nEffectors + this.nOrientations + this.nClaims + this.nExpressions;
  }

  /** Additive rotation delta in the parent frame. */
  rotate(bone: number, q: Readonly<Quat>, weight = 1, priority = this.defaultPriority): void {
    if (bone < 0 || weight <= 0) return;
    const r = pool(this.rotations, this.nRotations++, () => ({ bone: 0, rotation: new Quat(), mode: 'additive' as RotationMode, weight: 0, priority: 0 }));
    r.bone = bone;
    r.rotation.copy(q);
    r.mode = 'additive';
    r.weight = weight;
    r.priority = priority;
  }

  /** Additive rotation about a parent-frame axis. */
  rotateAxis(bone: number, axis: Readonly<Vec3>, angle: number, weight = 1, priority = this.defaultPriority): void {
    if (bone < 0 || weight <= 0 || angle === 0) return;
    _q.setAxisAngle(axis, angle);
    this.rotate(bone, _q, weight, priority);
  }

  /** Additive rotation from a parent-frame rotation vector (radians). */
  rotateVector(bone: number, rx: number, ry: number, rz: number, weight = 1, priority = this.defaultPriority): void {
    if (bone < 0 || weight <= 0 || (rx === 0 && ry === 0 && rz === 0)) return;
    _q.setFromRotationVector(rx, ry, rz);
    this.rotate(bone, _q, weight, priority);
  }

  /** Absolute local rotation preference (blended by priority cascade). */
  poseTarget(bone: number, q: Readonly<Quat>, weight = 1, priority = this.defaultPriority): void {
    if (bone < 0 || weight <= 0) return;
    const r = pool(this.rotations, this.nRotations++, () => ({ bone: 0, rotation: new Quat(), mode: 'absolute' as RotationMode, weight: 0, priority: 0 }));
    r.bone = bone;
    r.rotation.copy(q);
    r.mode = 'absolute';
    r.weight = weight;
    r.priority = priority;
  }

  /** Additive hips offset in the motion-root frame (x = left, y = up, z = forward). */
  pelvisOffset(x: number, y: number, z: number, weight = 1, priority = this.defaultPriority): void {
    if (weight <= 0) return;
    const r = pool(this.pelvis, this.nPelvis++, () => ({ position: new Vec3(), mode: 'additive' as RotationMode, weight: 0, priority: 0 }));
    r.position.set(x, y, z);
    r.mode = 'additive';
    r.weight = weight;
    r.priority = priority;
  }

  /** Absolute hips position in the motion-root frame. */
  pelvisTarget(p: Readonly<Vec3>, weight = 1, priority = this.defaultPriority): void {
    if (weight <= 0) return;
    const r = pool(this.pelvis, this.nPelvis++, () => ({ position: new Vec3(), mode: 'absolute' as RotationMode, weight: 0, priority: 0 }));
    r.position.copy(p);
    r.mode = 'absolute';
    r.weight = weight;
    r.priority = priority;
  }

  effector(
    effector: EffectorId,
    position: Readonly<Vec3>,
    rotation: Readonly<Quat> | null,
    rotationWeight: number,
    weight = 1,
    priority = this.defaultPriority,
    kind: EffectorKind = 'goal',
    pole: Readonly<Vec3> | null = null,
    pivot: Readonly<Vec3> | null = null,
  ): void {
    if (weight <= 0) return;
    const r = pool(this.effectors, this.nEffectors++, () => ({
      effector: 'leftHand' as EffectorId,
      position: new Vec3(),
      rotation: new Quat(),
      rotationWeight: 0,
      pole: new Vec3(),
      hasPole: false,
      pivot: new Vec3(),
      hasPivot: false,
      weight: 0,
      priority: 0,
      kind: 'goal' as EffectorKind,
    }));
    r.effector = effector;
    r.position.copy(position);
    if (rotation) r.rotation.copy(rotation);
    else r.rotation.identity();
    r.rotationWeight = rotation ? rotationWeight : 0;
    r.hasPole = !!pole;
    if (pole) r.pole.copy(pole);
    r.weight = weight;
    r.priority = priority;
    r.kind = kind;
    r.hasPivot = !!pivot;
    if (pivot) r.pivot.copy(pivot);
  }

  orientDirection(
    chain: readonly number[],
    shares: readonly number[],
    direction: Readonly<Vec3>,
    weight = 1,
    priority = this.defaultPriority,
    keepLevel = true,
  ): void {
    const r = this.orientationRecord(chain, shares, weight, priority);
    if (!r) return;
    r.mode = 'direction';
    r.direction.copy(direction);
    r.keepLevel = keepLevel;
  }

  orientRotation(chain: readonly number[], shares: readonly number[], rotation: Readonly<Quat>, weight = 1, priority = this.defaultPriority): void {
    const r = this.orientationRecord(chain, shares, weight, priority);
    if (!r) return;
    r.mode = 'rotation';
    r.rotation.copy(rotation);
    r.keepLevel = false;
  }

  private orientationRecord(chain: readonly number[], shares: readonly number[], weight: number, priority: number): OrientationRecord | null {
    if (weight <= 0) return null;
    const r = pool(this.orientations, this.nOrientations++, () => ({
      chain: [] as number[],
      shares: [] as number[],
      mode: 'direction' as OrientationMode,
      direction: new Vec3(),
      rotation: new Quat(),
      keepLevel: true,
      weight: 0,
      priority: 0,
      order: 0,
    }));
    r.chain.length = 0;
    r.shares.length = 0;
    for (let i = 0; i < chain.length; i++) {
      if (chain[i] < 0) continue;
      r.chain.push(chain[i]);
      r.shares.push(shares[i] ?? 1);
    }
    if (r.chain.length === 0) {
      this.nOrientations--;
      return null;
    }
    r.weight = weight;
    r.priority = priority;
    return r;
  }

  /** Claim a region: lower-priority contributions there are scaled by (1 - weight). */
  claim(region: BodyRegion, weight: number, priority = this.defaultPriority): void {
    if (weight <= 0) return;
    const r = pool(this.claims, this.nClaims++, () => ({ region: 'root' as BodyRegion, weight: 0, priority: 0 }));
    r.region = region;
    r.weight = Math.min(1, weight);
    r.priority = priority;
  }

  expression(name: string, value: number, weight = 1): void {
    const r = pool(this.expressions, this.nExpressions++, () => ({ name: '', value: 0, weight: 0 }));
    r.name = name;
    r.value = value;
    r.weight = weight;
  }
}

const _q = new Quat();
