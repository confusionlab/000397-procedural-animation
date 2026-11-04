import * as THREE from 'three';
import { EFFECTOR_IDS, footPoseFromContact, Quat, Vec3, type ProceduralCharacter } from '../../engine';

export interface DebugFlags {
  skeleton: boolean;
  axes: boolean;
  ikTargets: boolean;
  contacts: boolean;
  footprints: boolean;
  com: boolean;
  support: boolean;
  swingTargets: boolean;
}

const COLORS = {
  contact: new THREE.Color('#1fb46a'),
  heel: new THREE.Color('#2a9df4'),
  ball: new THREE.Color('#f0a020'),
  air: new THREE.Color('#e5484d'),
  goal: new THREE.Color('#00b7c7'),
  com: new THREE.Color('#ff6a00'),
  cp: new THREE.Color('#8e44ff'),
};

const _q = new Quat();
const _v = new Vec3();
const _a = new Vec3();

/** On-screen diagnostics so defects (sliding, COM instability) are visible. */
export class DebugDraw {
  readonly group = new THREE.Group();
  flags: DebugFlags = { skeleton: false, axes: false, ikTargets: true, contacts: true, footprints: true, com: true, support: true, swingTargets: true };
  private skeletonLines: THREE.LineSegments;
  private axes: THREE.LineSegments;
  private goalMarkers: THREE.Mesh[] = [];
  private contactRings: THREE.Mesh[] = [];
  private slipLines: THREE.Line[] = [];
  private swingMarkers: THREE.Mesh[] = [];
  private com: THREE.Mesh;
  private comShadow: THREE.Mesh;
  private comLine: THREE.Line;
  private cp: THREE.Mesh;
  private support: THREE.LineLoop;
  private footprints: THREE.Mesh[] = [];
  private fpIndex = 0;
  private lastTouchdowns = [0, 0];
  private footprintGeo: THREE.ShapeGeometry;

