import { Quat } from '../math/Quat';
import { Vec3 } from '../math/Vec3';
import { HUMAN_BONE_NAMES, HUMAN_BONE_SPEC, type HumanBoneName } from '../rig/HumanoidBones';
import { HumanoidSkeleton, type SkeletonBuildOptions } from '../rig/Skeleton';
import type { WorldPose } from '../skeleton/Pose';

/**
 * Retargeting between the canonical humanoid and an arbitrary source rig.
 *
 * The engine animates the canonical skeleton, whose rest world rotations are
 * all identity (T-pose, +Z forward). A source rig has arbitrary bone axes,
 * rest orientations, intermediate (unmapped) nodes, scale and possibly an
 * A-pose. Calibration computes, for every source node X, its world rotation
 * *in the canonical rest pose*: R'_X = A_X · Rw_X, where Rw_X is its rest
 * world rotation and A_X the alignment applied by pose normalization (arms
 * rotated into a T-pose). At runtime, with canonical world rotations W_c:
 *
 *   W_X     = W_c(anc(X)) · R'_X                (rigid follow of nearest mapped ancestor)
 *   local_s = R'_P⁻¹ · W_c(anc(P))⁻¹ · W_c(s) · R'_s   for mapped s with source parent P
 *
 * so motion is independent of the source rig's bone axes and proportions
 * (the canonical skeleton is built from the source joint positions).
 */

export interface SourceBone {
  /** Unique id within the rig (node name or index). */
  id: string;
  parent: string | null;
  position: Vec3;
  rotation: Quat;
  /** Uniform scale of the node. */
  scale: number;
}

export interface SourceRig {
  /** Nodes in parent-before-child order. */
  bones: SourceBone[];
}

export type BoneMapping = Partial<Record<HumanBoneName, string>>;

export interface RigAdapter {
  readonly skeleton: HumanoidSkeleton;
  /** Map a canonical world pose (character-root frame) to source-local transforms. */
  apply(world: WorldPose, out: Map<string, { rotation: Quat; position?: Vec3 }>): void;
}

/** Mixamo-style names (prefix stripped by `normalizeBoneName`). */
export const MIXAMO_MAPPING: BoneMapping = {
  hips: 'Hips', spine: 'Spine', chest: 'Spine1', upperChest: 'Spine2', neck: 'Neck', head: 'Head',
  leftEye: 'LeftEye', rightEye: 'RightEye',
  leftShoulder: 'LeftShoulder', leftUpperArm: 'LeftArm', leftLowerArm: 'LeftForeArm', leftHand: 'LeftHand',
  rightShoulder: 'RightShoulder', rightUpperArm: 'RightArm', rightLowerArm: 'RightForeArm', rightHand: 'RightHand',
  leftUpperLeg: 'LeftUpLeg', leftLowerLeg: 'LeftLeg', leftFoot: 'LeftFoot', leftToes: 'LeftToeBase',
  rightUpperLeg: 'RightUpLeg', rightLowerLeg: 'RightLeg', rightFoot: 'RightFoot', rightToes: 'RightToeBase',
  leftThumbMetacarpal: 'LeftHandThumb1', leftThumbProximal: 'LeftHandThumb2', leftThumbDistal: 'LeftHandThumb3',
  leftIndexProximal: 'LeftHandIndex1', leftIndexIntermediate: 'LeftHandIndex2', leftIndexDistal: 'LeftHandIndex3',
  leftMiddleProximal: 'LeftHandMiddle1', leftMiddleIntermediate: 'LeftHandMiddle2', leftMiddleDistal: 'LeftHandMiddle3',
  leftRingProximal: 'LeftHandRing1', leftRingIntermediate: 'LeftHandRing2', leftRingDistal: 'LeftHandRing3',
  leftLittleProximal: 'LeftHandPinky1', leftLittleIntermediate: 'LeftHandPinky2', leftLittleDistal: 'LeftHandPinky3',
  rightThumbMetacarpal: 'RightHandThumb1', rightThumbProximal: 'RightHandThumb2', rightThumbDistal: 'RightHandThumb3',
  rightIndexProximal: 'RightHandIndex1', rightIndexIntermediate: 'RightHandIndex2', rightIndexDistal: 'RightHandIndex3',
  rightMiddleProximal: 'RightHandMiddle1', rightMiddleIntermediate: 'RightHandMiddle2', rightMiddleDistal: 'RightHandMiddle3',
  rightRingProximal: 'RightHandRing1', rightRingIntermediate: 'RightHandRing2', rightRingDistal: 'RightHandRing3',
  rightLittleProximal: 'RightHandPinky1', rightLittleIntermediate: 'RightHandPinky2', rightLittleDistal: 'RightHandPinky3',
};

