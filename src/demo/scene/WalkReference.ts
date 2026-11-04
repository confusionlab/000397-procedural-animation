import { AnimationMixer, Group, Mesh, MeshStandardMaterial, SphereGeometry, CylinderGeometry, Vector3 } from 'three';
import type { Bone, AnimationClip } from 'three';
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js';
import type { ProceduralCharacter } from '../../engine/Character';

/** Unretargeted CMU capture: display only, never drives the procedural rig. */
export class WalkReference {
  readonly display = new Group();
  private readonly mixer: AnimationMixer;
  private readonly scale: number;
  private readonly links: { bone: Bone; mesh: Mesh }[] = [];
  private readonly joints: { bone: Bone; mesh: Mesh }[] = [];
  private readonly point = new Vector3();
  private readonly end = new Vector3();
  private readonly up = new Vector3(0, 1, 0);
  private readonly origin = new Vector3();
  constructor(private readonly root: Bone, clip: AnimationClip, legLength: number) {
    this.display.name = 'CMU35-01-reference';
    this.mixer = new AnimationMixer(root); this.mixer.clipAction(clip).play();
    const bones: Bone[] = []; root.traverse(o => { if ((o as Bone).isBone) bones.push(o as Bone); });
    const names = Object.fromEntries(bones.map(b => [b.name, b]));
    this.scale = legLength / (names.LeftLeg.position.length() + names.LeftFoot.position.length());
    const material = new MeshStandardMaterial({ color: '#e4aa78', roughness: 0.7 });
    const sphere = new SphereGeometry(0.024, 8, 6), cylinder = new CylinderGeometry(0.018, 0.018, 1, 8);
    for (const bone of bones) {
      if (/Finger|Thumb|Index|ENDSITE/.test(bone.name)) continue;
      const mesh = new Mesh(sphere, material); this.display.add(mesh); this.joints.push({bone, mesh});
      if (bone.parent && (bone.parent as Bone).isBone) {
        const mesh = new Mesh(cylinder, material); this.display.add(mesh); this.links.push({bone, mesh});
      }
    }
  }
  static async load(legLength: number): Promise<WalkReference> {
    const response = await fetch(new URL('reference/cmu-35-01.bvh', document.baseURI));
    if (!response.ok) throw new Error(`CMU reference: HTTP ${response.status}`);
    const { skeleton, clip } = new BVHLoader().parse(await response.text());
    return new WalkReference(skeleton.bones[0], clip, legLength);
  }
  update(character: ProceduralCharacter): void {
    // Left heel strikes ~1.20s and ~2.32s. Re-time one measured stride.
    this.mixer.setTime(1.20 + (character.gait.phase % 1) * 1.12);
    this.root.updateMatrixWorld(true); this.root.getWorldPosition(this.origin);
    this.origin.y = 0;
    const position = (bone: Bone, output: Vector3): Vector3 => bone.getWorldPosition(output).sub(this.origin).multiplyScalar(this.scale);
    for (const {bone, mesh} of this.joints) mesh.position.copy(position(bone, this.point));
    for (const {bone, mesh} of this.links) {
      position(bone, this.point); position(bone.parent as Bone, this.end);
      mesh.position.copy(this.point).add(this.end).multiplyScalar(0.5);
      mesh.scale.y = this.end.distanceTo(this.point);
      mesh.quaternion.setFromUnitVectors(this.up, this.end.sub(this.point).normalize());
    }
    this.display.position.copy(character.gait.position).add(this.point.set(-1.05, 0, 0).applyQuaternion(character.gait.rotation));
    this.display.quaternion.copy(character.gait.rotation);
  }
  dispose(): void {
    const geometries = new Set(this.display.children.map(o => (o as Mesh).geometry));
    for (const geometry of geometries) geometry.dispose();
    ((this.display.children[0] as Mesh).material as MeshStandardMaterial).dispose();
  }
}
