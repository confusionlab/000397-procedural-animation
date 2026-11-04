import { afterEach, describe, expect, it, vi } from 'vitest';
import { Group, Quaternion, Vector3 } from 'three';
import type { Mesh, MeshStandardMaterial, Object3D } from 'three';
import { createCanonicalRig } from '../src/engine/rig/canonical';
import { HUMAN_BONES, REQUIRED_BONES } from '../src/engine/rig/semantics';
import type { HumanBoneName } from '../src/engine/rig/semantics';
import { loadVRMCharacter } from '../src/engine/rig/vrm';
import type { VRMCharacter } from '../src/engine/rig/vrm';

interface TestNode { name: string; translation: number[]; rotation?: number[]; children: number[]; mesh?: number; }

function documentFor(names: readonly HumanBoneName[] = HUMAN_BONES) {
  const rig = createCanonicalRig({ scale: 1.7 });
  for (const side of ['left', 'right'] as const) {
    const sign = side === 'left' ? 1 : -1;
    rig.bone(`${side}LowerArm`).position.set(sign * 0.285 * 1.7, 0, 0);
    rig.bone(`${side}Hand`).position.set(sign * 0.25 * 1.7, 0, 0);
  }
  const nodes: TestNode[] = [];
  const indices = new Map<Object3D, number>();
  const included = new Set(names.map((name) => rig.bone(name)));
  const addNode = (bone: Object3D): void => {
    if (included.has(bone)) {
      const index = nodes.length;
      indices.set(bone, index);
      const parent = bone.parent;
      let ancestor = parent;
      while (ancestor && !indices.has(ancestor)) ancestor = ancestor.parent;
      const position = bone.getWorldPosition(new Vector3());
      if (ancestor) position.sub(ancestor.getWorldPosition(new Vector3()));
      nodes.push({ name: bone.name, translation: position.toArray(), children: [] });
      if (ancestor) nodes[indices.get(ancestor)!].children.push(index);
    }
    for (const child of bone.children) addNode(child);
  };
  rig.motionRoot.updateWorldMatrix(true, true);
  addNode(rig.motionRoot);
  return {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [indices.get(rig.bone('hips'))!] }],
    nodes,
    extensionsUsed: ['VRMC_vrm'],
    extensions: {
      VRMC_vrm: {
        specVersion: '1.0',
        meta: { name: 'Local test avatar', authors: ['Tests'], licenseUrl: 'https://vrm.dev/licenses/1.0/' },
        humanoid: { humanBones: Object.fromEntries(names.map((name) => [name, { node: indices.get(rig.bone(name))! }])) },
      },
    },
  };
}

function asFile(document: unknown, binary = true, buffer?: Uint8Array<ArrayBuffer>): File {
  const encoded = new TextEncoder().encode(JSON.stringify(document));
  if (!binary) return new File([encoded], 'local.vrm');
  const chunkLength = Math.ceil(encoded.length / 4) * 4;
  const bufferLength = buffer ? Math.ceil(buffer.length / 4) * 4 : 0;
  const data = new ArrayBuffer(20 + chunkLength + (buffer ? 8 + bufferLength : 0)), view = new DataView(data);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, data.byteLength, true);
  view.setUint32(12, chunkLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(data, 20).fill(0x20);
  new Uint8Array(data, 20, encoded.length).set(encoded);
  if (buffer) {
    view.setUint32(20 + chunkLength, bufferLength, true);
    view.setUint32(24 + chunkLength, 0x004e4942, true);
    new Uint8Array(data, 28 + chunkLength, buffer.length).set(buffer);
  }
  return new File([data], 'local.vrm', { type: 'model/gltf-binary' });
}

