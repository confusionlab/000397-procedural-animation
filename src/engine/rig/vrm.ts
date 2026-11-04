import {
  Group, LoadingManager, Matrix4, Quaternion, Vector3,
} from 'three';
import type { BufferGeometry, Material, Mesh, Object3D, ShaderMaterial, Skeleton, Texture } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { GLTF, GLTFParser } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMMetaLoaderPlugin } from '@pixiv/three-vrm';
import type { VRM } from '@pixiv/three-vrm';
import type { RigAdapter } from './RigAdapter';
import { HUMAN_BONES, REQUIRED_BONES, validateHumanoid } from './semantics';
import type { HumanBoneName } from './semantics';

export interface VRMCharacter {
  readonly root: Group;
  update(source: RigAdapter, dt: number): void;
  dispose(): void;
}

interface BoneRest { position: Vector3; rotation: Quaternion; }
type RestPose = Map<HumanBoneName, BoneRest>;
interface Binding { name: HumanBoneName; node: Object3D; rest: BoneRest; localRotation: Quaternion; }

function readDocument(data: ArrayBuffer): Record<string, unknown> {
  let json: string;
  const view = new DataView(data);
  if (data.byteLength >= 4 && view.getUint32(0, true) === 0x46546c67) {
    if (data.byteLength < 20 || view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== data.byteLength) {
      throw new Error('Invalid GLB header.');
    }
    const length = view.getUint32(12, true);
    if (view.getUint32(16, true) !== 0x4e4f534a || length % 4 !== 0 || length > data.byteLength - 20) {
      throw new Error('Invalid GLB JSON chunk.');
    }
    json = new TextDecoder().decode(new Uint8Array(data, 20, length));
  } else {
    json = new TextDecoder().decode(data);
  }
  const document = JSON.parse(json);
  if (!document || typeof document !== 'object' || Array.isArray(document)) throw new Error('Invalid glTF document.');
  if (document.extensions?.VRM) throw new Error('VRM 0.x is not supported. Please export VRM 1.0.');
  if (document.asset?.version !== '2.0' || document.extensions?.VRMC_vrm?.specVersion !== '1.0') {
    throw new Error('Please select a self-contained VRM 1.0 file.');
  }
  if (!Array.isArray(document.extensionsUsed) || !document.extensionsUsed.includes('VRMC_vrm')) {
    throw new Error('Missing VRMC_vrm extension declaration.');
  }
  const validateResources = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (key === 'uri' && (typeof child !== 'string' || !child.startsWith('data:'))) {
        throw new Error('External assets are not supported. Embed all buffers and textures in the VRM file.');
      }
      validateResources(child);
    }
  };
  validateResources(document);
  return document;
}

function sourceRest(source: RigAdapter): RestPose {
  const restByNode = new Map<Object3D, BoneRest>();
  for (const name of HUMAN_BONES) {
    const node = source.bones[name], rest = source.rest.get(name);
    if (node && rest) restByNode.set(node, rest);
  }
  const matrices = new Map<Object3D, Matrix4>([[source.motionRoot, new Matrix4()]]);
  const matrixFor = (node: Object3D): Matrix4 => {
    const cached = matrices.get(node);
    if (cached) return cached;
    if (!node.parent) throw new Error('Source bones must descend from motionRoot.');
    const rest = restByNode.get(node);
    const matrix = new Matrix4().compose(rest?.position ?? node.position, rest?.rotation ?? node.quaternion, node.scale);
    matrix.premultiply(matrixFor(node.parent));
    matrices.set(node, matrix);
    return matrix;
  };
  const pose: RestPose = new Map();
  const scale = new Vector3();
  for (const [name, node] of Object.entries(source.bones)) {
    if (!node || !source.rest.has(name as HumanBoneName)) continue;
    const rest = { position: new Vector3(), rotation: new Quaternion() };
    matrixFor(node).decompose(rest.position, rest.rotation, scale);
    pose.set(name as HumanBoneName, rest);
  }
  if (REQUIRED_BONES.some((name) => !pose.has(name))) throw new Error('Source rig is missing required rest transforms.');
  return pose;
}

