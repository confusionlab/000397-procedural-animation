import { expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { Quaternion, Vector3 } from 'three';
import { referenceFrames, proceduralFrames, compareWholeBody } from './helpers/wholeBody';
import { MATCH_LIMITS, compareBodyPose } from '../src/demo/analysis/motionMatch';

it('passes the fixed 90% whole-body contract for walk and jog, including extra capture intervals', async () => {
  const baseline=JSON.parse(readFileSync('tests/fixtures/whole-body-baseline.json','utf8'));
  const results:Record<string,unknown>={};
  for(const kind of ['walk','run']as const){
    const reference=await referenceFrames(kind),actual=await proceduralFrames(kind),heldOut=await referenceFrames(kind,true);
    const fit=compareWholeBody(actual,reference),extra=compareWholeBody(actual,heldOut);
    expect(fit.match,`${kind} whole-body match`).toBeGreaterThanOrEqual(90);
    for(const [region,score]of Object.entries(fit.regions))expect(score.match,`${kind} ${region}`).toBeGreaterThanOrEqual(90);
    expect(fit.flow.match,`${kind} motion flow`).toBeGreaterThanOrEqual(90);
    expect(extra.match,`${kind} extra capture interval`).toBeGreaterThanOrEqual(90);
    expect(fit.match-baseline[kind].match).toBeGreaterThan(20);
    results[kind]={...fit,baseline:baseline[kind],heldOut:{...extra,phases:heldOut.frames.length,fullCycle:kind==='walk'},referenceStride:reference.stride,frequency:actual.frequency};
    if(process.env.CALIBRATION_EXPORT)writeFileSync(`${process.env.CALIBRATION_EXPORT}-${kind}.json`,JSON.stringify(reference));
  }
  if(process.env.WHOLE_BODY_REPORT)writeFileSync(process.env.WHOLE_BODY_REPORT,JSON.stringify({
    baselineCommit:baseline.commit,limits:MATCH_LIMITS,
    score:'Equal-weight average of pass percentages for legs, feet, arms, torso, head, pelvis, timing and endpoint velocities. Not a probability or literal motion identity.',
    alignment:'Same human mesh, fixed stride phase, linear travel removed while preserving root sway. Cadence compared at equal travel speed; no time warping or per-joint phase fitting.',
    calibration:'Four-harmonic analytic phase functions fitted to CMU35/01 1.20–2.32s and CMU35/17 0.283333–1.033333s. Contacts, swing boundary correction and IK remain generated.',
    extraIntervals:'Walk 0.083333–1.203333s; jog 1.033333–1.370833s (55/120 phases, partial next cycle). Same performer, not independent subjects.',
    results,
  },null,2)+'\n');
});

it('counts a visibly wrong head and foot as failures instead of hiding them in the average',async()=>{
  expect(MATCH_LIMITS.angleDegrees).toBe(10);expect(MATCH_LIMITS.endpointMeters).toBe(.05);expect(MATCH_LIMITS.pelvisMeters).toBe(.03);
  const {frames}=await referenceFrames('walk'),reference=frames[30],wrong=structuredClone(reference);
  wrong.points.leftFoot[2]+=.2;
  wrong.rotations.head=new Quaternion().fromArray(wrong.rotations.head).multiply(new Quaternion().setFromAxisAngle(new Vector3(0,1,0),Math.PI/3)).toArray();
  const checks=compareBodyPose(wrong,reference);
  expect(checks.find(c=>c.name==='leftFoot')!.error).toBeGreaterThan(MATCH_LIMITS.endpointMeters);
  expect(checks.find(c=>c.name==='head orientation')!.error).toBeGreaterThan(MATCH_LIMITS.angleDegrees);
  expect(compareBodyPose(reference,reference).every(c=>c.error<1e-3)).toBe(true);
});
