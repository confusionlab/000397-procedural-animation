import { Vec3 } from '../math/Vec3';
import {
  HUMAN_BONE_SPEC,
  HUMAN_BONE_SPECS,
  REQUIRED_HUMAN_BONES,
  type BodyRegion,
  type HumanBoneName,
} from './HumanoidBones';

/**
 * Canonical (normalized) humanoid skeleton.
 *
 * Normalization rule: in the canonical rest pose every bone's world rotation
 * is the identity, so bone-local axes coincide with the character frame
 * (+X = character's left, +Y = up, +Z = forward). The rest pose is a T-pose.
 * A pose therefore stores only rotations *relative to rest*, which makes
 * motion data independent of any particular mesh's bone axes. Imported rigs
 * are mapped onto this representation by a RigAdapter.
 */
export interface SkeletonBone {
  readonly index: number;
  readonly name: HumanBoneName;
  /** Index of the canonical parent, -1 for hips. */
  readonly parent: number;
  /** Offset from parent joint in the canonical (world-aligned) rest frame. */
  readonly restOffset: Vec3;
  /** Rest position relative to the character motion root (ground origin). */
  readonly restPosition: Vec3;
  /** Exclusive end of this bone's subtree in DFS order. */
  subtreeEnd: number;
  readonly region: BodyRegion;
  readonly depth: number;
}

export interface FootGeometry {
  /** Ankle joint height above the sole when the foot is flat. */
  ankleHeight: number;
  /** Horizontal distance from ankle to heel contact point (positive). */
  heelBack: number;
  /** Horizontal distance from ankle to ball-of-foot pivot. */
  ballForward: number;
  /** Horizontal distance from ankle to toe tip. */
  toeForward: number;
  /** Lateral half width of the sole. */
  halfWidth: number;
}

export interface SkeletonProportions {
  height: number;
  massKg: number;
  hipsHeight: number;
  hipJointHeight: number;
  thighLength: number;
  shankLength: number;
  legLength: number;
  hipWidth: number;
  upperArmLength: number;
  forearmLength: number;
  armLength: number;
  shoulderWidth: number;
  eyeHeight: number;
  foot: FootGeometry;
}

export interface SkeletonBuildOptions {
  height?: number;
  massKg?: number;
  foot?: Partial<FootGeometry>;
}

export class SkeletonValidationError extends Error {}

export interface ValidationReport {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

/** Validate a set of present bones against the VRM 1.0 humanoid rules. */
export function validateHumanoidBones(present: Iterable<HumanBoneName>): ValidationReport {
  const set = new Set(present);
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const req of REQUIRED_HUMAN_BONES) if (!set.has(req)) errors.push(`missing required bone "${req}"`);
  for (const name of set) {
    const spec = HUMAN_BONE_SPEC[name];
    if (!spec) {
      errors.push(`unknown bone "${name}"`);
      continue;
    }
    for (const dep of spec.requires ?? []) if (!set.has(dep)) errors.push(`"${name}" requires "${dep}"`);
    // Finger chains: a distal segment without its proximal parent is
    // structurally ambiguous. Flag it but do not reject the rig.
    if (spec.region === 'leftHand' || spec.region === 'rightHand') {
      if (spec.parent && !spec.parent.endsWith('Hand') && !set.has(spec.parent)) {
        warnings.push(`finger bone "${name}" present without "${spec.parent}"`);
      }
    }
  }
  return { ok: errors.length === 0, errors, warnings };
}

/** Nearest present ancestor following the spec's expected-parent chain. */
export function resolveParent(name: HumanBoneName, present: ReadonlySet<HumanBoneName>): HumanBoneName | null {
  let p = HUMAN_BONE_SPEC[name].parent;
  while (p && !present.has(p)) p = HUMAN_BONE_SPEC[p].parent;
  return p;
}

export class HumanoidSkeleton {
  readonly bones: readonly SkeletonBone[];
  readonly proportions: SkeletonProportions;
  private readonly indexByName: Map<HumanBoneName, number>;

  private constructor(bones: SkeletonBone[], proportions: SkeletonProportions) {
    this.bones = bones;
    this.proportions = proportions;
    this.indexByName = new Map(bones.map((b) => [b.name, b.index]));
  }

  get count(): number {
    return this.bones.length;
  }

  has(name: HumanBoneName): boolean {
    return this.indexByName.has(name);
  }

  /** Index of a bone, or -1 when the rig does not have it. */
  index(name: HumanBoneName): number {
    return this.indexByName.get(name) ?? -1;
  }

  /** Index of a bone that must exist (required bones). */
  req(name: HumanBoneName): number {
    const i = this.indexByName.get(name);
    if (i === undefined) throw new SkeletonValidationError(`bone ${name} missing`);
    return i;
  }