/** Identity mapping for rigs already named with VRM humanoid names. */
export const VRM_NAME_MAPPING: BoneMapping = Object.fromEntries(HUMAN_BONE_NAMES.map((n) => [n, n])) as BoneMapping;

export function normalizeBoneName(name: string): string {
  return name.replace(/^mixamorig\d*[:_]?/i, '').replace(/^.*[|:]/, '');
}

/** Find a mapping by matching normalized names against a preset. */
export function autoMap(boneIds: readonly string[], preset: BoneMapping): BoneMapping {
  const byNorm = new Map(boneIds.map((id) => [normalizeBoneName(id).toLowerCase(), id]));
  const out: BoneMapping = {};
  for (const [h, n] of Object.entries(preset) as [HumanBoneName, string][]) {
    const id = byNorm.get(n.toLowerCase());
    if (id) out[h] = id;
  }
  return out;
}

interface NodeCal {
  bone: SourceBone;
  parent: number;
  worldPos: Vec3;
  worldRot: Quat;
  worldScale: number;
  /** Calibrated canonical-rest world rotation R'_X. */
  cal: Quat;
  /** Canonical bone index of the nearest mapped ancestor-or-self (-1 = root). */
  anc: number;
  /** Canonical bone index if this node is mapped. */
  canonical: number;
}

export interface RetargetOptions extends SkeletonBuildOptions {
  /** Straighten A-posed arms into the canonical T-pose (default true). */
  normalizeArms?: boolean;
}

export class RetargetMap implements RigAdapter {
  readonly skeleton: HumanoidSkeleton;
  private readonly nodes: NodeCal[];
  private readonly mapped: { node: number; canonical: number; parentNode: number }[] = [];
  private readonly hipsNode: number;
  private readonly hipsParentInv = new Quat();
  private readonly hipsParentPos = new Vec3();
  private hipsParentScale = 1;

