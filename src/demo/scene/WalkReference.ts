import { AnimationMixer, Quaternion, Vector3 } from 'three';
import type { Bone } from 'three';
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js';
import type { ProceduralCharacter } from '../../engine/Character';
import { HumanSkin } from '../character/HumanSkin';
import type { HumanBoneName } from '../../engine/rig/semantics';

export const CAPTURE_CYCLES = {
  walk: { file: 'cmu-35-01.bvh', start: 1.20, duration: 1.12, label: 'CMU walk 35/01' },
  run: { file: 'cmu-35-17.bvh', start: 0.283333, duration: 0.75, label: 'CMU run 35/17' },
};
const mapping: Partial<Record<HumanBoneName, string>> = {
  hips: 'Hips', spine: 'LowerBack', chest: 'Spine', upperChest: 'Spine1', neck: 'Neck', head: 'Head',
  leftShoulder: 'LeftShoulder', leftUpperArm: 'LeftArm', leftLowerArm: 'LeftForeArm', leftHand: 'LeftHand',
  rightShoulder: 'RightShoulder', rightUpperArm: 'RightArm', rightLowerArm: 'RightForeArm', rightHand: 'RightHand',
  leftUpperLeg: 'LeftUpLeg', leftLowerLeg: 'LeftLeg', leftFoot: 'LeftFoot', leftToes: 'LeftToeBase',
  rightUpperLeg: 'RightUpLeg', rightLowerLeg: 'RightLeg', rightFoot: 'RightFoot', rightToes: 'RightToeBase',
};
export interface CaptureCycle { file: string; start: number; duration: number; label: string; }
interface Capture { duration: number; root: Bone; mixer: AnimationMixer; bones: Map<HumanBoneName, Bone>; rest: Map<HumanBoneName, Quaternion>; scale: number; }

/** Captured rotations retargeted onto the same human mesh; never feeds the procedural engine. */
export class WalkReference {
  readonly display;
  kind: 'walk' | 'run' = 'walk';
  private readonly rotation = new Quaternion();
  private readonly source = new Quaternion();
  private readonly point = new Vector3();
  private readonly ankle = new Vector3();
  readonly alignmentRoot = new Vector3();
  private readonly travel = new Map<'walk' | 'run', { start: Vector3; end: Vector3 }>();
  constructor(readonly human: HumanSkin, private readonly captures: Record<'walk' | 'run', Capture>, private readonly cycles: Record<'walk'|'run',CaptureCycle> = CAPTURE_CYCLES) {
    this.display = human.root; this.display.name = 'CMU35-01-reference';
    this.display.userData.captureKind = 'walk';
    for (const kind of ['walk', 'run'] as const) {
      const capture = captures[kind], cycle = this.cycles[kind];
      capture.mixer.setTime(cycle.start); capture.root.updateMatrixWorld(true);
      const start = capture.root.getWorldPosition(new Vector3());
      const available = Math.min(cycle.duration, capture.duration - cycle.start - 1/120);
      capture.mixer.setTime(cycle.start + available); capture.root.updateMatrixWorld(true);
      const end = capture.root.getWorldPosition(new Vector3()).sub(start).multiplyScalar(cycle.duration / available).add(start);
      this.travel.set(kind, { start, end });
    }
  }
  static async load(legLength: number): Promise<WalkReference> {
    const human = await HumanSkin.load('#b77450');
    const captures = await Promise.all((['walk', 'run'] as const).map(async kind => {
      const response = await fetch(new URL(`reference/${CAPTURE_CYCLES[kind].file}`, document.baseURI));
      if (!response.ok) throw new Error(`CMU ${kind}: HTTP ${response.status}`);
      return parseCapture(await response.text(), legLength);
    }));
    return new WalkReference(human, { walk: captures[0], run: captures[1] });
  }
  update(character: ProceduralCharacter): void {
    if (!this.display.visible) return;
    this.kind = character.gait.gait.run > 0.5 ? 'run' : 'walk';
    this.display.userData.captureKind = this.kind;
    const cycle = this.cycles[this.kind], capture = this.captures[this.kind];
    capture.mixer.setTime(cycle.start + (character.gait.phase % 1) * cycle.duration);
    capture.root.updateMatrixWorld(true);
    this.display.position.copy(character.gait.position).add(this.point.set(-1.05, 0, 0).applyQuaternion(character.gait.rotation));
    this.alignmentRoot.copy(this.display.position);
    const travel = this.travel.get(this.kind)!;
    this.point.lerpVectors(travel.start, travel.end, character.gait.phase % 1);
    capture.root.getWorldPosition(this.ankle).sub(this.point).multiplyScalar(capture.scale).setY(0).applyQuaternion(character.gait.rotation);
    this.display.position.add(this.ankle);
    this.display.quaternion.copy(character.gait.rotation); this.display.updateMatrixWorld(true);
    for (const [name, bone] of capture.bones) {
      bone.getWorldQuaternion(this.source).multiply(capture.rest.get(name)!);
      this.rotation.copy(character.gait.rotation).multiply(this.source).multiply(this.human.originalWorld.get(name)!);
      this.human.setWorldRotation(name, this.rotation);
    }
    // Fit vertical root travel to captured ankles after anatomical retargeting.
    // Native mesh segment lengths are preserved; only root height is translated.
    let correction = 0;
    for (const side of ['left', 'right'] as const) {
      const name = `${side}Foot` as const;
      capture.bones.get(name)!.getWorldPosition(this.point);
      this.human.bones.get(name)!.getWorldPosition(this.ankle);
      correction += this.point.y * capture.scale + 0.015 - this.ankle.y;
    }
    const hips = this.human.bones.get('hips')!;
    hips.getWorldPosition(this.point); this.point.y += correction * 0.5;
    hips.position.copy(hips.parent!.worldToLocal(this.point)); hips.updateWorldMatrix(false, true);
  }
  dispose(): void { this.human.dispose(); }
}

export function parseCapture(text: string, legLength: number): Capture {
  const { skeleton, clip } = new BVHLoader().parse(text);
  const root = skeleton.bones[0], mixer = new AnimationMixer(root); mixer.clipAction(clip).play(); mixer.setTime(0); root.updateMatrixWorld(true);
  const bones = new Map<HumanBoneName, Bone>(), rest = new Map<HumanBoneName, Quaternion>();
  for (const [name, source] of Object.entries(mapping)) {
    const bone = skeleton.bones.find(b => b.name === source)!;
    bones.set(name as HumanBoneName, bone); rest.set(name as HumanBoneName, bone.getWorldQuaternion(new Quaternion()).invert());
  }
  const scale = legLength / (bones.get('leftLowerLeg')!.position.length() + bones.get('leftFoot')!.position.length());
  return { duration:clip.duration, root, mixer, bones, rest, scale };
}
