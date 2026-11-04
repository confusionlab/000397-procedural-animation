import { Quaternion, Vector3 } from 'three';
import type { LimbChain } from '../rig/RigAdapter';
import { clamp } from '../math/scalar';

export interface TwoBoneSolution { joint: Vector3; end: Vector3; reached: boolean; flexion: number; }
const direction = new Vector3(), bend = new Vector3(), fallback = new Vector3();

export function solveTwoBone(
  origin: Vector3, target: Vector3, pole: Vector3, upperLength: number, lowerLength: number,
  minFlexion = 0.035, maxFlexion = 2.65,
  result: TwoBoneSolution = { joint: new Vector3(), end: new Vector3(), reached: false, flexion: 0 },
): TwoBoneSolution {
  if (!(upperLength > 0 && lowerLength > 0)) throw new Error('IK segment lengths must be positive');
  direction.subVectors(target, origin);
  const requestedDistance = direction.length();
  if (requestedDistance < 1e-8) direction.set(0, -1, 0); else direction.multiplyScalar(1 / requestedDistance);
  const distanceForAngle = (angle: number): number => Math.sqrt(Math.max(1e-12, upperLength ** 2 + lowerLength ** 2 + 2 * upperLength * lowerLength * Math.cos(angle)));
  const distance = clamp(requestedDistance, distanceForAngle(maxFlexion), distanceForAngle(minFlexion));
  const along = (upperLength ** 2 - lowerLength ** 2 + distance ** 2) / (2 * distance);
  const height = Math.sqrt(Math.max(0, upperLength ** 2 - along ** 2));
  bend.subVectors(pole, origin).addScaledVector(direction, -bend.dot(direction));
  if (bend.lengthSq() < 1e-10) {
    fallback.set(Math.abs(direction.y) < 0.9 ? 0 : 1, Math.abs(direction.y) < 0.9 ? 1 : 0, 0);
    bend.copy(fallback).addScaledVector(direction, -fallback.dot(direction));
  }
  bend.normalize();
  result.joint.copy(origin).addScaledVector(direction, along).addScaledVector(bend, height);
  result.end.copy(origin).addScaledVector(direction, distance);
  result.reached = Math.abs(requestedDistance - distance) < 1e-5;
  result.flexion = Math.acos(clamp((distance ** 2 - upperLength ** 2 - lowerLength ** 2) / (2 * upperLength * lowerLength), -1, 1));
  return result;
}

const origin = new Vector3(), currentJoint = new Vector3(), currentEnd = new Vector3();
const fromDirection = new Vector3(), toDirection = new Vector3();
const worldRotation = new Quaternion(), parentRotation = new Quaternion(), correction = new Quaternion();
const upperFK = new Quaternion(), lowerFK = new Quaternion(), endFK = new Quaternion();
const solution: TwoBoneSolution = { joint: new Vector3(), end: new Vector3(), reached: false, flexion: 0 };

export function applyTwoBoneIK(chain: LimbChain, target: Vector3, pole: Vector3, influence: number, orientation?: Quaternion): TwoBoneSolution {
  const weight = clamp(influence, 0, 1);
  upperFK.copy(chain.upper.quaternion); lowerFK.copy(chain.lower.quaternion); endFK.copy(chain.end.quaternion);
  chain.upper.getWorldPosition(origin);
  solveTwoBone(origin, target, pole, chain.upperLength, chain.lowerLength, chain.minFlexion, chain.maxFlexion, solution);
  chain.lower.getWorldPosition(currentJoint);
  fromDirection.subVectors(currentJoint, origin).normalize();
  toDirection.subVectors(solution.joint, origin).normalize();
  correction.setFromUnitVectors(fromDirection, toDirection);
  chain.upper.getWorldQuaternion(worldRotation).premultiply(correction);
  chain.upper.parent!.getWorldQuaternion(parentRotation).invert();
  chain.upper.quaternion.copy(parentRotation.multiply(worldRotation));
  chain.upper.updateWorldMatrix(false, true);
  chain.lower.getWorldPosition(currentJoint);
  chain.end.getWorldPosition(currentEnd);
  fromDirection.subVectors(currentEnd, currentJoint).normalize();
  toDirection.subVectors(solution.end, currentJoint).normalize();
  correction.setFromUnitVectors(fromDirection, toDirection);
  chain.lower.getWorldQuaternion(worldRotation).premultiply(correction);
  chain.lower.parent!.getWorldQuaternion(parentRotation).invert();
  chain.lower.quaternion.copy(parentRotation.multiply(worldRotation));
  chain.lower.updateWorldMatrix(false, true);
  if (orientation) {
    chain.end.parent!.getWorldQuaternion(parentRotation).invert();
    chain.end.quaternion.copy(parentRotation.multiply(orientation));
  }
  chain.upper.quaternion.slerp(upperFK, 1 - weight);
  chain.lower.quaternion.slerp(lowerFK, 1 - weight);
  chain.end.quaternion.slerp(endFK, 1 - weight);
  chain.upper.updateWorldMatrix(false, true);
  return solution;
}
