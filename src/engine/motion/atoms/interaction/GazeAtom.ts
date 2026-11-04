import { Vec3 } from '../../../math/Vec3';
import { DEG, angleDelta, clamp } from '../../../math/scalar';
import { Spring } from '../../../math/Spring';
import { noise1 } from '../../../math/noise';
import type { MotionContext } from '../../../state/MotionContext';
import type { ContributionBuffer } from '../../composition/Contribution';
import { Priority } from '../../composition/Priority';
import { MotionAtom } from '../MotionAtom';

const _eye = new Vec3();
const _dir = new Vec3();
const _pt = new Vec3();
const _d2 = new Vec3();

/**
 * Gaze targeting with a physiological eye–head–torso cascade: the eyes
 * reach the target first (fast spring), the head follows more slowly and
 * the torso contributes a lagging fraction. Each level aims at its own
 * smoothed yaw/pitch, expressed relative to the body, and is solved as a
 * task-space orientation goal distributed over the corresponding chain.
 */
export class GazeAtom extends MotionAtom {
  readonly id = 'gaze';
  readonly label = 'Gaze targeting';
  readonly category = 'interaction' as const;
  readonly description = 'Eyes → head → torso look-at cascade with participation weights and lag.';
  readonly regions = ['eyes', 'head', 'neck', 'spine'] as const;
  readonly produces = ['orientation', 'claim'] as const;
  readonly priority = Priority.Primary;
  override readonly uses = ['intent.lookTarget'];
  private readonly eyeYaw = new Spring(0, 7, 1);
  private readonly eyePitch = new Spring(0, 7, 1);
  private readonly headYaw = new Spring(0, 1.5, 1);
  private readonly headPitch = new Spring(0, 1.5, 1);
  private readonly torsoYaw = new Spring(0, 0.7, 1);
  private eyes: number[] = [];
  private headChain: number[] = [];
  private headShares: number[] = [];
  private torsoChain: number[] = [];
  private torsoShares: number[] = [];
  private head = -1;
  private engaged = 0;
  private lastYaw = 0;
  private lastPitch = 0;
  private seed = 0;
  private readonly one = [1];
  private eyeChains: number[][] = [];

  constructor() {
    super();
    this.defineParams([
      { key: 'head', label: 'Head participation', min: 0, max: 1, step: 0.05, default: 0.85 },
      { key: 'torso', label: 'Torso participation', min: 0, max: 1, step: 0.05, default: 0.35 },
      { key: 'eyes', label: 'Eye participation', min: 0, max: 1, step: 0.05, default: 1 },
      { key: 'headSpeed', label: 'Head speed (Hz)', min: 0.3, max: 5, step: 0.1, default: 1.5 },
      { key: 'maxYaw', label: 'Max yaw (deg)', min: 30, max: 150, step: 1, default: 110 },
    ]);
  }

  override initialize(ctx: MotionContext): void {
    const s = ctx.skeleton;
    this.head = s.req('head');
    this.eyes = [s.index('leftEye'), s.index('rightEye')].filter((i) => i >= 0);
    this.eyeChains = this.eyes.map((e) => [e]);
    this.headChain = [s.index('neck'), this.head].filter((i) => i >= 0);
    this.headShares = this.headChain.length === 2 ? [0.42, 0.58] : [1];
    this.torsoChain = [s.index('spine'), s.index('chest'), s.index('upperChest')].filter((i) => i >= 0);
    this.torsoShares = this.torsoChain.map((_, i) => 1 + i * 0.2);
    this.seed = ctx.seed * 31 + 11;
  }

  evaluate(ctx: MotionContext, dt: number, out: ContributionBuffer): void {
    const w = ctx.lastWorld;
    const root = ctx.state.root;
    const target = ctx.intent.lookTarget;
    const hasTarget = target !== null;
    this.engaged += ((hasTarget ? 1 : 0) - this.engaged) * Math.min(1, dt * 4);

    // Eye origin: midpoint of the eyes (or a point in front of the head joint).
    if (this.eyes.length === 2) _eye.addVectors(w.position[this.eyes[0]], w.position[this.eyes[1]]).scale(0.5);
    else _eye.set(0, 0.08, 0.08).applyQuat(w.rotation[this.head]).add(w.position[this.head]);

    let yaw: number, pitch: number, dist: number;
    if (hasTarget) {
      _dir.subVectors(target!, _eye);
      dist = Math.max(0.2, _dir.length());
      _dir.rotateY(-root.yaw);
      yaw = Math.atan2(_dir.x, _dir.z);
      pitch = Math.atan2(_dir.y, Math.hypot(_dir.x, _dir.z));
    } else {
      // Ambient gaze: ahead along the path, slightly down while moving, with
      // slow wandering glances.
      const t = ctx.time;
      yaw = noise1(t * 0.17, this.seed) * 12 * DEG;
      pitch = -6 * DEG * Math.min(1, root.speed) + noise1(t * 0.21, this.seed + 1) * 4 * DEG;
      dist = 4;
    }
    const maxYaw = this.params.maxYaw * DEG;
    yaw = clamp(yaw, -maxYaw, maxYaw);
    pitch = clamp(pitch, -60 * DEG, 50 * DEG);
    if (Math.abs(angleDelta(this.lastYaw, yaw)) + Math.abs(pitch - this.lastPitch) > 25 * DEG) ctx.state.gazeShift++;
    this.lastYaw = yaw;
    this.lastPitch = pitch;

    this.headYaw.frequency = this.headPitch.frequency = this.params.headSpeed;
    this.torsoYaw.frequency = this.params.headSpeed * 0.45;
    const ey = this.eyeYaw.update(yaw, dt), ep = this.eyePitch.update(pitch, dt);
    const hy = this.headYaw.update(yaw, dt), hp = this.headPitch.update(pitch, dt);
    const ty = this.torsoYaw.update(yaw * this.params.torso, dt);
    const g = this.engaged;

    // Torso: horizontal facing direction.
    if (this.torsoChain.length > 0 && this.params.torso > 0 && g > 1e-3) {
      _dir.set(Math.sin(root.yaw + ty), 0, Math.cos(root.yaw + ty));
      out.orientDirection(this.torsoChain, this.torsoShares, _dir, g, this.priority, false);
    }
    // Head: aims along its smoothed yaw/pitch, kept level.
    const headW = this.params.head * (0.25 + 0.75 * g);
    _dir.set(Math.sin(hy) * Math.cos(hp), Math.sin(hp), Math.cos(hy) * Math.cos(hp)).rotateY(root.yaw);
    out.orientDirection(this.headChain, this.headShares, _dir, headW, this.priority + 1, true);
    if (hasTarget) out.claim('head', g * this.params.head, this.priority);
    // Eyes converge on the (smoothed) fixation point.
    if (this.eyes.length > 0 && this.params.eyes > 0) {
      _pt.set(Math.sin(ey) * Math.cos(ep), Math.sin(ep), Math.cos(ey) * Math.cos(ep)).rotateY(root.yaw).scale(dist).add(_eye);
      for (let i = 0; i < this.eyes.length; i++) {
        _d2.subVectors(_pt, w.position[this.eyes[i]]);
        out.orientDirection(this.eyeChains[i], this.one, _d2, this.params.eyes, this.priority + 2, false);
      }
    }
    this.activity = Math.max(g, 0.2);
  }
}