function stature(pose: RestPose): number {
  const height = pose.get('head')!.position.y - Math.min(pose.get('leftFoot')!.position.y, pose.get('rightFoot')!.position.y);
  if (!Number.isFinite(height) || height <= 1e-6) throw new Error('Humanoid must have a positive, upright rest height.');
  return height;
}

function disposeImport(scenes: readonly Object3D[], parser: GLTFParser | undefined): void {
  const geometries = new Set<BufferGeometry>(), skeletons = new Set<Skeleton>(), materials = new Set<Material>();
  const textures = new Set<Texture>();
  const collectTexture = (value: unknown): void => {
    if (value && typeof value === 'object' && (value as Texture).isTexture) textures.add(value as Texture);
  };
  const collectObject = (object: Object3D): void => {
    const mesh = object as Mesh & { skeleton?: Skeleton };
    if (mesh.geometry) geometries.add(mesh.geometry);
    if (mesh.skeleton) skeletons.add(mesh.skeleton);
    for (const material of Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []) {
      materials.add(material);
    }
  };
  for (const scene of scenes) scene.traverse(collectObject);
  for (const object of parser?.associations.keys() ?? []) {
    collectTexture(object);
    if ((object as Object3D).isObject3D) collectObject(object as Object3D);
    if ((object as Material).isMaterial) materials.add(object as Material);
  }
  for (const material of materials) {
    for (const value of Object.values(material)) collectTexture(value);
    for (const uniform of Object.values((material as ShaderMaterial).uniforms ?? {})) collectTexture(uniform.value);
    material.dispose();
  }
  const images = new Set<unknown>();
  for (const texture of textures) {
    const image: unknown = texture.source.data;
    if (!images.has(image) && typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) image.close();
    images.add(image);
    texture.dispose();
  }
  for (const geometry of geometries) geometry.dispose();
  for (const skeleton of skeletons) skeleton.dispose();
}

