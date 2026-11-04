import { Color, Float32BufferAttribute, Group, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import type { Bone, SkinnedMesh } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createCanonicalRig } from '../../engine/rig/canonical';
import { CalibratedRig } from '../../engine/rig/RigAdapter';
import type { RigAdapter } from '../../engine/rig/RigAdapter';
import type { HumanBoneName } from '../../engine/rig/semantics';

export const HUMAN_MAPPING: Partial<Record<HumanBoneName, string>> = {
  hips: 'pelvis', spine: 'spine_01', chest: 'spine_02', upperChest: 'spine_03', neck: 'neck_01', head: 'Head',
  leftShoulder: 'clavicle_l', leftUpperArm: 'upperarm_l', leftLowerArm: 'lowerarm_l', leftHand: 'hand_l',
  rightShoulder: 'clavicle_r', rightUpperArm: 'upperarm_r', rightLowerArm: 'lowerarm_r', rightHand: 'hand_r',
  leftUpperLeg: 'thigh_l', leftLowerLeg: 'calf_l', leftFoot: 'foot_l', leftToes: 'ball_l',
  rightUpperLeg: 'thigh_r', rightLowerLeg: 'calf_r', rightFoot: 'foot_r', rightToes: 'ball_r',
};

/** Identical skinned geometry for both actors; contains no animation clips. */
export class HumanSkin {
  readonly root = new Group();
  readonly bones = new Map<HumanBoneName, Bone>();
  readonly originalWorld = new Map<HumanBoneName, Quaternion>();
  private readonly neutralWorld = new Map<HumanBoneName, Quaternion>();
  private readonly rotation = new Quaternion();
  private readonly parent = new Quaternion();
  private readonly position = new Vector3();
  private neutral = false;

  constructor(readonly model: Group, color = '#506e83') {
    this.root.add(model); model.updateMatrixWorld(true);
    for (const [name, mapped] of Object.entries(HUMAN_MAPPING)) {
      const bone = model.getObjectByName(mapped)! as Bone;
      if (!bone?.isBone) throw new Error(`Human model is missing ${mapped}`);
      this.bones.set(name as HumanBoneName, bone);
      this.originalWorld.set(name as HumanBoneName, bone.getWorldQuaternion(new Quaternion()));
    }
    // CMU does not capture fingers. Use the same relaxed hand pose for both bodies.
    for (const side of ['l', 'r']) for (const finger of ['index', 'middle', 'ring', 'pinky']) {
      for (let segment = 1; segment <= 3; segment++) {
        const bone = model.getObjectByName(`${finger}_0${segment}_${side}`);
        bone?.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), segment === 1 ? 0.35 : 0.6));
      }
    }
    const skin = new Color('#bc8c70'), shorts = new Color(color), eyes = new Color('#ebdfcc'), dark = new Color('#302820');
    model.traverse(object => {
      const mesh = object as SkinnedMesh;
      if (!mesh.isSkinnedMesh) return;
      mesh.geometry = mesh.geometry.clone();
      const colors = new Float32Array(mesh.geometry.attributes.position.count * 3);
      const vertices = mesh.geometry.attributes.position;
      for (let i = 0; i < vertices.count; i++) {
        this.position.fromBufferAttribute(vertices, i).applyMatrix4(mesh.matrixWorld);
        let color = mesh.name.includes('Eyebrow') ? dark : mesh.name === 'Eyes' ? eyes : skin;
        // Athletic shorts in bind coordinates; skin, eyes and eyebrows remain human.
        if (mesh.name === 'SuperHero_Male' && this.position.y > 0.69 && this.position.y < 1.01) color = shorts;
        color.toArray(colors, i * 3);
      }
      mesh.geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
      mesh.material = new MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.85, metalness: 0 });
      mesh.castShadow = mesh.receiveShadow = true;
    });
  }
  static async load(color = '#506e83'): Promise<HumanSkin> {
    const gltf = await new GLTFLoader().loadAsync(new URL('models/human.glb', document.baseURI).href);
    return new HumanSkin(gltf.scene, color);
  }

  createDriver(): CalibratedRig {
    // Lower the mesh's T-pose arms once; store the corresponding world rest frames.
    for (const side of ['left', 'right'] as const) {
      const upper = this.bones.get(`${side}UpperArm`)!, lower = this.bones.get(`${side}LowerArm`)!;
      const direction = lower.getWorldPosition(new Vector3()).sub(upper.getWorldPosition(new Vector3())).normalize();
      this.rotation.setFromUnitVectors(direction, new Vector3(0, -1, 0)).multiply(upper.getWorldQuaternion(new Quaternion()));
      upper.parent!.getWorldQuaternion(this.parent).invert(); upper.quaternion.copy(this.parent.multiply(this.rotation));
      this.root.updateMatrixWorld(true);
    }
    for (const [name, bone] of this.bones) this.neutralWorld.set(name, bone.getWorldQuaternion(new Quaternion()));
    this.neutral = true;
    const canonical = createCanonicalRig();
    // Match the actual human's proportions rather than stretching an unrelated mesh over the robot.
    const positions = new Map<HumanBoneName, Vector3>();
    for (const [name, bone] of this.bones) positions.set(name, bone.getWorldPosition(new Vector3()));
    for (const [name, point] of positions) {
      const source = canonical.bone(name);
      const parentName = source.parent?.name as HumanBoneName;
      source.position.copy(point).sub(positions.get(parentName) ?? new Vector3());
    }
    canonical.updateWorld();
    return new CalibratedRig(canonical.motionRoot, canonical.bones, {heel: -0.0541, toe: 0.2156, sole: 0.0961});
  }
  update(source: RigAdapter): void {
    this.root.position.copy(source.motionRoot.position); this.root.quaternion.copy(source.motionRoot.quaternion);
    this.root.updateMatrixWorld(true);
    for (const [name, bone] of this.bones) {
      source.bone(name).getWorldQuaternion(this.rotation);
      this.rotation.multiply((this.neutral ? this.neutralWorld : this.originalWorld).get(name)!);
      bone.parent!.getWorldQuaternion(this.parent).invert();
      bone.quaternion.copy(this.parent.multiply(this.rotation));
      source.bone(name).getWorldPosition(this.position);
      bone.position.copy(bone.parent!.worldToLocal(this.position));
      bone.updateWorldMatrix(false, true);
    }
  }
  /** Assign a world rotation during capture retargeting, preserving native bone lengths. */
  setWorldRotation(name: HumanBoneName, rotation: Quaternion): void {
    const bone = this.bones.get(name)!;
    bone.parent!.getWorldQuaternion(this.parent).invert(); bone.quaternion.copy(this.parent.multiply(rotation));
    bone.updateWorldMatrix(false, true);
  }
  setVisible(visible: boolean): void { this.root.visible = visible; }
  dispose(): void {
    this.model.traverse(object => {
      const mesh = object as SkinnedMesh;
      if (mesh.isSkinnedMesh) { mesh.geometry.dispose(); (mesh.material as MeshStandardMaterial).dispose(); mesh.skeleton.dispose(); }
    });
  }
}
