import { Quat } from '../math/Quat';
import { Vec3 } from '../math/Vec3';
import { clamp } from '../math/scalar';

/**
 * Analytic two-bone IK (law of cosines) with pole-vector guidance and soft
 * extension near full reach.
 *
 * Geometry is solved in world space. Bone orientations are built from the
 * canonical rest frames: each bone maps (restDir, restHinge) -> (newDir,
 * newHinge). Because both bones share the hinge axis, the mid joint's local
 * rotation is a pure hinge rotation, i.e. the knee/elbow cannot twist or
 * hyperextend as a side effect of the solve.
 */
export interface TwoBoneGeometry {
  /** Rest direction of the upper bone (unit, canonical frame). */
  restDirUpper: Vec3;
  /** Rest direction of the lower bone. */
  restDirLower: Vec3;
  /** Hinge axis in the canonical frame; positive rotation = flexion. */
  restHinge: Vec3;
  upperLength: number;
  lowerLength: number;
  /** Maximum flexion of the mid joint (radians). */
  maxFlexion: number;
  /** Minimum flexion of the mid joint (radians) — prevents locking straight. */
  minFlexion: number;
  /** Fraction of full reach where soft extension begins (0.9 .. 1). */
  softStart: number;
}

export interface TwoBoneInput {
  root: Readonly<Vec3>;
  target: Readonly<Vec3>;
  /** Direction toward which the mid joint should bend (world). */
  pole: Readonly<Vec3>;
}

export interface TwoBoneResult {
  upperWorld: Quat;
  lowerWorld: Quat;
  midPosition: Vec3;
  endPosition: Vec3;
  /** Distance between the requested target and the reached end point. */
  error: number;
  /** Requested distance / full reach. */
  reachRatio: number;
  flexion: number;
}

export function createTwoBoneResult(): TwoBoneResult {
  return {
    upperWorld: new Quat(),
    lowerWorld: new Quat(),
    midPosition: new Vec3(),
    endPosition: new Vec3(),
    error: 0,
    reachRatio: 0,
    flexion: 0,
  };
}

const _t = new Vec3();
const _dir = new Vec3();
const _perp = new Vec3();
const _hinge = new Vec3();
const _u1 = new Vec3();
const _u2 = new Vec3();
const _restHingeU = new Vec3();
const _restHingeL = new Vec3();

/** Soft-limited reach distance (Dill-style exponential approach). */
export function softReach(d: number, full: number, softStart: number): number {
  const ds = full * softStart;
  if (d <= ds || full - ds < 1e-9) return d;
  const span = full - ds;
  return ds + span * (1 - Math.exp(-(d - ds) / span));
}

export function solveTwoBone(geo: TwoBoneGeometry, input: TwoBoneInput, out: TwoBoneResult): TwoBoneResult {
  const l1 = geo.upperLength;
  const l2 = geo.lowerLength;
  const full = l1 + l2;
  _t.subVectors(input.target, input.root);
  let dist = _t.length();
  out.reachRatio = dist / full;

  // Direction to target; robust when the target coincides with the root.
  if (dist < 1e-6) _dir.copy(input.pole).normalize(Vec3.Y);
  else _dir.copy(_t).scale(1 / dist);

  // Reach limits from the flexion range.
  const maxReach = Math.sqrt(Math.max(0, l1 * l1 + l2 * l2 + 2 * l1 * l2 * Math.cos(geo.minFlexion)));
  const minReach = Math.sqrt(Math.max(0, l1 * l1 + l2 * l2 + 2 * l1 * l2 * Math.cos(geo.maxFlexion)));
  let d = softReach(dist, maxReach, geo.softStart);
  d = clamp(d, Math.max(minReach, 1e-4), maxReach);

  // Pole component perpendicular to the reach direction.
  _perp.copy(input.pole).projectOnPlane(_dir);
  if (_perp.lengthSq() < 1e-10) {
    // Pole parallel to reach direction: pick any stable perpendicular.
    _perp.crossVectors(_dir, Math.abs(_dir.y) < 0.9 ? Vec3.Y : Vec3.Z);
  }
  _perp.normalize();

  const cosA = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  out.midPosition.copy(input.root).addScaled(_dir, l1 * cosA).addScaled(_perp, l1 * sinA);
  out.endPosition.copy(input.root).addScaled(_dir, d);
  out.error = out.endPosition.distanceTo(input.target);
  const cosK = clamp((l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2), -1, 1);
  out.flexion = Math.PI - Math.acos(cosK);

  _u1.subVectors(out.midPosition, input.root).normalize();
  _u2.subVectors(out.endPosition, out.midPosition).normalize();
  _hinge.crossVectors(_perp, _dir).normalize();

  _restHingeU.copy(geo.restHinge);
  _restHingeL.copy(geo.restHinge);
  out.upperWorld.setFromFramePair(geo.restDirUpper, _restHingeU, _u1, _hinge);
  out.lowerWorld.setFromFramePair(geo.restDirLower, _restHingeL, _u2, _hinge);
  return out;
}
