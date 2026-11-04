import { describe, expect, it } from 'vitest';
import { Quat, Vec3, Random } from '../src/engine/math';
import { mannequinRestPositions } from '../src/engine/rig/Mannequin';
import { HUMAN_BONE_SPEC, type HumanBoneName } from '../src/engine/rig/HumanoidBones';
import { resolveParent } from '../src/engine/rig/Skeleton';
import { RetargetMap, type SourceBone, type SourceRig, MIXAMO_MAPPING, autoMap } from '../src/engine/retargeting/RigAdapter';
import { ProceduralCharacter } from '../src/engine/Character';

/**
 * Builds a synthetic "foreign" rig from canonical joint positions with
 * random bone axes, an intermediate unmapped node per limb, a 0.01-scaled
 * armature root and (optionally) arms rotated down into an A-pose.
 */
function foreignRig(scale: number, aPose: boolean, seed = 7) {
  const rnd = new Random(seed);
  const pos = mannequinRestPositions({ height: 1.75 * scale });
  if (aPose) {
    for (const side of ['left', 'right'] as const) {
      const s = side === 'left' ? 1 : -1;
      const pivot = pos[`${side}UpperArm` as HumanBoneName]!.clone();
      const q = new Quat().setAxisAngle(new Vec3(0, 0, 1), -s * 0.75);
      for (const name of Object.keys(pos) as HumanBoneName[]) {
        let p: HumanBoneName | null = name;
        let under = false;
        while (p) { if (p === `${side}UpperArm`) { under = true; break; } p = HUMAN_BONE_SPEC[p].parent; }
        if (under && name !== `${side}UpperArm`) pos[name]!.sub(pivot).applyQuat(q).add(pivot);
      }
    }
  }
  const present = new Set(Object.keys(pos) as HumanBoneName[]);
  const bones: SourceBone[] = [];
  const worldRot = new Map<string, Quat>();
  const worldPos = new Map<string, Vec3>();
  const armatureScale = 0.01;
  bones.push({ id: 'Armature', parent: null, position: new Vec3(), rotation: new Quat().setAxisAngle(new Vec3(1, 0, 0), 0.3), scale: armatureScale });
  worldRot.set('Armature', bones[0].rotation.clone());
  worldPos.set('Armature', new Vec3());
  const mapping: Partial<Record<HumanBoneName, string>> = {};
  const add = (id: string, parent: string, wp: Vec3) => {
    const wr = new Quat().setFromRotationVector(rnd.range(-2, 2), rnd.range(-2, 2), rnd.range(-2, 2));
    const pr = worldRot.get(parent)!;
    const pp = worldPos.get(parent)!;
    const pScale = parent === 'Armature' ? armatureScale : armatureScale;
    const local = new Vec3().subVectors(wp, pp).applyQuat(pr.clone().invert()).scale(1 / pScale);
    bones.push({ id, parent, position: local, rotation: pr.clone().invert().multiply(wr), scale: 1 });
    worldRot.set(id, wr);
    worldPos.set(id, wp.clone());
  };
  // DFS in spec order.
  const order = Object.keys(HUMAN_BONE_SPEC).filter((n) => present.has(n as HumanBoneName)) as HumanBoneName[];
  for (const n of order) {
    const parent = resolveParent(n, present);
    let parentId = parent ? `src_${parent}` : 'Armature';
    if (n.endsWith('LowerLeg') || n.endsWith('LowerArm')) {
      // Unmapped twist node half way.
      const mid = new Vec3().lerpVectors(pos[parent!]!, pos[n]!, 0.5);
      add(`twist_${n}`, parentId, mid);
      parentId = `twist_${n}`;
    }
    add(`src_${n}`, parentId, pos[n]!);
    mapping[n] = `src_${n}`;
  }
  return { rig: { bones } as SourceRig, mapping };
}

function sourceWorldPositions(rig: SourceRig, overrides: Map<string, { rotation: Quat; position?: Vec3 }>) {
  const wr = new Map<string, Quat>(), wp = new Map<string, Vec3>(), ws = new Map<string, number>();
  for (const b of rig.bones) {
    const o = overrides.get(b.id);
    const lr = o ? o.rotation : b.rotation;
    const lp = o?.position ?? b.position;
    if (!b.parent) {
      wr.set(b.id, lr.clone()); wp.set(b.id, lp.clone()); ws.set(b.id, b.scale);
    } else {
      const pr = wr.get(b.parent)!, pp = wp.get(b.parent)!, s = ws.get(b.parent)!;
      wr.set(b.id, pr.clone().multiply(lr));
      wp.set(b.id, lp.clone().scale(s).applyQuat(pr).add(pp));
      ws.set(b.id, s * b.scale);
    }
  }
  return wp;
}

describe('retargeting', () => {
  for (const [scale, aPose] of [[1, false], [0.8, true], [1.2, true]] as const) {
    it(`maps the canonical pose onto a foreign rig (scale ${scale}, A-pose ${aPose})`, () => {
      const { rig, mapping } = foreignRig(scale, aPose);
      const map = new RetargetMap(rig, mapping);
      // Proportions come from the source rig, not a fixed model.
      expect(map.skeleton.proportions.legLength).toBeCloseTo(0.86 * scale, 1);
      const c = new ProceduralCharacter({ skeleton: map.skeleton });
      c.setDesiredVelocity(new Vec3(0, 0, 1.3));
      c.lookAt(new Vec3(1, 1.6, 2));
      for (let i = 0; i < 300; i++) c.step();
      const out = new Map<string, { rotation: Quat; position?: Vec3 }>();
      map.apply(c.world, out);
      const wp = sourceWorldPositions(rig, out);
      let worst = 0;
      for (const b of map.skeleton.bones) {
        const id = mapping[b.name]!;
        // The source rig lives in the character-root frame.
        const p = wp.get(id)!;
        const expected = c.world.position[b.index].clone().sub(c.world.rootPosition).applyQuat(c.world.rootRotation.clone().invert());
        worst = Math.max(worst, p.distanceTo(expected));
      }
      expect(worst).toBeLessThan(1e-4);
    });
  }

  it('auto-maps Mixamo-style names', () => {
    const ids = ['mixamorig:Hips', 'mixamorig:Spine', 'mixamorig:LeftUpLeg', 'mixamorig:RightHandIndex1'];
    const m = autoMap(ids, MIXAMO_MAPPING);
    expect(m.hips).toBe('mixamorig:Hips');
    expect(m.leftUpperLeg).toBe('mixamorig:LeftUpLeg');
    expect(m.rightIndexProximal).toBe('mixamorig:RightHandIndex1');
  });
});
