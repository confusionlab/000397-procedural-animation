import { Euler, Quaternion, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { ProceduralCharacter } from '../src/engine/Character';
import { applyTwoBoneIK, solveTwoBone } from '../src/engine/ik/twoBone';
import { LocomotionCoordinator } from '../src/engine/locomotion/LocomotionCoordinator';
import { createAtoms } from '../src/engine/motion/atoms/library';
import { Composer } from '../src/engine/motion/composition/Composer';
import { DEFAULT_PARAMETERS, DEFAULT_STYLE, mapGait } from '../src/engine/motion/parameters';
import { PRIORITY } from '../src/engine/motion/types';
import type { JointGoal, LimbGoal, MotionAtom, MotionContext, MotionContribution } from '../src/engine/motion/types';
import { createCanonicalRig } from '../src/engine/rig/canonical';
import type { Proportions } from '../src/engine/rig/canonical';
import { CalibratedRig, LIMBS } from '../src/engine/rig/RigAdapter';
import type { Limb, RigAdapter, Side } from '../src/engine/rig/RigAdapter';

const STEP = 1 / 120;
const SIDES: readonly Side[] = ['left', 'right'];
const PROPORTIONS: Proportions[] = [
  {},
  { scale: 0.72, leg: 0.82, arm: 1.18, shoulderWidth: 0.85 },
  { scale: 1.35, leg: 1.22, arm: 0.8, shoulderWidth: 1.2 },
];

function expectVector(actual: Vector3, expected: Vector3, tolerance = 1e-9): void {
  expect(actual.distanceTo(expected), `actual=${actual.toArray()}, expected=${expected.toArray()}`).toBeLessThan(tolerance);
}

function expectRotation(actual: Quaternion, expected: Quaternion, tolerance = 1e-7): void {
  expect(actual.angleTo(expected)).toBeLessThan(tolerance);
}

function world(rig: RigAdapter, limb: Limb): Vector3 {
  return rig.bone(limb).getWorldPosition(new Vector3());
}

function context(rig: RigAdapter = createCanonicalRig()): MotionContext {
  const style = { ...DEFAULT_STYLE }, parameters = { ...DEFAULT_PARAMETERS };
  return { rig, style, parameters, gait: new LocomotionCoordinator(rig, style, parameters), gaze: null, balanceOffset: new Vector3(), time: 0 };
}

function contribution(overrides: Partial<MotionContribution> = {}): MotionContribution {
  return { joints: [], limbs: [], pelvis: new Vector3(), pelvisWeight: 1, ...overrides };
}

function atom(id: string, output: MotionContribution, weight = 1): MotionAtom {
  return {
    id, label: id, responsibility: 'test contribution', regions: [], output: 'TEST', priority: 0,
    coordinated: false, enabled: true, weight, initialize() {}, reset() {}, evaluate: vi.fn(() => output),
  };
}

function joint(rotation: Quaternion, overrides: Partial<JointGoal> = {}): JointGoal {
  return { bone: 'spine', rotation, weight: 1, priority: PRIORITY.secondary, mode: 'additive', ...overrides };
}

function goal(position: Vector3, overrides: Partial<LimbGoal> = {}): LimbGoal {
  return { limb: 'leftHand', position, weight: 1, priority: PRIORITY.movement, hard: false, ...overrides };
}

function advance(character: ProceduralCharacter, seconds: number): void {
  for (let tick = 0; tick < Math.round(seconds / STEP); tick++) character.update(STEP);
}

function expectFinitePose(rig: RigAdapter): void {
  for (const bone of Object.values(rig.bones)) {
    expect([...bone!.position.toArray(), ...bone!.quaternion.toArray()].every(Number.isFinite), bone!.name).toBe(true);
    expect(bone!.quaternion.length(), bone!.name).toBeCloseTo(1, 10);
  }
}

describe('canonical forward kinematics and rest calibration', () => {
  it('places canonical end effectors at their analytical rest positions', () => {
    const rig = createCanonicalRig();
    expectVector(world(rig, 'leftFoot'), new Vector3(0.1, 0.085, 0));
    expectVector(world(rig, 'rightFoot'), new Vector3(-0.1, 0.085, 0));
    expectVector(world(rig, 'leftHand'), new Vector3(0.225, 0.845, 0));
    expectVector(world(rig, 'rightHand'), new Vector3(-0.225, 0.845, 0));
    expect(rig.legLength).toBeCloseTo(0.86, 12);
    expect(rig.hipWidth).toBeCloseTo(0.2, 12);
    expect(rig.ankleHeight).toBeCloseTo(0.085, 12);
  });

  it('propagates a parent FK rotation through the complete chain', () => {
    const rig = createCanonicalRig();
    const origin = rig.bone('leftUpperArm').getWorldPosition(new Vector3());
    const rotation = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2);
    rig.bone('leftUpperArm').quaternion.copy(rotation);
    rig.updateWorld();
    expectVector(world(rig, 'leftHand'), origin.clone().add(new Vector3(0, -0.535, 0).applyQuaternion(rotation)));
    expectVector(world(rig, 'rightHand'), new Vector3(-0.225, 0.845, 0));
  });

  it('resets every bone without overwriting the root transform or saved rest values', () => {
    const rig = createCanonicalRig();
    const rootPosition = new Vector3(2, 0.3, -4);
    const rootRotation = new Quaternion().setFromEuler(new Euler(0.2, 0.7, -0.1));
    rig.motionRoot.position.copy(rootPosition);
    rig.motionRoot.quaternion.copy(rootRotation);
    for (const bone of Object.values(rig.bones)) {
      bone!.position.add(new Vector3(0.2, -0.1, 0.3));
      bone!.quaternion.setFromEuler(new Euler(0.4, -0.3, 0.1));
    }
    rig.resetPose();
    rig.updateWorld();
    for (const [name, rest] of rig.rest) {
      expectVector(rig.bone(name).position, rest.position);
      expectRotation(rig.bone(name).quaternion, rest.rotation);
    }
    expectVector(rig.bone('hips').position, new Vector3(0, 0.98, 0));
    expectVector(rig.motionRoot.position, rootPosition);
    expectRotation(rig.motionRoot.quaternion, rootRotation);
    expectVector(world(rig, 'leftFoot'), new Vector3(0.1, 0.085, 0).applyQuaternion(rootRotation).add(rootPosition));
    rig.bone('hips').position.x = 9;
    rig.resetPose();
    expectVector(rig.bone('hips').position, new Vector3(0, 0.98, 0));
  });

  it.each(PROPORTIONS)('measures segment lengths from actual proportions %j', proportions => {
    const rig = createCanonicalRig(proportions);
    const scale = proportions.scale ?? 1;
    const leg = scale * (proportions.leg ?? 1), arm = scale * (proportions.arm ?? 1);
    expect(rig.chains.leftFoot.upperLength).toBeCloseTo(0.43 * leg, 12);
    expect(rig.chains.rightFoot.lowerLength).toBeCloseTo(0.43 * leg, 12);
    expect(rig.chains.leftHand.upperLength).toBeCloseTo(0.285 * arm, 12);
    expect(rig.chains.rightHand.lowerLength).toBeCloseTo(0.25 * arm, 12);
    expect(rig.hipWidth).toBeCloseTo(0.2 * scale, 12);
    expectVector(world(rig, 'leftFoot'), new Vector3(0.1 * scale, 0.085 * scale, 0));
  });
});