  constructor(source: SourceRig, mapping: BoneMapping, opts: RetargetOptions = {}) {
    const index = new Map<string, number>();
    this.nodes = source.bones.map((b, i) => {
      index.set(b.id, i);
      return { bone: b, parent: -1, worldPos: new Vec3(), worldRot: new Quat(), worldScale: 1, cal: new Quat(), anc: -1, canonical: -1 };
    });
    // Rest world transforms.
    for (const n of this.nodes) {
      n.parent = n.bone.parent !== null ? index.get(n.bone.parent) ?? -1 : -1;
      if (n.parent < 0) {
        n.worldRot.copy(n.bone.rotation);
        n.worldPos.copy(n.bone.position);
        n.worldScale = n.bone.scale;
      } else {
        const p = this.nodes[n.parent];
        n.worldRot.multiplyQuats(p.worldRot, n.bone.rotation);
        n.worldPos.copy(n.bone.position).scale(p.worldScale).applyQuat(p.worldRot).add(p.worldPos);
        n.worldScale = p.worldScale * n.bone.scale;
      }
    }
    const nodeOf = new Map<HumanBoneName, number>();
    for (const [h, id] of Object.entries(mapping) as [HumanBoneName, string][]) {
      const i = index.get(id);
      if (i !== undefined) nodeOf.set(h, i);
    }

    // Canonical rest positions, with optional arm normalization.
    const positions: Partial<Record<HumanBoneName, Vec3>> = {};
    for (const [h, i] of nodeOf) positions[h] = this.nodes[i].worldPos.clone();
    const align = new Map<number, Quat>(); // node index -> alignment rotation
    const present = new Set(nodeOf.keys());
    if (opts.normalizeArms !== false) {
      for (const side of ['left', 'right'] as const) {
        const s = side === 'left' ? 1 : -1;
        const target = new Vec3(s, 0, 0);
        for (const [jointName, childName] of [
          [`${side}UpperArm`, `${side}LowerArm`],
          [`${side}LowerArm`, `${side}Hand`],
        ] as [HumanBoneName, HumanBoneName][]) {
          const pj = positions[jointName];
          const pc = positions[childName];
          if (!pj || !pc) continue;
          const dir = new Vec3().subVectors(pc, pj).normalize();
          const q = new Quat().setFromUnitVectors(dir, target);
          if (q.angle() < 1e-4) continue;
          // Rotate every canonical descendant (and source descendant node).
          for (const h of present) {
            if (h === jointName || !isDescendant(h, jointName, present)) continue;
            positions[h]!.sub(pj).applyQuat(q).add(pj);
          }
          const jointNode = nodeOf.get(jointName)!;
          for (let i = 0; i < this.nodes.length; i++) {
            if (i === jointNode || isNodeDescendant(this.nodes, i, jointNode)) {
              const prev = align.get(i) ?? new Quat();
              align.set(i, new Quat().multiplyQuats(q, prev));
            }
          }
        }
      }
    }
    this.skeleton = HumanoidSkeleton.fromRestPositions(positions, opts);

    // Calibrated rotations and mapped ancestors.
    const canonicalOfNode = new Map<number, number>();
    for (const [h, i] of nodeOf) {
      const ci = this.skeleton.index(h);
      if (ci >= 0) canonicalOfNode.set(i, ci);
    }
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      n.cal.copy(n.worldRot);
      const a = align.get(i);
      if (a) n.cal.premultiply(a);
      n.canonical = canonicalOfNode.get(i) ?? -1;
      n.anc = n.canonical >= 0 ? n.canonical : n.parent >= 0 ? this.nodes[n.parent].anc : -1;
    }
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      if (n.canonical >= 0) this.mapped.push({ node: i, canonical: n.canonical, parentNode: n.parent });
    }
    this.hipsNode = nodeOf.get('hips')!;
    const hp = this.nodes[this.hipsNode].parent;
    if (hp >= 0) {
      this.hipsParentInv.copy(this.nodes[hp].worldRot).invert();
      this.hipsParentPos.copy(this.nodes[hp].worldPos);
      this.hipsParentScale = this.nodes[hp].worldScale;
    }
  }

  /** Source node id for a canonical bone. */
  sourceId(name: HumanBoneName): string | undefined {
    const ci = this.skeleton.index(name);
    const m = this.mapped.find((x) => x.canonical === ci);
    return m ? this.nodes[m.node].bone.id : undefined;
  }

  apply(world: WorldPose, out: Map<string, { rotation: Quat; position?: Vec3 }>): void {
    // Canonical world rotations relative to the character root.
    const rootInv = _rootInv.copy(world.rootRotation).invert();
    for (const m of this.mapped) {
      const n = this.nodes[m.node];
      const Wc = _wc.multiplyQuats(rootInv, world.rotation[m.canonical]);
      // Parent's animated world rotation: W_c(anc(P)) · R'_P (identity anc = root).
      let parentW: Quat;
      if (m.parentNode >= 0) {
        const p = this.nodes[m.parentNode];
        if (p.anc >= 0) parentW = _pw.multiplyQuats(rootInv, world.rotation[p.anc]).multiply(p.cal);
        else parentW = _pw.copy(p.cal);
      } else parentW = _pw.identity();
      let rec = out.get(n.bone.id);
      if (!rec) {
        rec = { rotation: new Quat() };
        out.set(n.bone.id, rec);
      }
      rec.rotation.copy(parentW).invert().multiply(Wc).multiply(n.cal);
      if (m.node === this.hipsNode) {
        // Hips translation into the source parent's local space.
        const p = _p.subVectors(world.position[m.canonical], world.rootPosition).applyQuat(rootInv);
        p.sub(this.hipsParentPos).applyQuat(this.hipsParentInv).scale(1 / this.hipsParentScale);
        if (!rec.position) rec.position = new Vec3();
        rec.position.copy(p);
      }
    }
  }
}

const _rootInv = new Quat();
const _wc = new Quat();
const _pw = new Quat();
const _p = new Vec3();

function isDescendant(h: HumanBoneName, ancestor: HumanBoneName, present: ReadonlySet<HumanBoneName>): boolean {
  let p = resolveParentSafe(h, present);
  while (p) {
    if (p === ancestor) return true;
    p = resolveParentSafe(p, present);
  }
  return false;
}

function resolveParentSafe(h: HumanBoneName, present: ReadonlySet<HumanBoneName>): HumanBoneName | null {
  let p = HUMAN_BONE_SPEC[h].parent;
  while (p && !present.has(p)) p = HUMAN_BONE_SPEC[p].parent;
  return p;
}

function isNodeDescendant(nodes: NodeCal[], i: number, ancestor: number): boolean {
  let p = nodes[i].parent;
  while (p >= 0) {
    if (p === ancestor) return true;
    p = nodes[p].parent;
  }
  return false;
}
