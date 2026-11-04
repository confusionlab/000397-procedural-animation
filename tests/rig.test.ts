import { describe, expect, it } from 'vitest';
import { REQUIRED_HUMAN_BONES, HUMAN_BONE_SPECS } from '../src/engine/rig/HumanoidBones';
import { validateHumanoidBones, HumanoidSkeleton } from '../src/engine/rig/Skeleton';
import { createMannequinSkeleton, mannequinRestPositions } from '../src/engine/rig/Mannequin';
import { JointLimitTable, maxLimitViolation } from '../src/engine/skeleton/JointLimits';
import { makeCharacter, maxSlip, run, v } from './helpers';

describe('VRM 1.0 humanoid rig', () => {
  it('has the 15 required VRM bones and the full optional set', () => {
    expect(REQUIRED_HUMAN_BONES).toHaveLength(15);
    expect(HUMAN_BONE_SPECS).toHaveLength(55);
    expect(validateHumanoidBones(REQUIRED_HUMAN_BONES).ok).toBe(true);
  });

  it('rejects missing required bones and upperChest without chest', () => {
    expect(validateHumanoidBones(REQUIRED_HUMAN_BONES.filter((b) => b !== 'head')).ok).toBe(false);
    const r = validateHumanoidBones([...REQUIRED_HUMAN_BONES, 'upperChest']);
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toMatch(/upperChest.*chest/);
  });

  it('attaches bones to the nearest present ancestor when optional bones are absent', () => {
    const all = mannequinRestPositions();
    const minimal = Object.fromEntries(REQUIRED_HUMAN_BONES.map((b) => [b, all[b]!]));
    const s = HumanoidSkeleton.fromRestPositions(minimal);
    expect(s.count).toBe(15);
    expect(s.bones[s.req('leftUpperArm')].parent).toBe(s.req('spine'));
    expect(s.bones[s.req('head')].parent).toBe(s.req('spine'));
    // A minimal rig still walks with locked feet.
    const c = makeCharacter({ skeleton: s });
    c.setDesiredVelocity(v(0, 0, 1.3));
    run(c, 2);
    expect(maxSlip(c, 3)).toBeLessThan(0.002);
  });

  it('motion adapts to body proportions (not tied to one model)', () => {
    for (const opts of [{ height: 1.2 }, { height: 2.0 }, { height: 1.75, legScale: 1.15, armScale: 0.9 }]) {
      const c = makeCharacter({ skeleton: createMannequinSkeleton(opts) });
      c.setDesiredVelocity(v(0, 0, 1.3));
      run(c, 2);
      expect(maxSlip(c, 3)).toBeLessThan(0.002);
      expect(c.pose.isFinite()).toBe(true);
    }
    // Shorter legs step faster at the same speed (Froude scaling).
    const small = makeCharacter({ skeleton: createMannequinSkeleton({ height: 1.2 }) });
    const tall = makeCharacter({ skeleton: createMannequinSkeleton({ height: 2.0 }) });
    for (const c of [small, tall]) {
      c.setDesiredVelocity(v(0, 0, 1.2));
      run(c, 3);
    }
    expect(small.state.locomotion.gait.cadence).toBeGreaterThan(tall.state.locomotion.gait.cadence);
  });
});

describe('joint limits', () => {
  it('are respected through walking, running, gaze extremes and reaching', () => {
    const c = makeCharacter();
    const table = new JointLimitTable(c.skeleton);
    const ikBones = new Set<number>();
    for (const l of Object.values(c.composer.limbs)) {
      ikBones.add(l.upper);
      ikBones.add(l.lower);
    }
    let worst = 0;
    const check = () => {
      const r = maxLimitViolation(c.pose, table, (i) => ikBones.has(i) || i === 0);
      worst = Math.max(worst, r.angle);
      // Knees/elbows: hinge flexion range enforced by the solver.
      for (const l of Object.values(c.composer.limbs)) {
        const w = c.world.position;
        const a = w[l.lower].clone().sub(w[l.upper]).normalize();
        const b = w[l.end].clone().sub(w[l.lower]).normalize();
        const flex = Math.acos(Math.min(1, a.dot(b)));
        expect(flex).toBeLessThan(l.geometry.maxFlexion + 0.02);
      }
    };
    c.setDesiredVelocity(v(0, 0, 1.4));
    c.lookAt(v(-3, 3, -2)); // behind & above: beyond the neck range
    run(c, 3, check);
    c.setDesiredVelocity(v(0, 0, 4.5));
    c.reach('leftHand', v(1.5, 2.5, 3));
    run(c, 3, check);
    expect(worst).toBeLessThan(0.01);
  });
});
