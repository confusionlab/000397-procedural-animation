import { Quat } from '../../../math/Quat';
import { Vec3 } from '../../../math/Vec3';
import { clamp } from '../../../math/scalar';
import { Spring } from '../../../math/Spring';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

const _v = new Vec3();
const _iq = new Quat();

/**
 * Follow-through of distal segments: hands lag behind forearm motion and the
 * head nods slightly against vertical acceleration. Each is a spring-damper
 * driven by the measured acceleration of its parent from the previous tick.
 */
export class FollowThroughAtom extends MotionAtom {
  readonly id = 'followThrough';
  readonly label = 'Follow-through';
  readonly category = 'secondary' as const;
  readonly description = 'Lagging hands and head nod from parent accelerations (spring-damped).';
  readonly regions = ['leftHand', 'rightHand', 'head'] as const;
  readonly produces = ['joint'] as const;
  readonly priority = Priority.Style + 30;
  private hands: { bone: number; forearm: number; side: number; prev: Vec3; vel: Vec3; spring: Spring; init: boolean }[] = [];
  private head = -1;
  private readonly nod = new Spring(0, 2.5, 0.45);

  constructor() {
    super();
    this.defineParams([
      { key: 'hands', label: 'Hand lag gain', min: 0, max: 3, step: 0.05, default: 1 },
      { key: 'head', label: 'Head nod gain', min: 0, max: 3, step: 0.05, default: 1 },
    ]);
  }

  override initialize(ctx: MotionContext): void {
    const s = ctx.skeleton;
    this.head = s.req('head');
    this.hands = [
      { bone: s.req('leftHand'), forearm: s.req('leftLowerArm'), side: 1, prev: new Vec3(), vel: new Vec3(), spring: new Spring(0, 3, 0.45), init: false },
      { bone: s.req('rightHand'), forearm: s.req('rightLowerArm'), side: -1, prev: new Vec3(), vel: new Vec3(), spring: new Spring(0, 3, 0.45), init: false },
    ];
  }

  evaluate(ctx: MotionContext, dt: number, out: ContributionBuffer): void {
    const w = ctx.lastWorld;
    const loose = ctx.params.secondaryGain;
    let act = 0;
    for (const h of this.hands) {
      const p = w.position[h.bone];
      if (!h.init) {
        h.prev.copy(p);
        h.vel.set(0, 0, 0);
        h.init = true;
      }
      _v.subVectors(p, h.prev).scale(1 / dt);
      const ax = (_v.x - h.vel.x) / dt, ay = (_v.y - h.vel.y) / dt, az = (_v.z - h.vel.z) / dt;
      h.vel.copy(_v);
      h.prev.copy(p);
      // Acceleration in the forearm frame; palm-normal component flexes the wrist.
      _v.set(ax, ay, az).applyQuat(_iq.copy(w.rotation[h.forearm]).invert());
      h.spring.frequency = 3 / Math.sqrt(loose);
      const target = clamp(-_v.y * 0.0025 * this.params.hands * loose, -0.2, 0.2);
      const flex = h.spring.update(target, dt);
      out.rotateAxis(h.bone, Vec3.Z, flex * h.side, 1, this.priority);
      act = Math.max(act, Math.abs(flex) / 0.1);
    }
    const ay = ctx.state.body.pelvisAcceleration.y;
    const n = this.nod.update(clamp(ay * 0.003 * this.params.head * loose, -0.12, 0.12), dt);
    out.rotateAxis(this.head, Vec3.X, n, 1, this.priority);
    this.activity = clamp(act, 0, 1);
  }
}
