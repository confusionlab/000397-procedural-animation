import { CapsuleGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry, TorusGeometry } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { RigAdapter } from '../../engine/rig/RigAdapter';
import type { HumanBoneName } from '../../engine/rig/semantics';

export class Mannequin {
  readonly pieces: Mesh[] = [];
  readonly ivory = new MeshStandardMaterial({ color: '#e5e2d7', roughness: 0.53, metalness: 0.12 });
  readonly graphite = new MeshStandardMaterial({ color: '#333c3d', roughness: 0.6, metalness: 0.3 });
  readonly accent = new MeshStandardMaterial({ color: '#c1ef79', roughness: 0.4, metalness: 0.2 });
  readonly glass = new MeshStandardMaterial({ color: '#182325', roughness: 0.25, metalness: 0.45 });

  constructor(readonly rig: RigAdapter) {
    const add = (bone: HumanBoneName, mesh: Mesh, x = 0, y = 0, z = 0): Mesh => {
      mesh.position.set(x, y, z);
      mesh.castShadow = true; mesh.receiveShadow = true;
      rig.bone(bone).add(mesh); this.pieces.push(mesh); return mesh;
    };
    const box = (width: number, height: number, depth: number, material = this.ivory, radius = 0.025): Mesh => new Mesh(new RoundedBoxGeometry(width, height, depth, 3, radius), material);
    const capsule = (radius: number, length: number, material = this.ivory): Mesh => new Mesh(new CapsuleGeometry(radius, Math.max(0.005, length - radius * 2), 6, 12), material);
    const sphere = (radius: number, material = this.graphite): Mesh => new Mesh(new SphereGeometry(radius, 16, 12), material);
    add('hips', box(0.26, 0.16, 0.19), 0, -0.007, 0);
    add('spine', box(0.21, 0.18, 0.145, this.graphite), 0, 0.025, 0);
    add('chest', box(0.35, 0.245, 0.19, this.ivory, 0.06), 0, 0.063, 0);
    add('chest', box(0.022, 0.065, 0.006, this.accent, 0.003), 0.105, 0.075, 0.097);
    add('neck', capsule(0.042, 0.1, this.graphite), 0, 0.02, 0);
    const head = add('head', sphere(0.115, this.ivory), 0, 0.056, 0);
    head.scale.set(0.91, 1.14, 0.91);
    add('head', box(0.145, 0.05, 0.04, this.glass, 0.015), 0, 0.065, 0.079);
    const eyes = new Group();
    for (const sign of [-1, 1]) {
      const eye = new Mesh(new SphereGeometry(0.009, 10, 8), this.accent);
      eye.scale.set(1.6, 0.5, 0.6); eye.position.set(sign * 0.037, 0.065, 0.104); eyes.add(eye);
    }
    rig.bone('head').add(eyes);
    for (const child of eyes.children) this.pieces.push(child as Mesh);
    for (const side of ['left', 'right'] as const) {
      const leg = rig.chains[`${side}Foot`], arm = rig.chains[`${side}Hand`];
      add(`${side}UpperLeg`, sphere(0.064));
      add(`${side}UpperLeg`, capsule(0.071, leg.upperLength * 0.86), 0, -leg.upperLength * 0.50, 0);
      add(`${side}LowerLeg`, sphere(0.052));
      add(`${side}LowerLeg`, capsule(0.053, leg.lowerLength * 0.85), 0, -leg.lowerLength * 0.48, 0);
      add(`${side}Foot`, sphere(0.036));
      add(`${side}Foot`, box(0.115, 0.085, 0.245, this.ivory, 0.025), 0, -0.039, 0.055);
      add(`${side}Foot`, box(0.12, 0.015, 0.25, this.graphite, 0.006), 0, -0.078, 0.055);
      add(`${side}UpperArm`, sphere(0.057));
      add(`${side}UpperArm`, capsule(0.049, arm.upperLength * 0.82), 0, -arm.upperLength * 0.50, 0);
      const band = add(`${side}UpperArm`, new Mesh(new TorusGeometry(0.049, 0.005, 6, 24), this.accent), 0, -arm.upperLength * 0.3, 0);
      band.rotation.x = Math.PI / 2;
      add(`${side}LowerArm`, sphere(0.037));
      add(`${side}LowerArm`, capsule(0.039, arm.lowerLength * 0.84), 0, -arm.lowerLength * 0.48, 0);
      add(`${side}Hand`, box(0.065, 0.11, 0.04, this.ivory, 0.018), 0, -0.045, 0);
    }
  }

  setVisible(visible: boolean): void { for (const mesh of this.pieces) mesh.visible = visible; }
  setGhost(ghost: boolean): void {
    for (const material of [this.ivory, this.graphite, this.glass]) {
      material.transparent = ghost; material.opacity = ghost ? 0.34 : 1; material.depthWrite = !ghost;
    }
  }
}