describe('analytical two-bone IK', () => {
  it('solves a known right-angle triangle on the requested pole side', () => {
    const result = solveTwoBone(new Vector3(), new Vector3(1, 1, 0), new Vector3(0, 1, 0), 1, 1);
    expect(result.reached).toBe(true);
    expectVector(result.joint, new Vector3(0, 1, 0));
    expectVector(result.end, new Vector3(1, 1, 0));
    expect(result.flexion).toBeCloseTo(Math.PI / 2, 12);
    const mirrored = solveTwoBone(new Vector3(), new Vector3(1, 1, 0), new Vector3(1, 0, 0), 1, 1);
    expectVector(mirrored.joint, new Vector3(1, 0, 0));
  });

  it.each([
    { name: 'unreachable far goal', target: new Vector3(100, -40, 10), pole: new Vector3(0, 1, 0) },
    { name: 'coincident origin, target and pole', target: new Vector3(), pole: new Vector3() },
    { name: 'collinear pole', target: new Vector3(0, -0.5, 0), pole: new Vector3(0, -1, 0) },
    { name: 'near-zero target', target: new Vector3(1e-12, 0, 0), pole: new Vector3() },
  ])('keeps $name finite, length-preserving and deterministic', ({ target, pole }) => {
    const initialTarget = target.clone(), initialPole = pole.clone();
    const first = solveTwoBone(new Vector3(), target, pole, 0.6, 0.4);
    const second = solveTwoBone(new Vector3(), target, pole, 0.6, 0.4);
    expect([...first.joint.toArray(), ...first.end.toArray(), first.flexion].every(Number.isFinite)).toBe(true);
    expect(first.joint.length()).toBeCloseTo(0.6, 10);
    expect(first.joint.distanceTo(first.end)).toBeCloseTo(0.4, 10);
    expect(first.flexion).toBeGreaterThanOrEqual(0.035 - 1e-10);
    expect(first.flexion).toBeLessThanOrEqual(2.65 + 1e-10);
    expectVector(first.joint, second.joint);
    expectVector(first.end, second.end);
    expectVector(target, initialTarget);
    expectVector(pole, initialPole);
  });

  it.each([{ distance: 10, flexion: 0.2 }, { distance: 0, flexion: 2.1 }])('clamps distance $distance to flexion $flexion', ({ distance, flexion }) => {
    const result = solveTwoBone(new Vector3(), new Vector3(distance, 0, 0), new Vector3(0, 0, 1), 0.7, 0.5, 0.2, 2.1);
    expect(result.reached).toBe(false);
    expect(result.flexion).toBeCloseTo(flexion, 10);
    expect(result.end.length()).toBeCloseTo(Math.sqrt(0.7 ** 2 + 0.5 ** 2 + 2 * 0.7 * 0.5 * Math.cos(flexion)), 10);
    expect(result.joint.length()).toBeCloseTo(0.7, 10);
    expect(result.end.distanceTo(result.joint)).toBeCloseTo(0.5, 10);
  });

  it.each([[0, 1], [1, 0], [-1, 1], [1, Number.NaN]])('rejects invalid lengths %s, %s', (upper, lower) => {
    expect(() => solveTwoBone(new Vector3(), new Vector3(1, 0, 0), new Vector3(0, 1, 0), upper, lower)).toThrow(/positive/);
  });

  it.each(LIMBS)('solves %s with arbitrary calibrated axes and nonidentity ancestors', limb => {
    const base = createCanonicalRig();
    base.motionRoot.position.set(2, 0.4, -3);
    base.motionRoot.quaternion.setFromEuler(new Euler(0.2, 0.8, -0.15));
    base.bone('hips').quaternion.setFromEuler(new Euler(-0.1, 0.3, 0.12));
    base.bone('spine').quaternion.setFromEuler(new Euler(0.15, -0.2, 0.1));
    base.chains[limb].upper.quaternion.setFromEuler(new Euler(0.25, -0.4, 0.35));
    base.chains[limb].lower.quaternion.setFromEuler(new Euler(-0.2, 0.1, -0.15));
    const rig = new CalibratedRig(base.motionRoot, base.bones);
    const chain = rig.chains[limb];
    const origin = chain.upper.getWorldPosition(new Vector3());
    const target = new Vector3(0.3, -0.7, 0.5).normalize().multiplyScalar((chain.upperLength + chain.lowerLength) * 0.7).add(origin);
    const pole = origin.clone().add(new Vector3(0.8, 0.2, 0.3));
    const orientation = new Quaternion().setFromEuler(new Euler(0.3, -0.5, 0.2));
    const result = applyTwoBoneIK(chain, target, pole, 1, orientation);
    expect(result.reached).toBe(true);
    expectVector(world(rig, limb), target, 1e-8);
    expectVector(chain.lower.getWorldPosition(new Vector3()), result.joint, 1e-8);
    expectRotation(chain.end.getWorldQuaternion(new Quaternion()), orientation);
    expectFinitePose(rig);
    rig.resetPose();
    rig.updateWorld();
    expectRotation(chain.upper.quaternion, rig.rest.get(chain.upper.name as Parameters<RigAdapter['bone']>[0])!.rotation);
  });

  it.each(PROPORTIONS)('reaches proportion-relative goals without stretching %j', proportions => {
    const rig = createCanonicalRig(proportions);
    for (const limb of LIMBS) {
      rig.resetPose();
      rig.updateWorld();
      const chain = rig.chains[limb], origin = chain.upper.getWorldPosition(new Vector3());
      const target = origin.clone().add(new Vector3(0.2, -0.6, 0.4).normalize().multiplyScalar((chain.upperLength + chain.lowerLength) * 0.75));
      applyTwoBoneIK(chain, target, origin.clone().add(new Vector3(0, 0, 1)), 1);
      const middle = chain.lower.getWorldPosition(new Vector3());
      expectVector(world(rig, limb), target, 1e-8);
      expect(origin.distanceTo(middle)).toBeCloseTo(chain.upperLength, 10);
      expect(middle.distanceTo(world(rig, limb))).toBeCloseTo(chain.lowerLength, 10);
    }
  });

  it('leaves FK unchanged at zero influence and blends local rotations at half influence', () => {
    const rig = createCanonicalRig(), chain = rig.chains.leftHand;
    const origin = chain.upper.getWorldPosition(new Vector3());
    const target = origin.clone().add(new Vector3(0.2, -0.2, 0.2));
    const pole = origin.clone().add(new Vector3(1, 0, 0));
    const rest = [chain.upper, chain.lower, chain.end].map(bone => bone.quaternion.clone());
    applyTwoBoneIK(chain, target, pole, 0);
    for (const [index, bone] of [chain.upper, chain.lower, chain.end].entries()) expectRotation(bone.quaternion, rest[index]);
    applyTwoBoneIK(chain, target, pole, 1);
    const solved = [chain.upper, chain.lower, chain.end].map(bone => bone.quaternion.clone());
    rig.resetPose();
    rig.updateWorld();
    applyTwoBoneIK(chain, target, pole, 0.5);
    for (const [index, bone] of [chain.upper, chain.lower, chain.end].entries()) {
      expectRotation(bone.quaternion, rest[index].clone().slerp(solved[index], 0.5));
    }
  });
});

