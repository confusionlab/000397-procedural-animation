import { describe, expect, it } from 'vitest';
import { makeCharacter, maxSlip, run, v } from './helpers';

const SLIP_TOLERANCE = 0.002; // 2 mm

describe('locomotion', () => {
  it('planted feet hold their world contact while walking', () => {
    const c = makeCharacter();
    c.setDesiredVelocity(v(0, 0, 1.4));
    run(c, 2);
    expect(maxSlip(c, 6)).toBeLessThan(SLIP_TOLERANCE);
    expect(c.state.locomotion.stepsTaken).toBeGreaterThan(10);
  });

  it('planted feet hold while running, turning, stopping and changing speed', () => {
    const c = makeCharacter();
    let worst = 0;
    const seq: [number, number, number][] = [[0, 3.5, 4], [2.5, 3.5, 3], [1.5, 0, 3], [0, 0, 3], [0, 0.6, 3], [-1, -1, 4], [0, 5.5, 4], [0, 0, 4]];
    for (const [x, z, t] of seq) {
      c.setDesiredVelocity(v(x, 0, z));
      worst = Math.max(worst, maxSlip(c, t));
    }
    expect(worst).toBeLessThan(SLIP_TOLERANCE);
  });

  it('walking and running share one continuous parameter space with flight when running', () => {
    const c = makeCharacter();
    let flight = 0, doubleSupport = 0, prevCadence = 0, maxCadenceJump = 0;
    c.setDesiredVelocity(v(0, 0, 1.3));
    run(c, 4, (cc) => {
      const f = cc.state.locomotion.feet;
      if (f[0].mode === 'stance' && f[1].mode === 'stance') doubleSupport++;
    });
    c.setDesiredVelocity(v(0, 0, 4));
    run(c, 6, (cc) => {
      const L = cc.state.locomotion;
      if (L.runBlend > 0.99 && L.airborne) flight++;
      if (prevCadence) maxCadenceJump = Math.max(maxCadenceJump, Math.abs(L.gait.cadence - prevCadence));
      prevCadence = L.gait.cadence;
    });
    expect(doubleSupport).toBeGreaterThan(50);
    expect(flight).toBeGreaterThan(30);
    expect(c.state.locomotion.gait.duty).toBeLessThan(0.45);
    expect(maxCadenceJump).toBeLessThan(0.05); // cadence changes continuously
  });

  it('speed changes and starts/stops are continuous (no pose snapping)', () => {
    const c = makeCharacter();
    let worstHips = 0;
    const seq: [number, number][] = [[1.2, 2], [2.0, 2], [0.5, 2], [3.5, 3], [0, 3]];
    for (const [s, t] of seq) {
      c.setDesiredVelocity(v(0, 0, s));
      let prev = c.pose.hipsPosition.clone();
      run(c, t, (cc) => {
        worstHips = Math.max(worstHips, prev.distanceTo(cc.pose.hipsPosition));
        prev = cc.pose.hipsPosition.clone();
      });
    }
    // < 1.5 cm per 1/120 s tick: no visible pelvis pops.
    expect(worstHips).toBeLessThan(0.015);
  });

  it('accelerates with inertia and stops by stepping to a balanced stance', () => {
    const c = makeCharacter();
    c.setDesiredVelocity(v(0, 0, 1.5));
    run(c, 0.25);
    expect(c.state.root.speed).toBeLessThan(0.8); // no instant velocity change
    run(c, 3);
    expect(c.state.root.speed).toBeCloseTo(1.5, 1);
    c.setDesiredVelocity(v(0, 0, 0));
    run(c, 4);
    expect(c.state.root.speed).toBeLessThan(0.01);
    expect(c.state.locomotion.engaged).toBe(false);
    expect(c.state.locomotion.feet.every((f) => f.mode === 'stance')).toBe(true);
    expect(c.state.body.balanceMargin).toBeGreaterThan(0); // COM over the support polygon
  });

  it('a lateral push triggers a capture-point recovery step', () => {
    const c = makeCharacter();
    run(c, 1);
    const before = c.state.locomotion.stepsTaken;
    c.push(v(0.9, 0, 0));
    run(c, 3);
    expect(c.state.locomotion.stepsTaken).toBeGreaterThan(before);
    expect(c.state.body.balanceMargin).toBeGreaterThan(0);
  });

  it('style changes gait parameters, not playback speed', () => {
    const cadence = (style: Record<string, number>) => {
      const c = makeCharacter({ style });
      c.setDesiredVelocity(v(0, 0, 1.3));
      run(c, 4);
      return { cad: c.state.locomotion.gait.cadence, speed: c.state.root.speed, arm: c.params.armSwingGain, push: c.params.pushOffGain };
    };
    const energetic = cadence({ energy: 0.95 });
    const lethargic = cadence({ energy: 0.05, heaviness: 0.8 });
    expect(energetic.speed).toBeCloseTo(lethargic.speed, 1); // same commanded speed
    expect(energetic.cad).toBeGreaterThan(lethargic.cad);
    expect(energetic.arm).toBeGreaterThan(lethargic.arm);
    expect(energetic.push).toBeGreaterThan(lethargic.push);
  });
});
