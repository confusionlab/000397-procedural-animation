import { describe, expect, it } from 'vitest';
import { Vec3 } from '../src/engine/math';
import { makeCharacter, run, v } from './helpers';

describe('dynamic IK/FK switching', () => {
  it('reaching blends FK→IK→FK without snapping, even while walking', () => {
    const c = makeCharacter();
    c.setDesiredVelocity(v(0, 0, 1.2));
    run(c, 2);
    const hand = c.skeleton.req('rightHand');
    // Hand position relative to the pelvis (moves with the body).
    const rel = (cc: typeof c) => cc.world.position[hand].clone().sub(cc.world.position[0]);
    let prev = rel(c);
    let worstJump = 0;
    let ikMax = 0;
    const track = (cc: typeof c) => {
      const p = rel(cc);
      worstJump = Math.max(worstJump, p.distanceTo(prev));
      prev = p;
      ikMax = Math.max(ikMax, cc.state.ikWeight.rightArm);
    };
    // Moving carry target in front of the chest.
    const carry = () => {
      const r = c.state.root;
      return new Vec3(-0.18, 1.12, 0.42).rotateY(r.yaw).add(new Vec3(r.position.x, 0, r.position.z));
    };
    for (let i = 0; i < 240; i++) {
      c.reach('rightHand', carry());
      c.step();
      track(c);
    }
    expect(ikMax).toBeGreaterThan(0.99);
    expect(c.world.position[hand].distanceTo(carry())).toBeLessThan(0.03);
    c.reach('rightHand', null);
    run(c, 2, track);
    expect(c.state.ikWeight.rightArm).toBeLessThan(0.01);
    // Hand moves < 1.5 cm per tick relative to the pelvis: no snapping.
    expect(worstJump).toBeLessThan(0.015);
  });

  it('the IK influence slider ramps smoothly and returns limbs to FK', () => {
    const c = makeCharacter();
    run(c, 1);
    const knee = c.skeleton.req('leftLowerLeg');
    c.setIKWeight('leftLeg', 0);
    let prev = c.pose.local[knee].clone();
    let worst = 0;
    run(c, 1, (cc) => {
      worst = Math.max(worst, prev.angleTo(cc.pose.local[knee]));
      prev = cc.pose.local[knee].clone();
    });
    expect(c.state.ikWeight.leftLeg).toBeLessThan(1e-3);
    expect(worst).toBeLessThan(0.05);
  });

  it('a hand anchor holds the hand in world space while the body moves, then auto-releases', () => {
    const c = makeCharacter();
    run(c, 0.5);
    const hand = c.skeleton.req('leftHand');
    const anchor = c.world.position[hand].clone().add(v(0.15, 0.25, 0.25));
    c.anchor('leftHand', anchor);
    run(c, 1.2);
    expect(c.world.position[hand].distanceTo(anchor)).toBeLessThan(0.01);
    c.setDesiredVelocity(v(0, 0, 1.0));
    run(c, 3);
    expect(c.intent.anchors.leftHand).toBeNull(); // stretched beyond reach → released
  });
});