function texturedFile(): File {
  const document = documentFor();
  document.scenes[0].nodes.push(document.nodes.length);
  document.nodes.push({ name: 'bodyMesh', translation: [0, 0, 0], children: [], mesh: 0 });
  const buffer = new Uint8Array(64);
  new Float32Array(buffer.buffer, 0, 9).set([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  return asFile({
    ...document,
    buffers: [{ byteLength: 64 }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 24 },
      { buffer: 0, byteOffset: 60, byteLength: 4 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }],
    images: [{ bufferView: 2, mimeType: 'image/png' }],
  }, true, buffer);
}

function normalized(character: VRMCharacter, name: HumanBoneName): Object3D {
  const node = character.root.getObjectByName(`Normalized_${name}`);
  expect(node).toBeDefined();
  return node!;
}

function expectVector(actual: Vector3, expected: Vector3): void {
  expect(actual.distanceTo(expected)).toBeLessThan(1e-7);
}

function expectRotation(actual: Quaternion, expected: Quaternion): void {
  expect(1 - Math.abs(actual.dot(expected))).toBeLessThan(1e-7);
}

describe('local VRM 1.0 import', () => {
  const characters: VRMCharacter[] = [];
  const load = async (rig = createCanonicalRig(), names: readonly HumanBoneName[] = HUMAN_BONES) => {
    const character = await loadVRMCharacter(asFile(documentFor(names)), rig);
    characters.push(character);
    return character;
  };

  afterEach(() => {
    for (const character of characters.splice(0)) character.dispose();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('imports real GLB through the VRM plugin without any network requests', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const character = await load();
    expect(normalized(character, 'hips')).toBeDefined();
    expect(character.root.getObjectByName('hips')).toBeDefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('calibrates both normalized T-pose arms down and fits canonical stature', async () => {
    const source = createCanonicalRig();
    const character = await load(source);
    for (const side of ['left', 'right'] as const) {
      const upper = normalized(character, `${side}UpperArm`), lower = normalized(character, `${side}LowerArm`);
      const direction = lower.getWorldPosition(new Vector3()).sub(upper.getWorldPosition(new Vector3())).normalize();
      expectVector(direction, new Vector3(0, -1, 0));
      const rawDirection = character.root.getObjectByName(`${side}LowerArm`)!.getWorldPosition(new Vector3())
        .sub(character.root.getObjectByName(`${side}UpperArm`)!.getWorldPosition(new Vector3())).normalize();
      expectVector(rawDirection, new Vector3(0, -1, 0));
    }
    const head = normalized(character, 'head').getWorldPosition(new Vector3());
    const foot = normalized(character, 'leftFoot').getWorldPosition(new Vector3());
    expect(head.y - foot.y).toBeCloseTo(source.bone('head').getWorldPosition(new Vector3()).y
      - source.bone('leftFoot').getWorldPosition(new Vector3()).y);
  });

  it('uses captured source rest rather than treating the pose at import as rest', async () => {
    const source = createCanonicalRig();
    const armPose = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.7);
    source.bone('leftUpperArm').quaternion.copy(armPose);
    const character = await load(source);
    const downRest = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -Math.PI / 2);
    expectRotation(normalized(character, 'leftUpperArm').getWorldQuaternion(new Quaternion()), armPose.clone().multiply(downRest));
    expectRotation(source.bone('leftUpperArm').quaternion, armPose);
  });

  it('aligns world roots and hips, including parent transforms and scaled local hip travel', async () => {
    const source = createCanonicalRig();
    const sourceParent = new Group();
    sourceParent.position.set(2, 1, -3);
    sourceParent.rotation.y = 0.4;
    sourceParent.scale.setScalar(1.2);
    sourceParent.add(source.motionRoot);
    source.motionRoot.position.set(3, 0, 2);
    source.motionRoot.rotation.y = -0.6;
    const character = await load(source);
    const targetParent = new Group();
    targetParent.position.set(-5, 2, 4);
    targetParent.rotation.y = -0.2;
    targetParent.scale.setScalar(0.7);
    targetParent.add(character.root);
    source.bone('hips').position.add(new Vector3(0.13, -0.17, 0.23));
    source.bone('hips').rotation.set(0.12, -0.2, 0.05);
    character.update(source, 1 / 60);
    expectVector(character.root.getWorldPosition(new Vector3()), source.motionRoot.getWorldPosition(new Vector3()));
    expectRotation(character.root.getWorldQuaternion(new Quaternion()), source.motionRoot.getWorldQuaternion(new Quaternion()));
    for (const hips of [normalized(character, 'hips'), character.root.getObjectByName('hips')!]) {
      expectVector(hips.getWorldPosition(new Vector3()), source.bone('hips').getWorldPosition(new Vector3()));
    }
  });

  it('preserves source world deltas across missing optional torso and shoulder bones', async () => {
    const source = createCanonicalRig();
    const character = await load(source, REQUIRED_BONES);
    const baseline = new Map(HUMAN_BONES.filter((name) => source.bones[name]).map((name) => [name,
      source.bone(name).getWorldQuaternion(new Quaternion()).invert(),
    ]));
    const targetRest = new Map(REQUIRED_BONES.map((name) => [name, normalized(character, name).getWorldQuaternion(new Quaternion())]));
    source.bone('hips').rotation.y = 0.2;
    source.bone('chest').rotation.z = -0.3;
    source.bone('upperChest').rotation.x = 0.25;
    source.bone('leftShoulder').rotation.y = 0.4;
    source.bone('leftUpperArm').rotation.set(0.6, -0.2, 0.1);
    source.bone('leftLowerArm').rotation.x = 0.9;
    source.bone('leftHand').rotation.y = 0.3;
    character.update(source, 1 / 60);
    for (const name of REQUIRED_BONES) {
      const expected = source.bone(name).getWorldQuaternion(new Quaternion()).multiply(baseline.get(name)!).multiply(targetRest.get(name)!);
      expectRotation(normalized(character, name).getWorldQuaternion(new Quaternion()), expected);
    }
  });

  it('converts quaternion axes from nonidentity source rest frames without mutating source', async () => {
    const source = createCanonicalRig();
    const restRotation = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.8);
    source.rest.get('leftUpperArm')!.rotation.copy(restRotation);
    source.bone('leftUpperArm').quaternion.copy(restRotation);
    const character = await load(source);
    const targetRest = normalized(character, 'leftLowerArm').getWorldQuaternion(new Quaternion());
    source.bone('leftUpperArm').rotateX(0.7);
    source.bone('leftLowerArm').rotateZ(-0.2);
    const before = source.bone('leftLowerArm').quaternion.clone();
    character.update(source, 0);
    const expected = source.bone('leftLowerArm').getWorldQuaternion(new Quaternion())
      .multiply(restRotation.clone().invert()).multiply(targetRest);
    expectRotation(normalized(character, 'leftLowerArm').getWorldQuaternion(new Quaternion()), expected);
    expectRotation(source.bone('leftLowerArm').quaternion, before);
  });

  it('retargets an imported raw bone with a rotated rest basis through normalized bones', async () => {
    const document = documentFor();
    const arm = document.nodes.find((node) => node.name === 'leftUpperArm')!;
    const forearm = document.nodes.find((node) => node.name === 'leftLowerArm')!;
    const basis = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.63);
    arm.rotation = basis.toArray();
    forearm.translation = new Vector3().fromArray(forearm.translation).applyQuaternion(basis.clone().invert()).toArray();
    const source = createCanonicalRig();
    const character = await loadVRMCharacter(asFile(document), source);
    characters.push(character);
    const raw = character.root.getObjectByName('leftUpperArm')!;
    const rawRest = raw.getWorldQuaternion(new Quaternion());
    source.bone('leftUpperArm').rotateX(0.7);
    character.update(source, 0);
    expectRotation(raw.getWorldQuaternion(new Quaternion()), source.bone('leftUpperArm').quaternion.clone().multiply(rawRest));
  });

  it('includes unmapped source helper transforms when composing rest and current world frames', async () => {
    const source = createCanonicalRig();
    const helper = new Group();
    helper.rotation.y = 0.6;
    source.bone('leftShoulder').add(helper);
    helper.add(source.bone('leftUpperArm'));
    const character = await load(source);
    const rest = source.bone('leftLowerArm').getWorldQuaternion(new Quaternion()).invert();
    const targetRest = normalized(character, 'leftLowerArm').getWorldQuaternion(new Quaternion());
    source.bone('leftUpperArm').rotateX(0.45);
    source.bone('leftLowerArm').rotateZ(-0.3);
    character.update(source, 1 / 60);
    expectRotation(normalized(character, 'leftLowerArm').getWorldQuaternion(new Quaternion()),
      source.bone('leftLowerArm').getWorldQuaternion(new Quaternion()).multiply(rest).multiply(targetRest));
  });

  it('refits safely when given a replacement source rig', async () => {
    const character = await load();
    const replacement = createCanonicalRig({ scale: 1.5, leg: 1.1 });
    replacement.bone('hips').position.y -= 0.2;
    character.update(replacement, Number.NaN);
    expectVector(normalized(character, 'hips').getWorldPosition(new Vector3()), replacement.bone('hips').getWorldPosition(new Vector3()));
    const head = normalized(character, 'head').getWorldPosition(new Vector3());
    expect(Number.isFinite(head.y)).toBe(true);
  });

  it('disposes idempotently, detaches the root, and ignores later updates', async () => {
    const character = await load();
    const parent = new Group();
    parent.add(character.root);
    character.dispose();
    character.dispose();
    expect(character.root.parent).toBeNull();
    expect(character.root.children).toHaveLength(0);
    expect(() => character.update(createCanonicalRig(), 1 / 60)).not.toThrow();
  });

  it('revokes embedded texture URLs and disposes imported geometry, materials, textures, and bitmaps', async () => {
    class TestBitmap { width = 1; height = 1; close = vi.fn(); }
    const bitmap = new TestBitmap();
    vi.stubGlobal('self', { URL });
    vi.stubGlobal('ImageBitmap', TestBitmap);
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap));
    const create = vi.spyOn(URL, 'createObjectURL'), revoke = vi.spyOn(URL, 'revokeObjectURL');
    const fetch = vi.spyOn(globalThis, 'fetch');
    const character = await loadVRMCharacter(texturedFile(), createCanonicalRig());
    characters.push(character);
    expect(create).toHaveBeenCalled();
    for (const call of create.mock.results) expect(revoke).toHaveBeenCalledWith(call.value);
    for (const [url] of fetch.mock.calls) expect(String(url).startsWith('blob:')).toBe(true);
    const mesh = character.root.getObjectByName('bodyMesh') as Mesh;
    const material = mesh.material as MeshStandardMaterial;
    const disposeGeometry = vi.spyOn(mesh.geometry, 'dispose');
    const disposeMaterial = vi.spyOn(material, 'dispose');
    const disposeTexture = vi.spyOn(material.map!, 'dispose');
    character.dispose();
    character.dispose();
    expect(disposeGeometry).toHaveBeenCalledTimes(1);
    expect(disposeMaterial).toHaveBeenCalledTimes(1);
    expect(disposeTexture).toHaveBeenCalledTimes(1);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
  });

  it('revokes embedded URLs even when texture decoding fails', async () => {
    vi.stubGlobal('self', { URL });
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('Invalid image')));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const create = vi.spyOn(URL, 'createObjectURL'), revoke = vi.spyOn(URL, 'revokeObjectURL');
    await expect(loadVRMCharacter(texturedFile(), createCanonicalRig())).rejects.toThrow('resource could not be decoded');
    expect(create).toHaveBeenCalled();
    for (const call of create.mock.results) expect(revoke).toHaveBeenCalledWith(call.value);
  });

  it('rejects VRM0, arbitrary glTF, truncated binary, invalid JSON, and missing bones', async () => {
    const source = createCanonicalRig();
    await expect(loadVRMCharacter(asFile({ extensions: { VRM: {} } }), source)).rejects.toThrow('VRM 0.x');
    await expect(loadVRMCharacter(asFile({ asset: { version: '2.0' } }), source)).rejects.toThrow('VRM 1.0');
    await expect(loadVRMCharacter(new File([new Uint8Array([0x67, 0x6c, 0x54, 0x46])], 'bad.vrm'), source)).rejects.toThrow('header');
    await expect(loadVRMCharacter(new File(['not JSON'], 'bad.vrm'), source)).rejects.toThrow('Unable to import VRM');
    const document = documentFor();
    delete (document.extensions.VRMC_vrm.humanoid.humanBones as Partial<Record<HumanBoneName, unknown>>).hips;
    await expect(loadVRMCharacter(asFile(document), source)).rejects.toThrow();
  });

  it('rejects duplicate raw humanoid assignments and wrong raw hierarchy', async () => {
    const source = createCanonicalRig();
    const duplicate = documentFor();
    duplicate.extensions.VRMC_vrm.humanoid.humanBones.rightEye = duplicate.extensions.VRMC_vrm.humanoid.humanBones.leftEye;
    await expect(loadVRMCharacter(asFile(duplicate), source)).rejects.toThrow('Duplicate object');
    const wrongHierarchy = documentFor();
    const arm = wrongHierarchy.nodes.find((node) => node.name === 'leftUpperArm')!;
    const elbow = arm.children.shift()!;
    wrongHierarchy.nodes.find((node) => node.name === 'rightUpperArm')!.children.push(elbow);
    await expect(loadVRMCharacter(asFile(wrongHierarchy), source)).rejects.toThrow('nearest humanoid ancestor');
  });

  it.each(['https://example.com/avatar.bin', '//example.com/texture.png', './texture.png', 'file:///tmp/avatar.bin', 'blob:untrusted'])
  ('rejects external resources before fetching: %s', async (uri) => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const document = { ...documentFor(), buffers: [{ byteLength: 32, uri }] };
    await expect(loadVRMCharacter(asFile(document), createCanonicalRig())).rejects.toThrow('External assets');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('also accepts self-contained JSON VRM 1.0', async () => {
    const character = await loadVRMCharacter(asFile(documentFor(), false), createCanonicalRig());
    characters.push(character);
    expect(normalized(character, 'head')).toBeDefined();
  });
});