function createCharacter(vrm: VRM, gltf: GLTF, initialSource: RigAdapter): VRMCharacter {
  const root = new Group(), fit = new Group();
  root.name = 'vrmCharacterMotionRoot';
  root.add(fit);
  fit.add(vrm.scene);
  vrm.humanoid.autoUpdateHumanBones = true;
  const bones: Partial<Record<HumanBoneName, Object3D>> = {}, rawBones: Partial<Record<HumanBoneName, Object3D>> = {};
  for (const name of HUMAN_BONES) {
    const node = vrm.humanoid.getNormalizedBoneNode(name);
    if (node) bones[name] = node;
    const rawNode = vrm.humanoid.getRawBoneNode(name);
    if (rawNode) rawBones[name] = rawNode;
  }
  const errors = [...validateHumanoid(rawBones), ...validateHumanoid(bones)];
  if (errors.length) throw new Error(`Invalid VRM humanoid: ${errors.join('; ')}`);
  root.updateWorldMatrix(true, true);
  const direction = new Vector3(), down = new Vector3(0, -1, 0);
  const rotation = new Quaternion(), parentRotation = new Quaternion();
  for (const side of ['left', 'right'] as const) {
    const upper = bones[`${side}UpperArm`]!, lower = bones[`${side}LowerArm`]!;
    direction.subVectors(lower.getWorldPosition(new Vector3()), upper.getWorldPosition(new Vector3()));
    if (direction.lengthSq() < 1e-12) throw new Error('VRM arm has zero length.');
    rotation.setFromUnitVectors(direction.normalize(), down).multiply(upper.getWorldQuaternion(new Quaternion()));
    upper.parent!.getWorldQuaternion(parentRotation).invert();
    upper.quaternion.copy(parentRotation.multiply(rotation));
    upper.updateWorldMatrix(false, true);
  }
  const targetRest: RestPose = new Map();
  const bindings: Binding[] = [];
  root.traverse((node) => {
    const name = HUMAN_BONES.find((candidate) => bones[candidate] === node);
    if (!name) return;
    const rest = { position: node.getWorldPosition(new Vector3()), rotation: node.getWorldQuaternion(new Quaternion()) };
    targetRest.set(name, rest);
    bindings.push({ name, node, rest, localRotation: node.quaternion.clone() });
  });
  const targetHeight = stature(targetRest);
  const sourcePoses = new WeakMap<RigAdapter, RestPose>();
  const rootMatrix = new Matrix4(), sourceRootInverse = new Quaternion(), rootRotation = new Quaternion();
  const sourceRotation = new Quaternion(), targetRotation = new Quaternion(), position = new Vector3();
  let disposed = false;
  const character: VRMCharacter = {
    root,
    update(source, dt) {
      if (disposed) return;
      let rest = sourcePoses.get(source);
      if (!rest) {
        rest = sourceRest(source);
        sourcePoses.set(source, rest);
      }
      const scale = stature(rest) / targetHeight;
      fit.scale.setScalar(scale);
      fit.position.copy(rest.get('hips')!.position).addScaledVector(targetRest.get('hips')!.position, -scale);
      source.updateWorld();
      rootMatrix.copy(source.motionRoot.matrixWorld);
      if (root.parent) {
        root.parent.updateWorldMatrix(true, false);
        rootMatrix.premultiply(new Matrix4().copy(root.parent.matrixWorld).invert());
      }
      rootMatrix.decompose(root.position, root.quaternion, root.scale);
      root.updateWorldMatrix(true, true);
      source.motionRoot.getWorldQuaternion(sourceRootInverse).invert();
      root.getWorldQuaternion(rootRotation);
      for (const binding of bindings) {
        const sourceBone = source.bones[binding.name], sourceBoneRest = rest.get(binding.name);
        if (!sourceBone || !sourceBoneRest) {
          binding.node.quaternion.copy(binding.localRotation);
          binding.node.updateWorldMatrix(false, false);
          continue;
        }
        sourceBone.getWorldQuaternion(sourceRotation).premultiply(sourceRootInverse);
        targetRotation.copy(sourceBoneRest.rotation).invert().premultiply(sourceRotation);
        targetRotation.multiply(binding.rest.rotation).premultiply(rootRotation);
        binding.node.parent!.getWorldQuaternion(parentRotation).invert();
        binding.node.quaternion.copy(parentRotation.multiply(targetRotation)).normalize();
        if (binding.name === 'hips') {
          sourceBone.getWorldPosition(position);
          binding.node.position.copy(binding.node.parent!.worldToLocal(position));
        }
        binding.node.updateWorldMatrix(false, false);
      }
      vrm.update(Number.isFinite(dt) ? Math.max(0, Math.min(dt, 0.1)) : 0);
      root.updateWorldMatrix(true, true);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      root.removeFromParent();
      disposeImport(gltf.scenes, gltf.parser);
      root.clear();
    },
  };
  character.update(initialSource, 0);
  return character;
}

export async function loadVRMCharacter(file: File, source: RigAdapter): Promise<VRMCharacter> {
  let gltf: GLTF | undefined, parser: GLTFParser | undefined;
  const objectURLs = new Set<string>();
  try {
    const data = await file.arrayBuffer();
    readDocument(data);
    const manager = new LoadingManager();
    let resourceFailed = false;
    manager.onError = () => { resourceFailed = true; };
    manager.setURLModifier((url) => {
      if (url.startsWith('blob:')) objectURLs.add(url);
      else if (!url.startsWith('data:')) throw new Error('Network and external asset loading is disabled.');
      return url;
    });
    const loader = new GLTFLoader(manager);
    loader.register((currentParser) => {
      parser = currentParser;
      return new VRMLoaderPlugin(currentParser, {
        metaPlugin: new VRMMetaLoaderPlugin(currentParser, { acceptV0Meta: false, needThumbnailImage: false }),
      });
    });
    gltf = await loader.parseAsync(data, '');
    if (resourceFailed) throw new Error('An embedded VRM resource could not be decoded.');
    const vrm: VRM | undefined = gltf.userData.vrm;
    if (!vrm || vrm.meta?.metaVersion !== '1') throw new Error('The file does not contain a valid VRM 1.0 humanoid.');
    return createCharacter(vrm, gltf, source);
  } catch (error) {
    disposeImport(gltf?.scenes ?? [], parser);
    throw new Error(`Unable to import VRM: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    for (const url of objectURLs) URL.revokeObjectURL(url);
  }
}