describe('motion atom weights and deterministic conflict resolution', () => {
  it('scales pelvis, joint and limb influence and does not evaluate disabled/zero-weight atoms', () => {
    const rotation = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.8);
    const active = atom('active', contribution({ pelvis: new Vector3(2, 4, 6), pelvisWeight: 0.4, joints: [joint(rotation, { weight: 0.8 })], limbs: [goal(new Vector3(1, 2, 3), { weight: 0.6 })] }), 0.5);
    const disabled = atom('disabled', contribution({ pelvis: new Vector3(100, 100, 100) }));
    disabled.enabled = false;
    const zero = atom('zero', contribution(), 0);
    const composer = new Composer();
    composer.evaluate([active, disabled, zero], context(), STEP);
    expectVector(composer.pelvis, new Vector3(0.4, 0.8, 1.2));
    expectRotation(composer.joints.get('spine')!, new Quaternion().slerp(rotation, 0.4));
    expect(composer.limbs.get('leftHand')!.weight).toBeCloseTo(0.3, 12);
    expect(disabled.evaluate).not.toHaveBeenCalled();
    expect(zero.evaluate).not.toHaveBeenCalled();
    composer.evaluate([], context(), STEP);
    expectVector(composer.pelvis, new Vector3());
    expect(composer.limbs.size).toBe(0);
    expectRotation(composer.joints.get('spine')!, new Quaternion());
  });

  it('orders noncommuting joint deltas by priority then stable atom id', () => {
    const first = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.5);
    const second = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.4);
    const third = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -0.3);
    const atoms = [atom('z', contribution({ joints: [joint(third)] })), atom('a', contribution({ joints: [joint(second)] })), atom('high', contribution({ joints: [joint(first, { priority: PRIORITY.contact })] }))];
    const expected = first.clone().multiply(second).multiply(third);
    const composer = new Composer();
    for (const ordering of [atoms, [...atoms].reverse(), [atoms[1], atoms[2], atoms[0]]]) {
      composer.evaluate(ordering, context(), STEP);
      expectRotation(composer.joints.get('spine')!, expected);
    }
  });

  it('lets high-priority preferences consume the lower-priority joint budget', () => {
    const high = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.8);
    const low = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.6);
    const preference = atom('preference', contribution({ joints: [joint(high, { priority: PRIORITY.balance, mode: 'preference', weight: 0.75 })] }));
    const additive = atom('additive', contribution({ joints: [joint(low)] }));
    const composer = new Composer();
    composer.evaluate([additive, preference], context(), STEP);
    expectRotation(composer.joints.get('spine')!, new Quaternion().slerp(high, 0.75).multiply(new Quaternion().slerp(low, 0.25)));
    preference.weight = 1;
    const full = atom('full', contribution({ joints: [joint(high, { priority: PRIORITY.balance, mode: 'preference' })] }));
    composer.evaluate([additive, full], context(), STEP);
    expectRotation(composer.joints.get('spine')!, high);
  });

  it('normalizes equal-tier positions and selects hard-contact priority independently of input order', () => {
    const firstPosition = new Vector3(1, 0, 0), secondPosition = new Vector3(0, 2, 0);
    const first = atom('first', contribution({ limbs: [goal(firstPosition, { weight: 0.25 })] }));
    const second = atom('second', contribution({ limbs: [goal(secondPosition, { weight: 0.75 })] }));
    const hardPosition = new Vector3(0.1, 0.085, 0.2);
    const hard = atom('contact', contribution({ limbs: [goal(hardPosition, { priority: PRIORITY.contact, hard: true })] }));
    const composer = new Composer();
    for (const ordering of [[first, second], [second, first]]) {
      composer.evaluate(ordering, context(), STEP);
      expectVector(composer.limbs.get('leftHand')!.position, new Vector3(0.25, 1.5, 0));
      expect(composer.limbs.get('leftHand')!.weight).toBeCloseTo(1, 12);
      for (const withHard of [[hard, ...ordering], [...ordering, hard]]) {
        composer.evaluate(withHard, context(), STEP);
        expectVector(composer.limbs.get('leftHand')!.position, hardPosition);
        expect(composer.limbs.get('leftHand')!.hard).toBe(true);
      }
    }
    expectVector(firstPosition, new Vector3(1, 0, 0));
    expectVector(secondPosition, new Vector3(0, 2, 0));
  });

  it('produces the same equal-tier orientation conflict result for all atom permutations', () => {
    const axes = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];
    const atoms = axes.map((axis, index) => atom(`goal-${index}`, contribution({ limbs: [goal(new Vector3(index, 0, 0), { orientation: new Quaternion().setFromAxisAngle(axis, 1.2), weight: (index + 1) / 4 })] })));
    const composer = new Composer();
    composer.evaluate(atoms, context(), STEP);
    const expected = composer.limbs.get('leftHand')!.orientation!.clone();
    for (const ordering of [[atoms[2], atoms[1], atoms[0]], [atoms[1], atoms[0], atoms[2]], [atoms[2], atoms[0], atoms[1]]]) {
      composer.evaluate(ordering, context(), STEP);
      expectRotation(composer.limbs.get('leftHand')!.orientation!, expected);
    }
  });

  it('applies a real breathing atom weight without changing its source contribution', () => {
    const breathing = createAtoms().find(candidate => candidate.id === 'breathing')!;
    const state = context();
    state.time = 0.8;
    breathing.initialize(state);
    const composer = new Composer();
    composer.evaluate([breathing], state, STEP);
    const fullPelvis = composer.pelvis.clone(), fullRotation = composer.joints.get('chest')!.clone();
    expect(fullPelvis.length()).toBeGreaterThan(0);
    expect(fullRotation.angleTo(new Quaternion())).toBeGreaterThan(0.001);
    breathing.weight = 0.25;
    composer.evaluate([breathing], state, STEP);
    expectVector(composer.pelvis, fullPelvis.multiplyScalar(0.25));
    expectRotation(composer.joints.get('chest')!, new Quaternion().slerp(fullRotation, 0.25));
    breathing.weight = 0;
    composer.evaluate([breathing], state, STEP);
    expectVector(composer.pelvis, new Vector3());
    expectRotation(composer.joints.get('chest')!, new Quaternion());
  });
});

