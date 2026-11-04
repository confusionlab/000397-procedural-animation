import { Vec3 } from '../math/Vec3';
import type { HumanBoneName } from './HumanoidBones';
import { HumanoidSkeleton } from './Skeleton';

export interface MannequinOptions {
  /** Standing height in meters. */
  height?: number;
  massKg?: number;
  /** Proportion tweaks (multipliers around 1). */
  legScale?: number;
  armScale?: number;
  shoulderScale?: number;
  hipScale?: number;
  includeFingers?: boolean;
}

/**
 * Generates rest-pose joint positions for a procedural mannequin with
 * anthropometric segment ratios (after Drillis & Contini / Winter), in a
 * VRM-style T-pose: facing +Z, palms down.
 */
export function mannequinRestPositions(opts: MannequinOptions = {}): Partial<Record<HumanBoneName, Vec3>> {
  const H = opts.height ?? 1.75;
  const ls = opts.legScale ?? 1;
  const as = opts.armScale ?? 1;
  const ss = opts.shoulderScale ?? 1;
  const hs = opts.hipScale ?? 1;
  const p: Partial<Record<HumanBoneName, Vec3>> = {};
  const set = (n: HumanBoneName, x: number, y: number, z: number) => (p[n] = new Vec3(x, y, z));

  const ankleY = 0.043 * H;
  const kneeY = ankleY + 0.246 * H * ls;
  const hipJointY = kneeY + 0.245 * H * ls;
  const lift = hipJointY - 0.53 * H; // torso rides on top of the legs
  const hipX = 0.05 * H * hs;

  set('hips', 0, hipJointY + 0.03 * H, 0);
  set('spine', 0, 0.615 * H + lift, -0.006 * H);
  set('chest', 0, 0.685 * H + lift, -0.004 * H);
  set('upperChest', 0, 0.75 * H + lift, -0.004 * H);
  set('neck', 0, 0.825 * H + lift, 0.0);
  set('head', 0, 0.88 * H + lift, 0.008 * H);
  set('leftEye', 0.019 * H, 0.935 * H + lift, 0.05 * H);
  set('rightEye', -0.019 * H, 0.935 * H + lift, 0.05 * H);
  set('jaw', 0, 0.9 * H + lift, 0.02 * H);

  for (const s of [1, -1]) {
    const side = s > 0 ? 'left' : 'right';
    const n = (x: string) => `${side}${x}` as HumanBoneName;
    set(n('UpperLeg'), s * hipX, hipJointY, 0);
    set(n('LowerLeg'), s * hipX * 0.98, kneeY, 0.004 * H);
    set(n('Foot'), s * hipX * 0.96, ankleY, -0.004 * H);
    set(n('Toes'), s * hipX * 1.0, 0.012 * H, -0.004 * H + 0.075 * H);

    const shoulderY = 0.808 * H + lift;
    const ux = 0.112 * H * ss;
    set(n('Shoulder'), s * 0.012 * H, shoulderY - 0.006 * H, -0.004 * H);
    set(n('UpperArm'), s * ux, shoulderY, -0.008 * H);
    const ex = ux + 0.186 * H * as;
    set(n('LowerArm'), s * ex, shoulderY, -0.012 * H);
    const wx = ex + 0.146 * H * as;
    set(n('Hand'), s * wx, shoulderY, -0.01 * H);

    if (opts.includeFingers !== false) {
      const knuckleX = wx + 0.052 * H * as;
      const segs = [0.026, 0.017, 0.013];
      const fingers: [string, number, number][] = [
        ['Index', 0.013, 1.0],
        ['Middle', 0.004, 1.06],
        ['Ring', -0.005, 0.98],
        ['Little', -0.013, 0.8],
      ];
      for (const [f, zOff, len] of fingers) {
        let x = knuckleX - (f === 'Little' ? 0.004 * H : 0);
        const z = -0.01 * H + zOff * H;
        const y = shoulderY - 0.002 * H;
        set(n(`${f}Proximal`), s * x, y, z);
        x += segs[0] * H * len * as;
        set(n(`${f}Intermediate`), s * x, y, z);
        x += segs[1] * H * len * as;
        set(n(`${f}Distal`), s * x, y, z);
      }
      // Thumb runs diagonally forward from the base of the palm.
      const tb = new Vec3(s * (wx + 0.012 * H), shoulderY - 0.006 * H, -0.01 * H + 0.014 * H);
      set(n('ThumbMetacarpal'), tb.x, tb.y, tb.z);
      const dir = new Vec3(s * 0.7, -0.15, 0.7).normalize();
      const t1 = tb.clone().addScaled(dir, 0.022 * H * as);
      set(n('ThumbProximal'), t1.x, t1.y, t1.z);
      const t2 = t1.clone().addScaled(dir, 0.019 * H * as);
      set(n('ThumbDistal'), t2.x, t2.y, t2.z);
    }
  }
  return p;
}

export function createMannequinSkeleton(opts: MannequinOptions = {}): HumanoidSkeleton {
  const H = opts.height ?? 1.75;
  return HumanoidSkeleton.fromRestPositions(mannequinRestPositions(opts), {
    height: H,
    massKg: opts.massKg ?? 70,
    foot: {
      ankleHeight: 0.043 * H,
      heelBack: 0.038 * H,
      ballForward: 0.075 * H,
      toeForward: 0.112 * H,
      halfWidth: 0.029 * H,
    },
  });
}
