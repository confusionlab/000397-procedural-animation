import * as THREE from 'three';
import type { HumanoidSkeleton, Pose, HumanBoneName } from '../../engine';

/**
 * Procedural mannequin renderer. It mirrors the canonical skeleton as a
 * Three.js node hierarchy (rest rotations = identity, exactly like the
 * engine's normalized rig) and attaches rigid, tapered segment meshes. The
 * same pose data could drive a skinned VRM through the RigAdapter.
 */
export class MannequinView {
  readonly root = new THREE.Group();
  readonly nodes: THREE.Object3D[] = [];
  private eyeMeshes: THREE.Object3D[] = [];
  readonly materials: THREE.MeshStandardMaterial[] = [];

  constructor(readonly skeleton: HumanoidSkeleton) {
    this.root.name = 'mannequin';
    const base = this.mat('#d8cfc4', 0.62);
    const left = this.mat('#c9d2db', 0.62);
    const right = this.mat('#dccdbd', 0.62);
    const joint = this.mat('#9e958b', 0.5);
    const dark = this.mat('#2f3338', 0.4);
    const white = this.mat('#f4f1ec', 0.3);

    for (const b of skeleton.bones) {
      const node = new THREE.Group();
      node.name = b.name;
      node.position.copy(b.restOffset as unknown as THREE.Vector3);
      if (b.parent < 0) this.root.add(node);
      else this.nodes[b.parent].add(node);
      this.nodes[b.index] = node;
    }
    const p = skeleton.proportions;
    const H = p.height;
    const sideMat = (name: string) => (name.startsWith('left') ? left : name.startsWith('right') ? right : base);
    const child = (name: HumanBoneName) => skeleton.bone(name);

    const limb = (from: HumanBoneName, to: HumanBoneName, r0: number, r1: number, mat?: THREE.Material) => {
      const a = child(from), bb = child(to);
      if (!a || !bb) return;
      const dir = bb.restPosition.clone().sub(a.restPosition);
      const len = dir.length();
      const g = taperedLimb(len, r0 * H, r1 * H);
      const m = new THREE.Mesh(g, mat ?? sideMat(from));
      m.castShadow = true;
      m.receiveShadow = true;
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dir.x, dir.y, dir.z).normalize());
      this.nodes[a.index].add(m);
    };
    const sphere = (name: HumanBoneName, r: number, mat: THREE.Material, offset?: THREE.Vector3, scale?: THREE.Vector3) => {
      const b = child(name);
      if (!b) return undefined;
      const m = new THREE.Mesh(new THREE.SphereGeometry(r * H, 24, 16), mat);
      m.castShadow = true;
      m.receiveShadow = true;
      if (offset) m.position.copy(offset);
      if (scale) m.scale.copy(scale);
      this.nodes[b.index].add(m);
      return m;
    };

    // Torso volumes.
    const hipsB = child('hips')!;
    const spineB = child('spine')!;
    const chestB = child('chest') ?? spineB;
    const upperB = child('upperChest') ?? chestB;
    const neckB = child('neck') ?? upperB;
    sphere('hips', 0.072, base, new THREE.Vector3(0, -0.012 * H, -0.004 * H), new THREE.Vector3(1.32, 0.9, 0.95));
    sphere('spine', 0.064, base, new THREE.Vector3(0, (chestB.restPosition.y - spineB.restPosition.y) * 0.45, 0.002 * H), new THREE.Vector3(1.12, 1.05, 0.82));
    sphere(upperB.name, 0.074, base, new THREE.Vector3(0, (neckB.restPosition.y - upperB.restPosition.y) * 0.18, 0.006 * H), new THREE.Vector3(1.28, 1.0, 0.86));
    if (child('chest') && child('upperChest')) sphere('chest', 0.07, base, new THREE.Vector3(0, 0.02 * H, 0.004 * H), new THREE.Vector3(1.2, 1.0, 0.85));
    void hipsB;
    limb(neckB.name, 'head', 0.026, 0.024, joint);
    // Head with face direction cues.
    const head = sphere('head', 0.062, base, new THREE.Vector3(0, 0.06 * H, 0.012 * H), new THREE.Vector3(0.88, 1.08, 1.0));
    void head;
    const nose = sphere('head', 0.012, base, new THREE.Vector3(0, 0.05 * H, 0.072 * H), new THREE.Vector3(0.8, 1.1, 1.0));
    void nose;
    for (const e of ['leftEye', 'rightEye'] as const) {
      const eb = child(e);
      if (!eb) continue;
      const ball = sphere(e, 0.0105, white);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.0052 * H, 12, 8), dark);
      pupil.position.set(0, 0, 0.0075 * H);
      this.nodes[eb.index].add(pupil);
      if (ball) this.eyeMeshes.push(ball, pupil);
    }

    // Arms.
    for (const s of ['left', 'right'] as const) {
      const n = (x: string) => `${s}${x}` as HumanBoneName;
      if (child(n('Shoulder'))) limb(n('Shoulder'), n('UpperArm'), 0.022, 0.024, sideMat(s));
      sphere(n('UpperArm'), 0.026, joint);
      limb(n('UpperArm'), n('LowerArm'), 0.025, 0.02);
      sphere(n('LowerArm'), 0.019, joint);
      limb(n('LowerArm'), n('Hand'), 0.019, 0.014);
      // Palm.
      const hand = child(n('Hand'))!;
      const sign = s === 'left' ? 1 : -1;
      const palm = new THREE.Mesh(new THREE.BoxGeometry(0.052 * H, 0.016 * H, 0.046 * H, 2, 1, 2), sideMat(s));
      palm.position.set(sign * 0.027 * H, -0.002 * H, 0.002 * H);
      palm.castShadow = true;
      this.nodes[hand.index].add(palm);
      for (const f of ['Index', 'Middle', 'Ring', 'Little', 'Thumb']) {
        const chain = (f === 'Thumb' ? ['Metacarpal', 'Proximal', 'Distal'] : ['Proximal', 'Intermediate', 'Distal']).map((x) => n(`${f}${x}`));
        for (let i = 0; i < chain.length; i++) {
          const b = child(chain[i]);
          if (!b) continue;
          const next = chain[i + 1] ? child(chain[i + 1]) : undefined;
          const len = next ? next.restPosition.distanceTo(b.restPosition) : 0.012 * H;
          const dir = next ? next.restPosition.clone().sub(b.restPosition).normalize() : (child(chain[i - 1]) ? b.restPosition.clone().sub(child(chain[i - 1])!.restPosition).normalize() : null);
          if (!dir) continue;
          const m = new THREE.Mesh(taperedLimb(len, 0.0062 * H, 0.0052 * H), sideMat(s));
          m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dir.x, dir.y, dir.z));
          m.castShadow = true;
          this.nodes[b.index].add(m);
        }
      }
    }
    // Legs.
    for (const s of ['left', 'right'] as const) {
      const n = (x: string) => `${s}${x}` as HumanBoneName;
      sphere(n('UpperLeg'), 0.036, joint);
      limb(n('UpperLeg'), n('LowerLeg'), 0.044, 0.03);
      sphere(n('LowerLeg'), 0.029, joint);
      limb(n('LowerLeg'), n('Foot'), 0.029, 0.02);
      const foot = child(n('Foot'))!;
      const geo = p.foot;
      const toes = child(n('Toes'));
      const ballZ = geo.ballForward;
      const sole = new THREE.Mesh(roundedBox(geo.halfWidth * 2, geo.ankleHeight * 0.9, ballZ + geo.heelBack, 0.012 * H), sideMat(s));
      sole.position.set(0, -geo.ankleHeight * 0.52, (ballZ - geo.heelBack) / 2);
      sole.castShadow = true;
      this.nodes[foot.index].add(sole);
      const toeLen = geo.toeForward - ballZ;
      const toeMesh = new THREE.Mesh(roundedBox(geo.halfWidth * 1.9, geo.ankleHeight * 0.5, toeLen, 0.008 * H), sideMat(s));
      toeMesh.castShadow = true;
      if (toes) {
        toeMesh.position.set(0, -geo.ankleHeight * 0.75 + (foot.restPosition.y - toes.restPosition.y) * 0 + (geo.ankleHeight - toes.restPosition.y) * 0, toeLen / 2);
        toeMesh.position.y = -toes.restPosition.y + geo.ankleHeight * 0.26;
        this.nodes[toes.index].add(toeMesh);
      } else {
        toeMesh.position.set(0, -geo.ankleHeight * 0.75, ballZ + toeLen / 2);
        this.nodes[foot.index].add(toeMesh);
      }
    }
  }

  private mat(color: string, roughness: number): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.02 });
    this.materials.push(m);
    return m;
  }

  setOpacity(o: number): void {
    for (const m of this.materials) {
      m.transparent = o < 1;
      m.opacity = o;
      m.depthWrite = o >= 1;
    }
  }

  /** Apply an engine pose (canonical rotations map 1:1 onto this hierarchy). */
  applyPose(pose: Pose, blink = 0): void {
    this.root.position.set(pose.rootPosition.x, pose.rootPosition.y, pose.rootPosition.z);
    this.root.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), pose.rootYaw);
    for (let i = 0; i < this.nodes.length; i++) {
      const q = pose.local[i];
      this.nodes[i].quaternion.set(q.x, q.y, q.z, q.w);
    }
    this.nodes[0].position.set(pose.hipsPosition.x, pose.hipsPosition.y, pose.hipsPosition.z);
    const lid = 1 - 0.9 * blink;
    for (const e of this.eyeMeshes) e.scale.y = lid;
  }
}