describe('world-locked locomotion contacts', () => {
  it.each(PROPORTIONS)('keeps stance feet anchored during walk, run, turn and stop %j', proportions => {
    const character = new ProceduralCharacter(createCanonicalRig(proportions));
    character.setIKWeight('leftFoot', 0);
    character.setIKWeight('rightFoot', 0);
    character.setIKTarget('leftFoot', new Vector3(10, 10, 10));
    const previous = Object.fromEntries(SIDES.map(side => [side, { contact: character.gait.feet[side].contact, anchor: character.gait.feet[side].anchor.clone() }])) as Record<Side, { contact: boolean; anchor: Vector3 }>;
    const stages = [
      { label: 'walk', speed: 1.2, heading: 0, seconds: 2 },
      { label: 'run', speed: 4.2, heading: 0, seconds: 3 },
      { label: 'turn', speed: 2.5, heading: Math.PI * 0.65, seconds: 3 },
      { label: 'stop', speed: 0, heading: Math.PI * 0.65, seconds: 3 },
    ];
    for (const stage of stages) {
      character.setDesiredVelocity(stage.speed);
      character.setMovementDirection(stage.heading);
      let maxError = 0, maxAnchorDrift = 0, contacts = 0;
      for (let tick = 0; tick < stage.seconds / STEP; tick++) {
        character.update(STEP);
        let actualError = 0;
        for (const side of SIDES) {
          const foot = character.gait.feet[side];
          const landed = character.gait.events.some(event => event.side === side && event.type === 'land');
          if (foot.contact) {
            contacts++;
            const error = world(character.rig, `${side}Foot`).distanceTo(foot.target);
            actualError = Math.max(actualError, error);
            maxError = Math.max(maxError, error);
            if (previous[side].contact && !landed) maxAnchorDrift = Math.max(maxAnchorDrift, foot.anchor.distanceTo(previous[side].anchor));
            // A fixed ground pivot permits ankle motion during heel/toe roll.
            const rotation = foot.orientation.clone().premultiply(foot.landingOrientation.clone().invert());
            const pivot = new Vector3(0, -character.rig.ankleHeight, (rotation.x > 0 ? 0.175 : -0.065) * character.rig.ankleHeight / 0.085);
            const ground = pivot.clone().applyQuaternion(foot.orientation).add(foot.target);
            const expectedGround = pivot.applyQuaternion(foot.landingOrientation).add(foot.anchor);
            expectVector(ground, expectedGround);
            expect(character.composer.limbs.get(`${side}Foot`)!.hard).toBe(true);
            expect(character.limbs[`${side}Foot`].influence).toBe(1);
          }
          previous[side].contact = foot.contact;
          previous[side].anchor.copy(foot.anchor);
        }
        expect(character.contactError).toBeCloseTo(actualError, 8);
      }
      expect.soft(contacts, stage.label).toBeGreaterThan(100);
      expect.soft(maxAnchorDrift, `${stage.label}: world anchor drift`).toBeLessThan(1e-9);
      expect.soft(maxError, `${stage.label}: planted endpoint error (meters)`).toBeLessThan(0.001);
      expectFinitePose(character.rig);
    }
    expect(character.gait.velocity.length()).toBeLessThan(0.004);
    expect(character.gait.feet.left.contact && character.gait.feet.right.contact).toBe(true);
  });

  it('emits alternating per-foot lift/land events and actual flight only at running speed', () => {
    for (const speed of [1.2, 4.2]) {
      const character = new ProceduralCharacter();
      character.setDesiredVelocity(speed);
      advance(character, 2);
      const expected: Record<Side, 'lift' | 'land'> = {
        left: character.gait.feet.left.contact ? 'lift' : 'land',
        right: character.gait.feet.right.contact ? 'lift' : 'land',
      };
      const count: Record<Side, number> = { left: 0, right: 0 };
      let flightFrames = 0, doubleSupportFrames = 0, elevatedSwingFrames = 0;
      let previousEventTime = -Infinity;
      for (let tick = 0; tick < 4 / STEP; tick++) {
        character.update(STEP);
        for (const event of character.gait.events) {
          expect(event.type).toBe(expected[event.side]);
          expect(event.time).toBeGreaterThanOrEqual(previousEventTime);
          expect(event.time).toBeCloseTo(character.time, 10);
          expect(character.gait.feet[event.side].contact).toBe(event.type === 'land');
          expected[event.side] = event.type === 'land' ? 'lift' : 'land';
          previousEventTime = event.time;
          count[event.side]++;
        }
        const { left, right } = character.gait.feet;
        if (!left.contact && !right.contact) flightFrames++;
        if (left.contact && right.contact) doubleSupportFrames++;
        for (const foot of [left, right]) {
          if (!foot.contact && foot.target.y > character.rig.ankleHeight + 0.02) elevatedSwingFrames++;
        }
      }
      expect(count.left).toBeGreaterThan(6);
      expect(count.right).toBeGreaterThan(6);
      expect(elevatedSwingFrames).toBeGreaterThan(30);
      if (speed < 2) {
        expect(flightFrames).toBe(0);
        expect(doubleSupportFrames).toBeGreaterThan(30);
      } else {
        expect(character.gait.gait.duty).toBeLessThan(0.5);
        expect(flightFrames).toBeGreaterThan(30);
      }
    }
  });

  it('settles into a planted idle while breathing and micro-motion continue', () => {
    const character = new ProceduralCharacter();
    character.setDesiredVelocity(0);
    advance(character, 2);
    const position = character.gait.position.clone();
    const anchors = SIDES.map(side => character.gait.feet[side].anchor.clone());
    const chest = character.rig.bone('chest').quaternion.clone();
    let chestMotion = 0, events = 0;
    for (let tick = 0; tick < 3 / STEP; tick++) {
      character.update(STEP);
      events += character.gait.events.length;
      chestMotion = Math.max(chestMotion, chest.angleTo(character.rig.bone('chest').quaternion));
      expect(character.gait.feet.left.contact && character.gait.feet.right.contact).toBe(true);
      expect(character.contactError).toBeLessThan(0.001);
    }
    expect(events).toBe(0);
    expectVector(character.gait.position, position);
    SIDES.forEach((side, index) => expectVector(character.gait.feet[side].anchor, anchors[index]));
    expect(chestMotion).toBeGreaterThan(0.005);
    expectFinitePose(character.rig);
  });
});

