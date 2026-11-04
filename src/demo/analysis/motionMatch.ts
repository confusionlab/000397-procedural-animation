import { Quaternion, Vector3 } from 'three';
import type { HumanBoneName } from '../../engine/rig/semantics';
export const MATCH_LIMITS = { angleDegrees: 10, endpointMeters: 0.05, pelvisMeters: 0.03, cadenceRelative: 0.10, dutyAbsolute: 0.05, velocityAbsolute: 0.20, velocityRelative: 0.25 } as const;
export const MATCH_BONES = ['hips','spine','chest','upperChest','neck','head','leftUpperArm','leftLowerArm','leftHand','rightUpperArm','rightLowerArm','rightHand','leftUpperLeg','leftLowerLeg','leftFoot','leftToes','rightUpperLeg','rightLowerLeg','rightFoot','rightToes'] as const;
export type MatchBone = typeof MATCH_BONES[number];
export interface BodyPose { points: Record<MatchBone, number[]>; rotations: Record<MatchBone, number[]>; pelvis: number[]; }
export type MatchRegion = 'legs' | 'feet' | 'arms' | 'torso' | 'head' | 'pelvis';
export interface MatchCheck { region: MatchRegion; name: string; error: number; limit: number; unit: 'degrees' | 'meters'; }
export function readBodyPose(bones: ReadonlyMap<HumanBoneName, { getWorldPosition(v: Vector3): Vector3; getWorldQuaternion(q: Quaternion): Quaternion }>, root: Vector3): BodyPose {
  const points = {} as BodyPose['points'], rotations = {} as BodyPose['rotations'];
  const pelvis = bones.get('hips')!.getWorldPosition(new Vector3());
  for (const name of MATCH_BONES) {
    points[name] = bones.get(name)!.getWorldPosition(new Vector3()).sub(pelvis).toArray();
    rotations[name] = bones.get(name)!.getWorldQuaternion(new Quaternion()).toArray();
  }
  return { points, rotations, pelvis: pelvis.sub(root).toArray() };
}
export function compareBodyPose(actual: BodyPose, reference: BodyPose): MatchCheck[] {
  const checks: MatchCheck[] = [];
  const direction = (pose: BodyPose, a: MatchBone, b: MatchBone) => new Vector3().fromArray(pose.points[b]).sub(new Vector3().fromArray(pose.points[a]));
  const segment = (region: MatchRegion, a: MatchBone, b: MatchBone) => checks.push({ region, name: `${a}→${b}`, error: direction(actual,a,b).angleTo(direction(reference,a,b))*180/Math.PI, limit: MATCH_LIMITS.angleDegrees, unit:'degrees' });
  const point = (region: MatchRegion, name: MatchBone) => checks.push({ region, name, error:new Vector3().fromArray(actual.points[name]).distanceTo(new Vector3().fromArray(reference.points[name])), limit:MATCH_LIMITS.endpointMeters, unit:'meters' });
  const rotation = (region: MatchRegion, name: MatchBone) => checks.push({region,name:`${name} orientation`,error:new Quaternion().fromArray(actual.rotations[name]).normalize().angleTo(new Quaternion().fromArray(reference.rotations[name]).normalize())*180/Math.PI,limit:MATCH_LIMITS.angleDegrees,unit:'degrees'});
  for (const side of ['left','right'] as const) {
    segment('legs',`${side}UpperLeg`,`${side}LowerLeg`); segment('legs',`${side}LowerLeg`,`${side}Foot`);
    point('feet',`${side}Foot`); segment('feet',`${side}Foot`,`${side}Toes`);
    segment('arms',`${side}UpperArm`,`${side}LowerArm`); segment('arms',`${side}LowerArm`,`${side}Hand`); point('arms',`${side}Hand`);
  }
  segment('torso','hips','chest'); segment('torso','chest','neck'); rotation('torso','chest');
  point('head','head'); rotation('head','head');
  rotation('pelvis','hips'); checks.push({region:'pelvis',name:'pelvis path',error:new Vector3().fromArray(actual.pelvis).distanceTo(new Vector3().fromArray(reference.pelvis)),limit:MATCH_LIMITS.pelvisMeters,unit:'meters'});
  return checks;
}
export function summarizeChecks(frames: MatchCheck[][]) {
  const regions = {} as Record<MatchRegion, { match: number; meanDegrees: number; meanCentimeters: number; checks: number }>;
  for(const region of ['legs','feet','arms','torso','head','pelvis'] as const){
    const checks=frames.flat().filter(c=>c.region===region), angles=checks.filter(c=>c.unit==='degrees'), points=checks.filter(c=>c.unit==='meters');
    regions[region]={match:100*checks.filter(c=>c.error<=c.limit).length/checks.length,meanDegrees:angles.reduce((s,c)=>s+c.error,0)/Math.max(1,angles.length),meanCentimeters:100*points.reduce((s,c)=>s+c.error,0)/Math.max(1,points.length),checks:checks.length};
  }
  return regions;
}