  bone(name: HumanBoneName): SkeletonBone | undefined {
    const i = this.indexByName.get(name);
    return i === undefined ? undefined : this.bones[i];
  }

  /** First present bone among candidates (e.g. upperChest ?? chest ?? spine). */
  first(...names: HumanBoneName[]): number {
    for (const n of names) {
      const i = this.indexByName.get(n);
      if (i !== undefined) return i;
    }
    return -1;
  }

  names(): HumanBoneName[] {
    return this.bones.map((b) => b.name);
  }

  /**
   * Build a canonical skeleton from rest-pose joint positions expressed in
   * the character frame (root on the ground at the origin, facing +Z).
   */
  static fromRestPositions(
    positions: Partial<Record<HumanBoneName, Readonly<Vec3>>>,
    options: SkeletonBuildOptions = {},
  ): HumanoidSkeleton {
    const present = new Set(Object.keys(positions) as HumanBoneName[]);
    const report = validateHumanoidBones(present);
    if (!report.ok) throw new SkeletonValidationError(report.errors.join('; '));

    // Children lists in spec order => deterministic DFS ordering.
    const children = new Map<HumanBoneName | null, HumanBoneName[]>();
    for (const spec of HUMAN_BONE_SPECS) {
      if (!present.has(spec.name)) continue;
      const parent = resolveParent(spec.name, present);
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent)!.push(spec.name);
    }

    const bones: SkeletonBone[] = [];
    const visit = (name: HumanBoneName, parentIndex: number, depth: number) => {
      const pos = new Vec3().copy(positions[name]!);
      const parentPos = parentIndex >= 0 ? bones[parentIndex].restPosition : new Vec3();
      const bone: SkeletonBone = {
        index: bones.length,
        name,
        parent: parentIndex,
        restOffset: new Vec3().subVectors(pos, parentPos),
        restPosition: pos,
        subtreeEnd: -1,
        region: HUMAN_BONE_SPEC[name].region,
        depth,
      };
      bones.push(bone);
      for (const c of children.get(name) ?? []) visit(c, bone.index, depth + 1);
      bone.subtreeEnd = bones.length;
    };
    for (const root of children.get(null) ?? []) visit(root, -1, 0);

    const P = (n: HumanBoneName) => positions[n]!;
    const dist = (a: HumanBoneName, b: HumanBoneName) => new Vec3().copy(P(a)).distanceTo(P(b));
    const thigh = (dist('leftUpperLeg', 'leftLowerLeg') + dist('rightUpperLeg', 'rightLowerLeg')) / 2;
    const shank = (dist('leftLowerLeg', 'leftFoot') + dist('rightLowerLeg', 'rightFoot')) / 2;
    const upperArm = (dist('leftUpperArm', 'leftLowerArm') + dist('rightUpperArm', 'rightLowerArm')) / 2;
    const forearm = (dist('leftLowerArm', 'leftHand') + dist('rightLowerArm', 'rightHand')) / 2;
    const hipJointHeight = (P('leftUpperLeg').y + P('rightUpperLeg').y) / 2;
    const headY = P('head').y;
    const eyeHeight = positions.leftEye ? positions.leftEye.y : headY + (headY - P('leftUpperArm').y) * 0.9;
    const height = options.height ?? estimateHeight(positions);

    const ankleHeight = (P('leftFoot').y + P('rightFoot').y) / 2;
    let ballForward: number;
    if (positions.leftToes) {
      ballForward = Math.max(0.02, positions.leftToes.z - P('leftFoot').z);
    } else {
      ballForward = height * 0.073;
    }
    const footLength = ballForward / 0.48;
    const foot: FootGeometry = {
      ankleHeight: Math.max(0.02, ankleHeight),
      heelBack: footLength * 0.25,
      ballForward,
      toeForward: footLength * 0.75,
      halfWidth: footLength * 0.19,
      ...options.foot,
    };

    const proportions: SkeletonProportions = {
      height,
      massKg: options.massKg ?? 70,
      hipsHeight: P('hips').y,
      hipJointHeight,
      thighLength: thigh,
      shankLength: shank,
      legLength: thigh + shank,
      hipWidth: Math.abs(P('leftUpperLeg').x - P('rightUpperLeg').x),
      upperArmLength: upperArm,
      forearmLength: forearm,
      armLength: upperArm + forearm,
      shoulderWidth: Math.abs(P('leftUpperArm').x - P('rightUpperArm').x),
      eyeHeight,
      foot,
    };
    return new HumanoidSkeleton(bones, proportions);
  }
}

function estimateHeight(positions: Partial<Record<HumanBoneName, Readonly<Vec3>>>): number {
  const head = positions.head!;
  const neck = positions.neck ?? positions.upperChest ?? positions.chest ?? positions.spine!;
  // Crown is roughly 1.6 neck-to-head distances above the head joint.
  return head.y + Math.max(0.12, (head.y - neck.y) * 2.2);
}