describe('continuous limb and locomotion responses', () => {
  it.each(['leftHand', 'rightHand'] as const)('smoothly acquires and releases %s IK back to FK', limb => {
    const character = new ProceduralCharacter();
    character.setDesiredVelocity(0);
    for (const motion of character.atoms) motion.enabled = ['handReach', 'footContact', 'pelvisHeight'].includes(motion.id);
    advance(character, 1);
    const chain = character.rig.chains[limb];
    const fkPosition = world(character.rig, limb);
    const target = chain.upper.getWorldPosition(new Vector3()).add(new Vector3(limb === 'leftHand' ? 0.2 : -0.2, -0.25, 0.25));
    character.setIKTarget(limb, target);
    character.setIKWeight(limb, 1);
    let previousPosition = fkPosition.clone(), previousInfluence = 0;
    let maxAcquisitionJump = 0;
    for (let tick = 0; tick < 1 / STEP; tick++) {
      character.update(STEP);
      const position = world(character.rig, limb);
      maxAcquisitionJump = Math.max(maxAcquisitionJump, previousPosition.distanceTo(position));
      expect(character.limbs[limb].influence).toBeGreaterThanOrEqual(previousInfluence);
      previousPosition.copy(position);
      previousInfluence = character.limbs[limb].influence;
    }
    expect(maxAcquisitionJump).toBeLessThan(0.03);
    expect(character.limbs[limb].influence).toBeGreaterThan(0.99);
    expectVector(world(character.rig, limb), target, 0.002);
    character.setIKWeight(limb, 0);
    let maxReleaseJump = 0;
    for (let tick = 0; tick < 1.5 / STEP; tick++) {
      character.update(STEP);
      const position = world(character.rig, limb);
      maxReleaseJump = Math.max(maxReleaseJump, previousPosition.distanceTo(position));
      expect(character.limbs[limb].influence).toBeLessThanOrEqual(previousInfluence + 1e-12);
      previousPosition.copy(position);
      previousInfluence = character.limbs[limb].influence;
    }
    expect(maxReleaseJump).toBeLessThan(0.03);
    expect(character.limbs[limb].influence).toBe(0);
    expectVector(world(character.rig, limb), fkPosition, 0.001);
    expectRotation(chain.upper.quaternion, character.rig.rest.get(limb === 'leftHand' ? 'leftUpperArm' : 'rightUpperArm')!.rotation);
    expectFinitePose(character.rig);
  });

  it('ramps speed and direction without velocity or root-position discontinuities', () => {
    const character = new ProceduralCharacter();
    character.setDesiredVelocity(0);
    advance(character, 1);
    const maxAcceleration = character.parameters.responsiveness * (0.55 + character.style.energy * 0.65);
    for (const command of [{ speed: 4.2, heading: 0 }, { speed: 4.2, heading: Math.PI / 2 }, { speed: 0, heading: Math.PI / 2 }]) {
      character.setDesiredVelocity(command.speed);
      character.setMovementDirection(command.heading);
      for (let tick = 0; tick < 3 / STEP; tick++) {
        const velocity = character.gait.velocity.clone(), position = character.gait.position.clone();
        character.update(STEP);
        expect(character.gait.velocity.distanceTo(velocity)).toBeLessThanOrEqual(maxAcceleration * STEP + 1e-10);
        expectVector(character.gait.position, position.addScaledVector(character.gait.velocity, STEP), 1e-9);
        expect(character.gait.acceleration.length()).toBeLessThanOrEqual(maxAcceleration + 1e-8);
      }
      const expectedVelocity = new Vector3(Math.sin(command.heading), 0, Math.cos(command.heading)).multiplyScalar(command.speed);
      expectVector(character.gait.velocity, expectedVelocity, 0.005);
    }
  });

  it('maps gait continuously through idle and the walk/run transition', () => {
    let previous = mapGait(0, 0.86, DEFAULT_STYLE, DEFAULT_PARAMETERS);
    for (let sample = 1; sample <= 4500; sample++) {
      const current = mapGait(sample / 1000, 0.86, DEFAULT_STYLE, DEFAULT_PARAMETERS);
      expect(Math.abs(current.duty - previous.duty)).toBeLessThan(0.001);
      expect(Math.abs(current.run - previous.run)).toBeLessThan(0.002);
      expect(Math.abs(current.activity - previous.activity)).toBeLessThan(0.007);
      expect(Math.abs(current.frequency - previous.frequency)).toBeLessThan(0.01);
      expect(current.clearance).toBeGreaterThan(0);
      previous = current;
    }
  });
});

