import { expect, it } from 'vitest';
import { Vector3 } from 'three';
import { referenceFrames, proceduralFrames } from './helpers/wholeBody';
import type { BodyPose } from '../src/demo/analysis/motionMatch';
function knee(pose: BodyPose, side:'left'|'right') {
  const hip=new Vector3().fromArray(pose.points[`${side}UpperLeg`]), joint=new Vector3().fromArray(pose.points[`${side}LowerLeg`]), foot=new Vector3().fromArray(pose.points[`${side}Foot`]);
  return (Math.PI-hip.sub(joint).angleTo(foot.sub(joint)))*180/Math.PI;
}
it.each(['walk','run']as const)('matches both %s knees on the identical human anatomy',async kind=>{
  const reference=await referenceFrames(kind),actual=await proceduralFrames(kind);
  for(const side of ['left','right']as const){
    const error=Math.sqrt(actual.frames.reduce((sum,frame,i)=>sum+(knee(frame,side)-knee(reference.frames[i],side))**2,0)/120);
    // Flexion combines two segment errors; the whole-body contract separately
    // enforces the fixed 10-degree direction limit on each segment.
    expect(error,`${kind} ${side} knee degrees`).toBeLessThan(12);
  }
});