/** Lathe profile: rounded cap of radius r0 at y=0, tapering to r1 at y=len. */
function taperedLimb(len: number, r0: number, r1: number): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const seg = 6;
  for (let i = 0; i <= seg; i++) {
    const a = -Math.PI / 2 + (i / seg) * (Math.PI / 2);
    pts.push(new THREE.Vector2(Math.cos(a) * r0, Math.sin(a) * r0));
  }
  // Slight muscle belly in the upper third.
  const belly = Math.max(r0, r1) * 1.04;
  pts.push(new THREE.Vector2(belly, len * 0.3));
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * (Math.PI / 2);
    pts.push(new THREE.Vector2(Math.cos(a) * r1, len + Math.sin(a) * r1));
  }
  const g = new THREE.LatheGeometry(pts, 20);
  g.computeVertexNormals();
  return g;
}

function roundedBox(w: number, h: number, d: number, r: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const x = -d / 2, y = -h / 2;
  const rr = Math.min(r, h / 2, d / 2);
  shape.moveTo(x + rr, y);
  shape.lineTo(x + d - rr, y);
  shape.quadraticCurveTo(x + d, y, x + d, y + rr);
  shape.lineTo(x + d, y + h - rr);
  shape.quadraticCurveTo(x + d, y + h, x + d - rr, y + h);
  shape.lineTo(x + rr, y + h);
  shape.quadraticCurveTo(x, y + h, x, y + h - rr);
  shape.lineTo(x, y + rr);
  shape.quadraticCurveTo(x, y, x + rr, y);
  const g = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: true, bevelThickness: rr * 0.6, bevelSize: rr * 0.6, bevelSegments: 3, curveSegments: 6 });
  g.translate(0, 0, -w / 2);
  g.rotateY(-Math.PI / 2);
  g.computeVertexNormals();
  return g;
}