describe('fixed clock and render interpolation', () => {
  function snapshot(character: ProceduralCharacter) {
    return {
      position: character.rig.motionRoot.position.clone(),
      rotation: character.rig.motionRoot.quaternion.clone(),
      bones: [...character.rig.rest.keys()].map(name => ({ name, position: character.rig.bone(name).position.clone(), rotation: character.rig.bone(name).quaternion.clone() })),
    };
  }

  function simulate(fps: number, interpolate: boolean) {
    const character = new ProceduralCharacter();
    const segments = [
      { seconds: 1, speed: 1.2, heading: 0 },
      { seconds: 1, speed: 3.6, heading: 0 },
      { seconds: 1.137, speed: 2.4, heading: Math.PI / 3 },
    ];
    for (const segment of segments) {
      character.setDesiredVelocity(segment.speed);
      character.setMovementDirection(segment.heading);
      let remaining = segment.seconds;
      while (remaining > 1e-12) {
        const dt = Math.min(1 / fps, remaining);
        character.update(dt);
        remaining -= dt;
        if (interpolate && remaining > 1e-12) character.interpolate();
      }
    }
    const simulation = snapshot(character);
    character.interpolate();
    return { character, simulation, rendered: snapshot(character) };
  }

  function expectSnapshot(actual: ReturnType<typeof snapshot>, expected: ReturnType<typeof snapshot>): void {
    expectVector(actual.position, expected.position, 1e-8);
    expectRotation(actual.rotation, expected.rotation, 1e-6);
    actual.bones.forEach((bone, index) => {
      expect(bone.name).toBe(expected.bones[index].name);
      expectVector(bone.position, expected.bones[index].position, 1e-8);
      expectRotation(bone.rotation, expected.bones[index].rotation, 1e-6);
    });
  }

  it('matches simulation and interpolated poses at identical wall time at 30/60/144 fps', () => {
    const reference = simulate(120, false);
    for (const fps of [30, 60, 144]) {
      const actual = simulate(fps, true);
      expect(actual.character.ticks).toBe(1 + Math.floor(3.137 / STEP + 1e-9));
      expect(actual.character.ticks).toBe(reference.character.ticks);
      expect(actual.character.time).toBeCloseTo(actual.character.ticks * STEP, 10);
      expectVector(actual.character.gait.position, reference.character.gait.position, 1e-8);
      expectSnapshot(actual.simulation, reference.simulation);
      expectSnapshot(actual.rendered, reference.rendered);
      for (const side of SIDES) {
        expect(actual.character.gait.feet[side].contact).toBe(reference.character.gait.feet[side].contact);
        expectVector(actual.character.gait.feet[side].anchor, reference.character.gait.feet[side].anchor, 1e-8);
      }
    }
  });

  it('interpolates between adjacent snapshots and restores simulation before a sub-tick update', () => {
    const character = new ProceduralCharacter();
    const previous = snapshot(character);
    character.update(STEP);
    const current = snapshot(character);
    character.update(STEP * 0.5);
    const ticks = character.ticks;
    character.interpolate();
    expectVector(character.rig.motionRoot.position, previous.position.clone().lerp(current.position, 0.5));
    expectRotation(character.rig.motionRoot.quaternion, previous.rotation.clone().slerp(current.rotation, 0.5));
    previous.bones.forEach((bone, index) => {
      expectVector(character.rig.bone(bone.name).position, bone.position.clone().lerp(current.bones[index].position, 0.5));
      expectRotation(character.rig.bone(bone.name).quaternion, bone.rotation.clone().slerp(current.bones[index].rotation, 0.5));
    });
    const rendered = snapshot(character);
    character.interpolate();
    expectSnapshot(snapshot(character), rendered);
    character.update(STEP * 0.1);
    expect(character.ticks).toBe(ticks);
    expectSnapshot(snapshot(character), current);
  });

  it('keeps the constructor tick offset, ignores invalid dt and caps long frame gaps', () => {
    const character = new ProceduralCharacter();
    expect(character.ticks).toBe(1);
    expect(character.time).toBeCloseTo(STEP, 12);
    for (const dt of [0, -1, Number.NaN, Infinity]) character.update(dt);
    expect(character.ticks).toBe(1);
    character.update(1);
    expect(character.ticks).toBe(31);
    expect(character.time).toBeCloseTo(31 * STEP, 12);
    character.update(STEP * 0.4);
    expect(character.ticks).toBe(31);
    character.update(STEP * 0.6);
    expect(character.ticks).toBe(32);
  });
});
