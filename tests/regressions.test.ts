import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { ProceduralCharacter } from '../src/engine/Character';
import { createCanonicalRig } from '../src/engine/rig/canonical';

describe('parameter range regressions', () => {
  it('does not compress an active swing after abrupt cadence and speed commands', () => {
    const character = new ProceduralCharacter();
    const minimumSwingTime = 0.16 * Math.sqrt(character.rig.legLength / 0.86);
    const previous = { left: { contact: true, swing: 0 }, right: { contact: true, swing: 0 } };
    let observedSwingTicks = 0;
    for (let tick = 0; tick < 1200; tick++) {
      if (tick % 120 === 0) {
        character.parameters.cadence = tick % 240 === 0 ? 0.4 : 2;
        character.setDesiredVelocity(tick % 240 === 0 ? 1.2 : 4.5);
      }
      character.step();
      for (const side of ['left', 'right'] as const) {
        const foot = character.gait.feet[side];
        if (!foot.contact && !previous[side].contact) {
          expect(foot.swing - previous[side].swing).toBeLessThanOrEqual(1 / (120 * minimumSwingTime) + 1e-8);
          observedSwingTicks++;
        }
        previous[side].contact = foot.contact;
        previous[side].swing = foot.swing;
      }
    }
    expect(observedSwingTicks).toBeGreaterThan(100);
  });

  it.each([9.81, 20])('keeps contacts feasible through sprint-turn-stop-reversal at gravity %s', gravity => {
    const character = new ProceduralCharacter();
    Object.assign(character.parameters, { gravity, cadence: 0.4, stride: 1.8, responsiveness: 10 });
    let maxError = 0;
    for (const [speed, heading] of [[4.5, 0], [4.5, Math.PI / 2], [0, Math.PI / 2], [4.5, -Math.PI / 2]]) {
      character.setDesiredVelocity(speed); character.setMovementDirection(heading);
      for (let tick = 0; tick < 600; tick++) { character.step(); maxError = Math.max(maxError, character.contactError); }
    }
    expect(maxError).toBeLessThan(0.001);
  });

  it('keeps reduced-IK swing feet above ground and avoids mid-swing pose pops', () => {
    const character = new ProceduralCharacter();
    Object.assign(character.parameters, { cadence: 0.4, stride: 0.4, responsiveness: 10 });
    character.setStyle({ energy: 1, exaggeration: 1, relaxation: 1, confidence: 0 });
    character.setIKWeight('leftFoot', 0); character.setIKWeight('rightFoot', 0);
    const previous = { left: new Vector3(), right: new Vector3() };
    for (const side of ['left', 'right'] as const) character.rig.bone(`${side}Foot`).getWorldPosition(previous[side]);
    let minHeight = Infinity, maxJump = 0;
    let worst = '';
    for (const [speed, heading] of [[4.5, 0], [4.5, Math.PI / 2], [0, Math.PI / 2], [4.5, -Math.PI / 2]]) {
      character.setDesiredVelocity(speed); character.setMovementDirection(heading);
      for (let tick = 0; tick < 600; tick++) {
        character.step();
        for (const side of ['left', 'right'] as const) {
          const position = character.rig.bone(`${side}Foot`).getWorldPosition(new Vector3());
          // A rolled stance ankle can be slightly below its neutral height;
          // the fixed ground pivot, rather than the ankle center, constrains its sole.
          if (!character.gait.feet[side].contact) minHeight = Math.min(minHeight, position.y);
          if (position.distanceTo(previous[side]) > maxJump) {
            maxJump = position.distanceTo(previous[side]);
            worst = JSON.stringify({ speed, heading, tick, side, previous: previous[side].toArray(), current: position.toArray(), frequency: character.gait.gait.frequency, influence: character.limbs[`${side}Foot`].influence, phase: character.gait.feet[side].phase, swing: character.gait.feet[side].swing, events: character.gait.events });
          }
          previous[side].copy(position);
        }
      }
    }
    expect(minHeight).toBeGreaterThanOrEqual(character.rig.ankleHeight - 1e-5);
    expect(maxJump, worst).toBeLessThan(0.12);
  });

  it.each([0, 0.5, 1])('prepares touchdown continuously with free-leg IK weight %s', weight => {
    const character = new ProceduralCharacter();
    character.setIKWeight('leftFoot', weight);
    let previous = character.rig.bone('leftFoot').getWorldPosition(new Vector3());
    let maxLandingDisplacement = 0;
    for (let tick = 0; tick < 1200; tick++) {
      character.step();
      const foot = character.rig.bone('leftFoot').getWorldPosition(new Vector3());
      if (character.gait.events.some(event => event.side === 'left' && event.type === 'land')) maxLandingDisplacement = Math.max(maxLandingDisplacement, foot.distanceTo(previous));
      previous.copy(foot);
    }
    expect(maxLandingDisplacement).toBeLessThan(0.03);
  });

  it('keeps pelvis position continuous when accelerating directly into a sprint', () => {
    const character = new ProceduralCharacter();
    character.setDesiredVelocity(4.5);
    const previous = character.rig.bone('hips').getWorldPosition(new Vector3());
    let maxJump = 0;
    let worst = '';
    for (let tick = 0; tick < 1200; tick++) {
      character.step();
      const pelvis = character.rig.bone('hips').getWorldPosition(new Vector3());
      if (Math.abs(pelvis.y - previous.y) > maxJump) {
        maxJump = Math.abs(pelvis.y - previous.y);
        worst = JSON.stringify({ tick, previous: previous.y, current: pelvis.y, events: character.gait.events, composed: character.composer.pelvis.y, feet: Object.values(character.gait.feet).map(foot => ({ contact: foot.contact, swing: foot.swing, phase: foot.phase, landing: foot.landing.toArray() })) });
      }
      previous.copy(pelvis);
      expect(character.contactError).toBeLessThan(0.001);
    }
    expect(maxJump, worst).toBeLessThan(0.035);
  });

  it('supports accumulated low-speed movement without a frozen-contact dead zone', () => {
    const character = new ProceduralCharacter();
    character.setDesiredVelocity(0.03);
    let maxError = 0, events = 0;
    for (let tick = 0; tick < 7200; tick++) {
      character.step(); maxError = Math.max(maxError, character.contactError); events += character.gait.events.length;
    }
    expect(events).toBeGreaterThan(5);
    expect(character.gait.position.z).toBeGreaterThan(1.7);
    expect(maxError).toBeLessThan(0.001);
  });

  it('does not let arbitrary soft-goal priorities average away a hard contact', () => {
    const character = new ProceduralCharacter();
    character.setDesiredVelocity(0);
    character.atoms.push({
      id: 'rogueGoal', label: 'Rogue', responsibility: 'Regression', regions: ['legs'], output: 'IK GOAL', priority: 1000, coordinated: false, enabled: true, weight: 1,
      initialize: () => {}, reset: () => {},
      evaluate: () => ({ joints: [], limbs: [{ limb: 'leftFoot', position: new Vector3(10, 0, 10), weight: 1, priority: 1000, hard: false }], pelvis: new Vector3(), pelvisWeight: 0 }),
    });
    character.step();
    expect(character.composer.limbs.get('leftFoot')!.position.distanceTo(character.gait.feet.left.target)).toBeLessThan(1e-8);
    expect(character.contactError).toBeLessThan(0.001);
  });

  it.each([0.4, 1, 2])('maintains contact at cadence %s through the full speed range', cadence => {
    const character = new ProceduralCharacter();
    character.parameters.cadence = cadence;
    character.parameters.stride = 1.8;
    let maxContactError = 0;
    let worst = '';
    for (const speed of [1.2, 4.5, 2, 0]) {
      character.setDesiredVelocity(speed);
      for (let tick = 0; tick < 600; tick++) {
        character.step();
        if (character.contactError > maxContactError) {
          maxContactError = character.contactError;
          worst = JSON.stringify({ speed, tick, pelvis: character.rig.bone('hips').getWorldPosition(new Vector3()).toArray(), root: character.gait.position.toArray(), feet: Object.values(character.gait.feet).map(foot => ({ contact: foot.contact, anchor: foot.anchor.toArray(), phase: foot.phase, duty: foot.duty })), frequency: character.gait.gait.frequency });
        }
      }
    }
    expect(maxContactError, worst).toBeLessThan(0.001);
  });

  it('supports quick directional commands on a small rig', () => {
    const character = new ProceduralCharacter(createCanonicalRig({ scale: 0.72, leg: 0.82 }));
    character.parameters.responsiveness = 10;
    let maxContactError = 0;
    for (const [speed, heading] of [[4.5, 0], [4.5, 1.5], [0, 1.5], [1.2, -2]]) {
      character.setDesiredVelocity(speed);
      character.setMovementDirection(heading);
      for (let tick = 0; tick < 360; tick++) { character.step(); maxContactError = Math.max(maxContactError, character.contactError); }
    }
    expect(maxContactError).toBeLessThan(0.001);
  });

  it('eases gaze acquisition and release while walking continues', () => {
    const character = new ProceduralCharacter();
    character.lookAt(new Vector3(-2, 2, 1));
    let previous = character.rig.bone('head').quaternion.clone();
    let maxChange = 0;
    for (let tick = 0; tick < 300; tick++) {
      if (tick === 150) character.lookAt(null);
      character.step();
      const current = character.rig.bone('head').quaternion;
      maxChange = Math.max(maxChange, current.angleTo(previous));
      previous.copy(current);
    }
    expect(maxChange).toBeLessThan(0.08);
    expect(character.gait.position.z).toBeGreaterThan(1);
  });
});
