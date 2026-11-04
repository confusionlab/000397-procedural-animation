import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils, type VRM } from '@pixiv/three-vrm';
import { Quat, RetargetMap, Vec3, autoMap, MIXAMO_MAPPING, type BoneMapping, type HumanBoneName, type SourceBone, type WorldPose } from '../../engine';

/**
 * Loads a VRM 1.0 (or 0.x, rotated to +Z) or a Mixamo-named GLB and binds it
 * to the engine through RetargetMap. The engine builds its canonical
 * skeleton from the model's own joint positions, so proportions are taken
 * from the asset; the model's bone axes and rest orientations are absorbed
 * by the calibration.
 */
export class LoadedCharacterView {
  readonly root = new THREE.Group();
  readonly map: RetargetMap;
  private readonly nodes = new Map<string, THREE.Object3D>();
  private readonly out = new Map<string, { rotation: Quat; position?: Vec3 }>();

  constructor(readonly scene: THREE.Object3D, map: RetargetMap, nodes: Map<string, THREE.Object3D>, readonly vrm: VRM | null) {
    this.map = map;
    this.nodes = nodes;
    this.root.add(scene);
    scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        o.frustumCulled = false;
      }
    });
  }

  apply(world: WorldPose, rootYaw: number, blink: number, dt: number): void {
    this.root.position.set(world.rootPosition.x, world.rootPosition.y, world.rootPosition.z);
    this.root.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rootYaw);
    this.map.apply(world, this.out);
    for (const [id, t] of this.out) {
      const n = this.nodes.get(id);
      if (!n) continue;
      n.quaternion.set(t.rotation.x, t.rotation.y, t.rotation.z, t.rotation.w);
      if (t.position) n.position.set(t.position.x, t.position.y, t.position.z);
    }
    if (this.vrm) {
      this.vrm.expressionManager?.setValue('blink', blink);
      this.vrm.update(dt);
    }
  }

  dispose(): void {
    this.root.removeFromParent();
    if (this.vrm) VRMUtils.deepDispose(this.vrm.scene);
  }
}

function collectSource(sceneRoot: THREE.Object3D, hips: THREE.Object3D): { bones: SourceBone[]; nodes: Map<string, THREE.Object3D> } {
  sceneRoot.updateMatrixWorld(true);
  const keep = new Set<THREE.Object3D>();
  let p: THREE.Object3D | null = hips;
  while (p && p !== sceneRoot) {
    keep.add(p);
    p = p.parent;
  }
  hips.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) keep.add(o);
  });
  const bones: SourceBone[] = [];
  const nodes = new Map<string, THREE.Object3D>();
  const visit = (o: THREE.Object3D, parentId: string | null) => {
    let id = parentId;
    if (keep.has(o)) {
      id = `${o.name || 'node'}#${o.id}`;
      nodes.set(id, o);
      bones.push({
        id,
        parent: parentId,
        position: new Vec3(o.position.x, o.position.y, o.position.z),
        rotation: new Quat(o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w),
        scale: o.scale.x,
      });
    }
    for (const c of o.children) visit(c, id);
  };
  for (const c of sceneRoot.children) visit(c, null);
  return { bones, nodes };
}

export async function loadCharacterFile(file: File | string): Promise<LoadedCharacterView> {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const url = typeof file === 'string' ? file : URL.createObjectURL(file);
  const gltf = await loader.loadAsync(url);
  const vrm = (gltf.userData.vrm as VRM | undefined) ?? null;
  if (vrm) {
    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    VRMUtils.combineSkeletons(gltf.scene);
    VRMUtils.rotateVRM0(vrm); // VRM 0.x faces -Z; VRM 1.0 already faces +Z
    vrm.humanoid.autoUpdateHumanBones = false;
    if (vrm.lookAt) vrm.lookAt.autoUpdate = false;
    const scene = vrm.scene;
    const hips = vrm.humanoid.getRawBoneNode('hips')!;
    // Wrap first so the scene node itself (incl. the VRM 0.x 180° turn) is part of the rig.
    const wrapper = new THREE.Group();
    wrapper.add(scene);
    const { bones, nodes } = collectSource(wrapper, hips);
    const idOf = new Map<THREE.Object3D, string>();
    for (const [id, n] of nodes) idOf.set(n, id);
    const mapping: BoneMapping = {};
    for (const name of Object.keys(vrm.humanoid.humanBones) as HumanBoneName[]) {
      const n = vrm.humanoid.getRawBoneNode(name as never);
      if (n && idOf.has(n)) mapping[name] = idOf.get(n);
    }
    const map = new RetargetMap({ bones }, mapping, { normalizeArms: true });
    return new LoadedCharacterView(wrapper, map, nodes, vrm);
  }
  // Generic glTF with Mixamo-like naming.
  const scene = gltf.scene;
  let hips: THREE.Object3D | undefined;
  scene.traverse((o) => {
    if (!hips && /hips$/i.test(o.name)) hips = o;
  });
  if (!hips) throw new Error('No humanoid hips bone found (expected VRM or Mixamo-style names).');
  const wrapper = new THREE.Group();
  wrapper.add(scene);
  const { bones, nodes } = collectSource(wrapper, hips);
  const mapping = autoMap([...nodes.keys()].map((k) => k.split('#')[0]), MIXAMO_MAPPING);
  const byName = new Map([...nodes.keys()].map((k) => [k.split('#')[0], k]));
  for (const k of Object.keys(mapping) as HumanBoneName[]) mapping[k] = byName.get(mapping[k]!)!;
  const map = new RetargetMap({ bones }, mapping, { normalizeArms: true });
  return new LoadedCharacterView(wrapper, map, nodes, null);
}
