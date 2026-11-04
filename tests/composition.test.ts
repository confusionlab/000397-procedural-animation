import { describe, expect, it } from 'vitest';
import { Quat, Vec3 } from '../src/engine/math';
import { createMannequinSkeleton } from '../src/engine/rig/Mannequin';
import { Pose, WorldPose } from '../src/engine/skeleton/Pose';
import { JointLimitTable } from '../src/engine/skeleton/JointLimits';
import { Composer } from '../src/engine/motion/composition/Composer';
import { ContributionBuffer } from '../src/engine/motion/composition/Contribution';
import { MotionAtom } from '../src/engine/motion/atoms/MotionAtom';
import { Priority } from '../src/engine/motion/composition/Priority';
import { makeCharacter, run, v } from './helpers';

const skel = createMannequinSkeleton();
const influence = { leftLeg: 1, rightLeg: 1, leftArm: 1, rightArm: 1 };

class TestAtom extends MotionAtom {
  readonly id: string;
  readonly label = 'test';
  readonly category = 'posture' as const;
  readonly description = 'test';
  readonly regions = ['spine'] as const;
  readonly produces = ['joint'] as const;
  constructor(id: string, readonly priority: number, private fill: (out: ContributionBuffer) => void) {
    super();
    this.id = id;
  }
  evaluate(_c: never, _d: number, out: ContributionBuffer): void {
    this.fill(out);
  }
}

function compose(atoms: TestAtom[]) {
  const composer = new Composer(skel, new JointLimitTable(skel));
  const entries = atoms.map((atom) => {
    const buffer = new ContributionBuffer(atom.priority);
    atom.evaluate(undefined as never, 0, buffer);
    return { atom, buffer };
  });
  const pose = new Pose(skel);
  const world = new WorldPose(skel);
  composer.compose(entries, Vec3.ZERO, 0, influence, pose, world);
  return { pose, world, composer };
}

const spine = skel.req('spine');
const chest = skel.req('chest');
const angleX = (q: Quat) => 2 * Math.atan2(q.x, q.w);

describe('composition', () => {
  it('atom weight scales additive contributions linearly and 0 removes them', () => {
    const mk = (w: number) => {
      const a = new TestAtom('a', Priority.Style, (o) => o.rotateAxis(spine, Vec3.X, 0.2));
      a.weight = w;
      return angleX(compose([a]).pose.local[spine]);
    };
    expect(mk(0)).toBeCloseTo(0, 9);
    expect(mk(0.5)).toBeCloseTo(0.1, 6);
    expect(mk(1)).toBeCloseTo(0.2, 6);
    const off = new TestAtom('b', Priority.Style, (o) => o.rotateAxis(spine, Vec3.X, 0.2));
    off.enabled = false;
    expect(angleX(compose([off]).pose.local[spine])).toBeCloseTo(0, 9);
  });

  it('absolute preferences resolve by priority cascade', () => {
    const q1 = new Quat().setAxisAngle(Vec3.X, 0.3);
    const q2 = new Quat().setAxisAngle(Vec3.X, -0.3);
    const hi = new TestAtom('hi', Priority.Primary, (o) => o.poseTarget(chest, q1, 0.75));
    const lo = new TestAtom('lo', Priority.Style, (o) => o.poseTarget(chest, q2, 1));
    // hi takes 75 %, lo takes the remaining 25 %: 0.75*0.3 + 0.25*(-0.3) = 0.15
    expect(angleX(compose([lo, hi]).pose.local[chest])).toBeCloseTo(0.15, 2);
    // Order of registration does not matter.
    expect(angleX(compose([hi, lo]).pose.local[chest])).toBeCloseTo(0.15, 2);
  });

  it('region claims suppress only lower-priority contributions in that region', () => {
    const claim = new TestAtom('claim', Priority.Primary, (o) => o.claim('spine', 1));
    const deco = new TestAtom('deco', Priority.Style, (o) => o.rotateAxis(spine, Vec3.X, 0.2));
    const urgent = new TestAtom('urgent', Priority.Balance, (o) => o.rotateAxis(chest, Vec3.X, 0.1));
    const arm = new TestAtom('arm', Priority.Style, (o) => o.rotateAxis(skel.req('leftUpperArm'), Vec3.X, 0.2));
    const { pose, composer } = compose([claim, deco, urgent, arm]);
    expect(angleX(pose.local[spine])).toBeCloseTo(0, 6);
    expect(angleX(pose.local[chest])).toBeCloseTo(0.1, 6);
    expect(angleX(pose.local[skel.req('leftUpperArm')])).toBeCloseTo(0.2, 6);
    expect(composer.stats.get('deco')!.suppressed).toBeCloseTo(1);
  });

  it('contacts take precedence over decorative pelvis motion (no sliding)', () => {
    const c = makeCharacter();
    run(c, 1);
    // Exaggerate decorative/secondary pelvis motion; feet must stay locked.
    c.setAtomParam('idleSway', 'sway', 0.03);
    c.setAtomWeight('weightShift', 1.5);
    c.setAtomParam('torsoRotation', 'twist', 40);
    let worst = 0;
    run(c, 4, (cc) => (worst = Math.max(worst, cc.diagnostics.slip[0], cc.diagnostics.slip[1])));
    expect(worst).toBeLessThan(0.002);
  });

  it('simultaneous atoms do not overwrite each other (walk + gaze + arm swing + reach)', () => {
    const base = makeCharacter();
    const both = makeCharacter();
    for (const c of [base, both]) c.setDesiredVelocity(v(0, 0, 1.3));
    both.lookAt(v(2, 1.6, 8));
    run(base, 3);
    run(both, 3);
    // Gaze does not touch legs or arm swing...
    expect(both.state.locomotion.stepsTaken).toBe(base.state.locomotion.stepsTaken);
    const ls = both.atom('armSwing') as unknown as { angles: number[] };
    const lb = base.atom('armSwing') as unknown as { angles: number[] };
    // (tiny coupling through balance feedback only)
    expect(Math.abs(ls.angles[0] - lb.angles[0])).toBeLessThan(0.01);
    // ...but does turn the head toward the target.
    const head = both.skeleton.req('head');
    const fwd = new Vec3(0, 0, 1).applyQuat(both.world.rotation[head]);
    const to = v(2, 1.6, 8).sub(both.world.position[head]).normalize();
    expect(fwd.dot(to)).toBeGreaterThan(0.9);
    // A reach suppresses arm swing for that arm only.
    both.reach('rightHand', v(-0.3, 1.2, both.state.root.position.z + 0.5));
    run(both, 1.5);
    expect(both.composer.stats.get('armSwing')!.suppressed).toBeGreaterThan(0.4);
    expect(both.composer.stats.get('armSwing')!.suppressed).toBeLessThan(0.6);
    expect(both.state.ikWeight.rightArm).toBeGreaterThan(0.99);
    expect(both.state.ikWeight.leftArm).toBe(0);
  });
});
