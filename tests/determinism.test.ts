import { describe, expect, it } from 'vitest';
import { makeCharacter, v } from './helpers';
import type { ProceduralCharacter } from '../src/engine/Character';

function script(c: ProceduralCharacter, t: number) {
  if (t > 0.5) c.setDesiredVelocity(v(0, 0, 1.4));
  if (t > 3) c.setDesiredVelocity(v(1.5, 0, 2.5));
  if (t > 5) c.lookAt(v(3, 1.5, 6));
  if (t > 6.5) c.setDesiredVelocity(v(0, 0, 0));
}

function simulate(fps: number, seconds: number) {
  const c = makeCharacter();
  const dt = 1 / fps;
  let t = 0;
  while (c.state.time < seconds - 1e-9) {
    script(c, c.state.time);
    c.update(dt);
    t += dt;
  }
  return c;
}

describe('determinism & frame-rate independence', () => {
  it('a fixed input sequence produces identical results', () => {
    const a = simulate(60, 8), b = simulate(60, 8);
    expect(a.state.tick).toBe(b.state.tick);
    for (let i = 0; i < a.pose.local.length; i++) {
      const p = a.pose.local[i], q = b.pose.local[i];
      expect([p.x, p.y, p.z, p.w]).toEqual([q.x, q.y, q.z, q.w]);
    }
    expect(a.state.root.position.distanceTo(b.state.root.position)).toBe(0);
  });

  it('rendering at 30, 60 or 144 fps simulates the same motion', () => {
    // Commands are issued at render frames, so poses agree up to the command
    // latency of one render frame; the fixed-step simulation itself is identical.
    const r30 = simulate(30, 8), r144 = simulate(144, 8), r60 = simulate(60, 8);
    for (const r of [r30, r144]) {
      expect(r.state.root.position.distanceTo(r60.state.root.position)).toBeLessThan(0.08);
      expect(r.state.locomotion.stepsTaken).toBeLessThanOrEqual(r60.state.locomotion.stepsTaken + 1);
      expect(r.state.locomotion.stepsTaken).toBeGreaterThanOrEqual(r60.state.locomotion.stepsTaken - 1);
    }
  });

  it('render interpolation stays between the two latest simulation states', () => {
    const c = makeCharacter();
    c.setDesiredVelocity(v(0, 0, 1.4));
    for (let i = 0; i < 100; i++) c.update(1 / 47);
    const a = c.prevPose.rootPosition.z, b = c.pose.rootPosition.z, r = c.renderPose.rootPosition.z;
    expect(r).toBeGreaterThanOrEqual(Math.min(a, b) - 1e-9);
    expect(r).toBeLessThanOrEqual(Math.max(a, b) + 1e-9);
  });
});