  constructor(readonly character: ProceduralCharacter) {
    this.group.name = 'debug';
    const n = character.skeleton.count;
    const skel = new THREE.BufferGeometry();
    skel.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 6), 3));
    this.skeletonLines = new THREE.LineSegments(skel, new THREE.LineBasicMaterial({ color: '#111', depthTest: false, transparent: true, opacity: 0.85 }));
    this.skeletonLines.renderOrder = 10;
    this.skeletonLines.frustumCulled = false;

    const ax = new THREE.BufferGeometry();
    ax.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 18), 3));
    const cols = new Float32Array(n * 18);
    for (let i = 0; i < n; i++) {
      cols.set([1, 0.2, 0.2, 1, 0.2, 0.2, 0.2, 0.9, 0.2, 0.2, 0.9, 0.2, 0.2, 0.4, 1, 0.2, 0.4, 1], i * 18);
    }
    ax.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    this.axes = new THREE.LineSegments(ax, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false }));
    this.axes.renderOrder = 11;
    this.axes.frustumCulled = false;

    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.035), new THREE.MeshBasicMaterial({ color: COLORS.goal, wireframe: true, depthTest: false, transparent: true }));
      m.renderOrder = 12;
      this.goalMarkers.push(m);
      this.group.add(m);
    }
    for (let i = 0; i < 2; i++) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.03, 0.045, 24), new THREE.MeshBasicMaterial({ color: COLORS.contact, side: THREE.DoubleSide, depthTest: false, transparent: true }));
      ring.rotation.x = -Math.PI / 2;
      ring.renderOrder = 12;
      this.contactRings.push(ring);
      this.group.add(ring);
      const lg = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
      const line = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: '#e5484d', depthTest: false }));
      line.renderOrder = 13;
      line.frustumCulled = false;
      this.slipLines.push(line);
      this.group.add(line);
      const sw = new THREE.Mesh(new THREE.RingGeometry(0.05, 0.058, 4), new THREE.MeshBasicMaterial({ color: COLORS.goal, side: THREE.DoubleSide, transparent: true, opacity: 0.8, depthTest: false }));
      sw.rotation.x = -Math.PI / 2;
      this.swingMarkers.push(sw);
      this.group.add(sw);
    }
    this.com = new THREE.Mesh(new THREE.SphereGeometry(0.03, 16, 10), new THREE.MeshBasicMaterial({ color: COLORS.com, depthTest: false }));
    this.com.renderOrder = 12;
    this.comShadow = new THREE.Mesh(new THREE.CircleGeometry(0.025, 20), new THREE.MeshBasicMaterial({ color: COLORS.com, transparent: true, opacity: 0.9 }));
    this.comShadow.rotation.x = -Math.PI / 2;
    const cl = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    this.comLine = new THREE.Line(cl, new THREE.LineDashedMaterial({ color: COLORS.com, dashSize: 0.03, gapSize: 0.02, depthTest: false }));
    this.comLine.frustumCulled = false;
    this.cp = new THREE.Mesh(new THREE.RingGeometry(0.018, 0.03, 4), new THREE.MeshBasicMaterial({ color: COLORS.cp, side: THREE.DoubleSide }));
    this.cp.rotation.x = -Math.PI / 2;
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(16 * 3), 3));
    this.support = new THREE.LineLoop(sg, new THREE.LineBasicMaterial({ color: '#1f7a4d' }));
    this.support.frustumCulled = false;

    const geo = character.skeleton.proportions.foot;
    const shape = new THREE.Shape();
    const hw = geo.halfWidth, hb = geo.heelBack, tf = geo.toeForward;
    shape.moveTo(-hw * 0.8, -hb);
    shape.quadraticCurveTo(0, -hb * 1.3, hw * 0.8, -hb);
    shape.lineTo(hw, tf * 0.6);
    shape.quadraticCurveTo(hw * 0.6, tf * 1.05, 0, tf);
    shape.quadraticCurveTo(-hw * 0.8, tf, -hw, tf * 0.6);
    shape.lineTo(-hw * 0.8, -hb);
    this.footprintGeo = new THREE.ShapeGeometry(shape);
    this.footprintGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 24; i++) {
      const fp = new THREE.Mesh(this.footprintGeo, new THREE.MeshBasicMaterial({ color: '#5b6470', transparent: true, opacity: 0, depthWrite: false }));
      fp.visible = false;
      this.footprints.push(fp);
      this.group.add(fp);
    }
    this.group.add(this.skeletonLines, this.axes, this.com, this.comShadow, this.comLine, this.cp, this.support);
  }

  update(): void {
    const c = this.character;
    const w = c.renderWorld;
    const f = this.flags;
    const bones = c.skeleton.bones;
    // Skeleton.
    this.skeletonLines.visible = f.skeleton;
    if (f.skeleton) {
      const pos = this.skeletonLines.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (const b of bones) {
        const p = w.position[b.index];
        const pp = b.parent >= 0 ? w.position[b.parent] : p;
        pos.setXYZ(b.index * 2, pp.x, pp.y, pp.z);
        pos.setXYZ(b.index * 2 + 1, p.x, p.y, p.z);
      }
      pos.needsUpdate = true;
    }
    this.axes.visible = f.axes;
    if (f.axes) {
      const pos = this.axes.geometry.getAttribute('position') as THREE.BufferAttribute;
      const s = 0.045;
      for (const b of bones) {
        const p = w.position[b.index];
        const r = w.rotation[b.index];
        const base = b.index * 6;
        for (let k = 0; k < 3; k++) {
          _a.set(k === 0 ? s : 0, k === 1 ? s : 0, k === 2 ? s : 0).applyQuat(r).add(p);
          pos.setXYZ(base + k * 2, p.x, p.y, p.z);
          pos.setXYZ(base + k * 2 + 1, _a.x, _a.y, _a.z);
        }
      }
      pos.needsUpdate = true;
    }
    // IK goals.
    EFFECTOR_IDS.forEach((e, i) => {
      const goal = c.composer.goals[e];
      const m = this.goalMarkers[i];
      m.visible = f.ikTargets && goal.weight > 0.01;
      if (!m.visible) return;
      m.position.set(goal.position.x, goal.position.y, goal.position.z);
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.color.copy(c.composer.goalKinds[e] === 'contact' ? COLORS.contact : COLORS.goal);
      mat.opacity = 0.35 + 0.65 * goal.weight;
    });
    // Contacts.
    const loc = c.state.locomotion;
    const geo = c.skeleton.proportions.foot;
    for (let i = 0; i < 2; i++) {
      const foot = loc.feet[i];
      const ring = this.contactRings[i];
      const line = this.slipLines[i];
      ring.visible = f.contacts;
      line.visible = f.contacts && foot.mode === 'stance';
      const mat = ring.material as THREE.MeshBasicMaterial;
      if (foot.mode === 'stance') {
        ring.position.set(foot.lockedContact.x, foot.lockedContact.y + 0.004, foot.lockedContact.z);
        mat.color.copy(foot.pivot === 'heel' ? COLORS.heel : foot.pivot === 'ball' ? COLORS.ball : COLORS.contact);
        ring.scale.setScalar(0.6 + 0.8 * foot.supportWeight);
        // Slip vector, exaggerated x10.
        const lg = line.geometry.getAttribute('position') as THREE.BufferAttribute;
        const ankle = c.composer.limbs[i === 0 ? 'leftLeg' : 'rightLeg'].end;
        _v.set(0, -geo.ankleHeight, foot.lockedPivot === 'heel' ? -geo.heelBack : foot.lockedPivot === 'ball' ? geo.ballForward : 0).applyQuat(c.world.rotation[ankle]).add(c.world.position[ankle]);
        lg.setXYZ(0, foot.lockedContact.x, foot.lockedContact.y + 0.006, foot.lockedContact.z);
        lg.setXYZ(1, foot.lockedContact.x + (_v.x - foot.lockedContact.x) * 10, foot.lockedContact.y + 0.006 + (_v.y - foot.lockedContact.y) * 10, foot.lockedContact.z + (_v.z - foot.lockedContact.z) * 10);
        lg.needsUpdate = true;
      } else {
        const ankle = c.composer.limbs[i === 0 ? 'leftLeg' : 'rightLeg'].end;
        const p = w.position[ankle];
        ring.position.set(p.x, 0.004, p.z);
        ring.scale.setScalar(0.8);
        mat.color.copy(COLORS.air);
      }
      const sw = this.swingMarkers[i];
      sw.visible = f.swingTargets && foot.mode === 'swing';
      if (sw.visible) {
        footPoseFromContact(foot.swing.target, foot.swing.targetYaw, 0, geo, _a, _q);
        sw.position.set(foot.swing.target.x, foot.swing.target.y + 0.005, foot.swing.target.z);
        sw.rotation.z = foot.swing.targetYaw + Math.PI / 4;
      }
      // Footprints at touchdown.
      if (foot.touchdowns !== this.lastTouchdowns[i]) {
        this.lastTouchdowns[i] = foot.touchdowns;
        const fp = this.footprints[this.fpIndex++ % this.footprints.length];
        fp.position.set(foot.anchor.x, foot.anchor.y + 0.002, foot.anchor.z);
        fp.rotation.set(0, foot.yaw, 0);
        fp.userData.age = 0;
        fp.userData.side = i;
      }
    }
    for (const fp of this.footprints) {
      if (fp.userData.age === undefined) continue;
      fp.userData.age += 1 / 60;
      fp.visible = f.footprints;
      const mat = fp.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.max(0, 0.45 - fp.userData.age * 0.04);
      mat.color.set(fp.userData.side === 0 ? '#5c7891' : '#94765c');
    }
    // COM & capture point.
    const body = c.state.body;
    for (const o of [this.com, this.comShadow, this.comLine, this.cp]) o.visible = f.com;
    if (f.com) {
      this.com.position.set(body.com.x, body.com.y, body.com.z);
      this.comShadow.position.set(body.com.x, 0.005, body.com.z);
      const lg = this.comLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      lg.setXYZ(0, body.com.x, body.com.y, body.com.z);
      lg.setXYZ(1, body.com.x, 0.005, body.com.z);
      lg.needsUpdate = true;
      this.comLine.computeLineDistances();
      this.cp.position.set(body.capturePoint.x, 0.006, body.capturePoint.z);
      const inside = body.balanceMargin >= 0;
      (this.comShadow.material as THREE.MeshBasicMaterial).color.set(inside ? COLORS.com : '#e5484d');
    }
    this.support.visible = f.support && body.supportPolygon.length > 0;
    if (this.support.visible) {
      const pos = this.support.geometry.getAttribute('position') as THREE.BufferAttribute;
      const poly = body.supportPolygon;
      for (let i = 0; i < 16; i++) {
        const p = poly[Math.min(i, poly.length - 1)];
        pos.setXYZ(i, p.x, 0.004, p.z);
      }
      pos.needsUpdate = true;
      this.support.geometry.setDrawRange(0, poly.length);
    }
  }

  clearFootprints(): void {
    for (const fp of this.footprints) {
      fp.visible = false;
      fp.userData.age = undefined;
    }
  }
}
