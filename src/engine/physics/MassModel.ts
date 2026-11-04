import { Vec3 } from '../math/Vec3';
import type { HumanBoneName } from '../rig/HumanoidBones';
import type { HumanoidSkeleton } from '../rig/Skeleton';
import type { WorldPose } from '../skeleton/Pose';

/**
 * Segmental mass model after de Leva (1996), adjusting Zatsiorsky–Seluyanov
 * parameters (male). Each segment's COM lies at `ratio` along proximal →
 * distal. This is an approximation for balance reasoning, not a dynamics
 * model: it ignores segment inertia tensors and soft-tissue motion.
 */
interface SegmentDef {
  name: string;
  proximal: HumanBoneName[];
  /** Distal joint candidates; if none present, `distalOffset` from proximal in its frame. */
  distal: HumanBoneName[];
  distalOffset?: [number, number, number];
  mass: number;
  ratio: number;
}

const SEGMENTS: SegmentDef[] = [
  { name: 'lowerTrunk', proximal: ['hips'], distal: ['spine'], mass: 0.1117, ratio: 0.45 },
  { name: 'middleTrunk', proximal: ['spine'], distal: ['chest', 'upperChest', 'neck', 'head'], mass: 0.1633, ratio: 0.5 },
  { name: 'upperTrunk', proximal: ['chest', 'spine'], distal: ['neck', 'head'], mass: 0.1596, ratio: 0.5 },
  { name: 'head', proximal: ['head'], distal: [], distalOffset: [0, 0.2, 0.02], mass: 0.0694, ratio: 0.5 },
  { name: 'leftUpperArm', proximal: ['leftUpperArm'], distal: ['leftLowerArm'], mass: 0.0271, ratio: 0.5772 },
  { name: 'rightUpperArm', proximal: ['rightUpperArm'], distal: ['rightLowerArm'], mass: 0.0271, ratio: 0.5772 },
  { name: 'leftForearm', proximal: ['leftLowerArm'], distal: ['leftHand'], mass: 0.0162, ratio: 0.4574 },
  { name: 'rightForearm', proximal: ['rightLowerArm'], distal: ['rightHand'], mass: 0.0162, ratio: 0.4574 },
  { name: 'leftHand', proximal: ['leftHand'], distal: ['leftMiddleProximal'], distalOffset: [0.09, 0, 0], mass: 0.0061, ratio: 0.79 },
  { name: 'rightHand', proximal: ['rightHand'], distal: ['rightMiddleProximal'], distalOffset: [-0.09, 0, 0], mass: 0.0061, ratio: 0.79 },
  { name: 'leftThigh', proximal: ['leftUpperLeg'], distal: ['leftLowerLeg'], mass: 0.1416, ratio: 0.4095 },
  { name: 'rightThigh', proximal: ['rightUpperLeg'], distal: ['rightLowerLeg'], mass: 0.1416, ratio: 0.4095 },
  { name: 'leftShank', proximal: ['leftLowerLeg'], distal: ['leftFoot'], mass: 0.0433, ratio: 0.4459 },
  { name: 'rightShank', proximal: ['rightLowerLeg'], distal: ['rightFoot'], mass: 0.0433, ratio: 0.4459 },
  { name: 'leftFoot', proximal: ['leftFoot'], distal: ['leftToes'], distalOffset: [0, -0.05, 0.13], mass: 0.0137, ratio: 0.44 },
  { name: 'rightFoot', proximal: ['rightFoot'], distal: ['rightToes'], distalOffset: [0, -0.05, 0.13], mass: 0.0137, ratio: 0.44 },
];

interface ResolvedSegment {
  name: string;
  proximal: number;
  distal: number;
  offset: Vec3;
  mass: number;
  ratio: number;
}

const _a = new Vec3();
const _b = new Vec3();

export class MassModel {
  readonly segments: ResolvedSegment[] = [];
  readonly totalFraction: number;

  constructor(readonly skeleton: HumanoidSkeleton) {
    const scale = skeleton.proportions.height / 1.75;
    for (const s of SEGMENTS) {
      const prox = skeleton.first(...s.proximal);
      if (prox < 0) continue;
      let distal = -1;
      for (const d of s.distal) {
        const i = skeleton.index(d);
        if (i >= 0 && i !== prox) {
          distal = i;
          break;
        }
      }
      // Avoid double counting when chest is absent: upperTrunk then shares spine.
      const off = s.distalOffset ?? [0, 0.15, 0];
      this.segments.push({
        name: s.name,
        proximal: prox,
        distal,
        offset: new Vec3(off[0] * scale, off[1] * scale, off[2] * scale),
        mass: s.mass,
        ratio: s.ratio,
      });
    }
    this.totalFraction = this.segments.reduce((a, s) => a + s.mass, 0);
  }

  /** Whole-body centre of mass from a world pose. */
  computeCOM(world: WorldPose, out: Vec3): Vec3 {
    out.set(0, 0, 0);
    for (const s of this.segments) {
      const p = world.position[s.proximal];
      if (s.distal >= 0) _b.copy(world.position[s.distal]);
      else _b.copy(s.offset).applyQuat(world.rotation[s.proximal]).add(p);
      _a.lerpVectors(p, _b, s.ratio);
      out.addScaled(_a, s.mass);
    }
    return out.scale(1 / this.totalFraction);
  }
}
