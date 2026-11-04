import { Quat } from '../../../math/Quat';
import { Vec3 } from '../../../math/Vec3';
import { DEG, clamp01, lerp } from '../../../math/scalar';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

const _q = new Quat();

interface FingerJoint {
  bone: number;
  axis: Vec3;
  /** Angle at full curl (rad). */
  max: number;
  /** Relative curl of this finger (little finger curls more when relaxed). */
  cascade: number;
  side: 'leftHand' | 'rightHand';
}

/**
 * Hand posture: relaxed finger curl cascade (index least, little finger
 * most), tightening toward a loose fist when running and to a grip when an
 * interaction requests it via shared grip state. Curl axes are derived from
 * each rig's finger geometry, so it works for arbitrary finger layouts.
 */
export class HandPoseAtom extends MotionAtom {
  readonly id = 'handPose';
  readonly label = 'Hand pose';
  readonly category = 'secondary' as const;
  readonly description = 'Relaxed finger curl cascade, running fist, interaction grip.';
  readonly regions = ['leftHand', 'rightHand'] as const;
  readonly produces = ['joint'] as const;
  readonly priority = Priority.Primary + 70;
  override readonly uses = ['state.grip'];
  private joints: FingerJoint[] = [];

  constructor() {
    super();
    this.defineParams([{ key: 'curl', label: 'Curl bias', min: -0.5, max: 0.8, step: 0.05, default: 0 }]);
  }

  override initialize(ctx: MotionContext): void {
    const s = ctx.skeleton;
    this.joints = [];
    for (const b of s.bones) {
      if (b.region !== 'leftHand' && b.region !== 'rightHand') continue;
      const side = b.region;
      const palm = new Vec3(0, -1, 0);
      // Bone direction from its first child or its own offset.
      const child = s.bones.find((c) => c.parent === b.index);
      const dir = (child ? child.restOffset.clone() : b.restOffset.clone()).normalize();
      const axis = new Vec3().crossVectors(dir, palm).normalize();
      const thumb = b.name.includes('Thumb');
      const seg = b.name.endsWith('Proximal') ? 0 : b.name.endsWith('Intermediate') ? 1 : b.name.endsWith('Distal') ? 2 : 0;
      const finger = b.name.replace(/^(left|right)/, '');
      const cascade = finger.startsWith('Index') ? 0.8 : finger.startsWith('Middle') ? 1 : finger.startsWith('Ring') ? 1.12 : finger.startsWith('Little') ? 1.25 : 0.7;
      const max = thumb ? [35, 30, 35][b.name.endsWith('Metacarpal') ? 0 : seg] * DEG : [80, 95, 70][seg] * DEG;
      this.joints.push({ bone: b.index, axis, max, cascade, side });
    }
  }

  evaluate(ctx: MotionContext, _dt: number, out: ContributionBuffer): void {
    const r = ctx.state.locomotion.runBlend;
    const base = clamp01(ctx.params.handCurl + this.params.curl + 0.3 * r);
    const grip = ctx.state.grip;
    for (const j of this.joints) {
      const c = lerp(base * 0.55, 1, grip[j.side]) * j.cascade;
      _q.setAxisAngle(j.axis, clamp01(c) * j.max);
      out.poseTarget(j.bone, _q, 1, this.priority);
    }
    this.activity = base;
  }
}
