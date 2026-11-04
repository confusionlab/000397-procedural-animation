import { describe, expect, it } from 'vitest';
import { Vec3 } from '../src/engine/math';
import { makeCharacter, run, v } from './helpers';

describe('behaviors', () => {
  it('sits on a seat via approach, turn and lowering, then stands back up', () => {
    const c = makeCharacter();
    const seat = { id: 'bench', position: new Vec3(-1.5, 0.46, 2), facingYaw: Math.PI / 2, height: 0.46, depth: 0.42 };
    c.sit(seat);
    let lowestHips = 9;
    let worstSlip = 0;
    run(c, 12, (cc) => {
      lowestHips = Math.min(lowestHips, cc.world.position[0].y);
      worstSlip = Math.max(worstSlip, cc.diagnostics.slip[0], cc.diagnostics.slip[1]);
    });
    expect(c.sitting.phase).toBe('seated');
    expect(c.state.mode).toBe('sitting');
    expect(Math.abs(c.world.position[0].y - (seat.position.y + 0.1))).toBeLessThan(0.08);
    expect(worstSlip).toBeLessThan(0.002);
    c.standUp();
    run(c, 4);
    expect(c.state.mode).toBe('locomotion');
    expect(c.world.position[0].y).toBeGreaterThan(0.9);
    // Can walk away afterwards.
    c.setDesiredVelocity(v(1, 0, 0));
    run(c, 2);
    expect(c.state.root.speed).toBeGreaterThan(0.8);
  });

  it('jumps with a ballistic flight and absorbs the landing', () => {
    const c = makeCharacter();
    run(c, 1);
    const standY = c.world.position[0].y;
    c.jump();
    let maxY = 0, airborneTicks = 0, minY = 9;
    run(c, 2.5, (cc) => {
      const y = cc.world.position[0].y;
      maxY = Math.max(maxY, y);
      minY = Math.min(minY, y);
      if (cc.state.locomotion.feet.every((f) => f.mode === 'air')) airborneTicks++;
    });
    expect(maxY - standY).toBeGreaterThan(0.2);
    expect(minY).toBeLessThan(standY - 0.05); // countermovement / landing dip
    expect(airborneTicks * c.fixedDt).toBeGreaterThan(0.3);
    expect(c.state.mode).toBe('locomotion');
    expect(c.state.locomotion.feet.every((f) => f.mode === 'stance')).toBe(true);
  });
});
