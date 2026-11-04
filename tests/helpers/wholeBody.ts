import { readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Euler, Quaternion, Vector3 } from 'three';
import { HumanSkin } from '../../src/demo/character/HumanSkin';
import { ProceduralCharacter } from '../../src/engine/Character';
import { CAPTURE_CYCLES, WalkReference, parseCapture } from '../../src/demo/scene/WalkReference';
import { MATCH_LIMITS, compareBodyPose, readBodyPose, summarizeChecks } from '../../src/demo/analysis/motionMatch';
import type { BodyPose } from '../../src/demo/analysis/motionMatch';
import type { HumanBoneName } from '../../src/engine/rig/semantics';
export async function loadHuman(){const b=readFileSync('public/models/human.glb');const g=await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');return new HumanSkin(g.scene);}
export async function referenceFrames(kind:'walk'|'run', heldOut=false) {
 const human=await loadHuman(), neutral=await loadHuman(), character=new ProceduralCharacter(neutral.createDriver());
 const rest=new Map([...neutral.bones].map(([n,b])=>[n,b.getWorldQuaternion(new Quaternion()).invert()]));
 const captures={walk:parseCapture(readFileSync('public/reference/cmu-35-01.bvh','utf8'),character.rig.legLength),run:parseCapture(readFileSync('public/reference/cmu-35-17.bvh','utf8'),character.rig.legLength)};
 const cycles={walk:{...CAPTURE_CYCLES.walk},run:{...CAPTURE_CYCLES.run}};
 if(heldOut)cycles[kind].start=kind==='walk'?0.083333:1.033333;
 const sampleCount=heldOut&&kind==='run'?55:120;
 const reference=new WalkReference(human,captures,cycles);character.gait.position.set(0,0,0);character.gait.gait.run=kind==='run'?1:0;
 const frames:BodyPose[]=[], calibration:Record<string,number[]>[]=[];
 for(let i=0;i<sampleCount;i++){
  character.gait.phase=i/120;reference.update(character);frames.push(readBodyPose(human.bones,reference.alignmentRoot));
  const world=new Map([...human.bones].map(([n,b])=>[n,b.getWorldQuaternion(new Quaternion()).multiply(rest.get(n)!)]));
  const row:Record<string,number[]>={pelvis:frames.at(-1)!.pelvis.map((v,j)=>(v-neutral.bones.get('hips')!.getWorldPosition(new Vector3()).getComponent(j))/character.rig.legLength)};
  for(const [n,q]of world){const parent=character.rig.bone(n).parent!.name as HumanBoneName;const local=q.clone().premultiply(world.get(parent)?.clone().invert()??new Quaternion());const e=new Euler().setFromQuaternion(local,'YXZ');row[n]=[e.x,e.y,e.z];row[`${n}Quaternion`]=local.toArray();if(n.endsWith('Foot'))row[`${n}WorldQuaternion`]=q.toArray();}
  for(const side of ['left','right']as const)for(const part of ['Foot','LowerLeg']as const){const n=`${side}${part}`as const;row[`${n}Path`]=frames.at(-1)!.points[n].map((v,j)=>(v+frames.at(-1)!.pelvis[j])/character.rig.legLength);}
  calibration.push(row);
 }
 const capture=captures[kind],cycle=cycles[kind];capture.mixer.setTime(cycle.start);capture.root.updateMatrixWorld(true);const start=capture.root.getWorldPosition(new Vector3());const available=Math.min(cycle.duration,capture.duration-cycle.start-1/120);capture.mixer.setTime(cycle.start+available);capture.root.updateMatrixWorld(true);const stride=capture.root.getWorldPosition(new Vector3()).sub(start).setY(0).length()*capture.scale*cycle.duration/available;
 reference.dispose();neutral.dispose();return{frames,calibration,frequency:1/cycle.duration,stride,legLength:character.rig.legLength};
}
export async function proceduralFrames(kind:'walk'|'run',create=(human:HumanSkin)=>new ProceduralCharacter(human.createDriver())){
 const human=await loadHuman(),character=create(human);character.setDesiredVelocity(kind==='walk'?1.2:3.4);const rows:{phase:number;pose:BodyPose;contacts:boolean[]}[]=[];
 for(let i=0;i<1200;i++){character.step();if(i<480)continue;human.update(character.rig);rows.push({phase:character.gait.phase%1,pose:readBodyPose(human.bones,character.gait.position),contacts:[character.gait.feet.left.contact,character.gait.feet.right.contact]});}
 const frames=Array.from({length:120},(_,i)=>rows.reduce((a,b)=>Math.abs(a.phase-i/120)<Math.abs(b.phase-i/120)?a:b).pose);
 const contacts=Array.from({length:120},(_,i)=>rows.reduce((a,b)=>Math.abs(a.phase-i/120)<Math.abs(b.phase-i/120)?a:b).contacts);
 const result={frames,contacts,frequency:character.gait.gait.frequency,duty:character.gait.gait.duty,speed:character.gait.velocity.length()};human.dispose();return result;
}
export function compareWholeBody(actual:Awaited<ReturnType<typeof proceduralFrames>>,reference:Awaited<ReturnType<typeof referenceFrames>>){
 const regions=summarizeChecks(actual.frames.slice(0,reference.frames.length).map((p,i)=>compareBodyPose(p,reference.frames[i])));
 const expectedFrequency=actual.speed/reference.stride,frequencyError=Math.abs(actual.frequency/expectedFrequency-1);
 const referenceDuty=reference.frequency<1?0.60:0.216;
 let contactMatches=0;for(let i=0;i<reference.frames.length;i++)for(let side=0;side<2;side++)if(actual.contacts[i][side]===((i/120+side*.5)%1<referenceDuty))contactMatches++;
 const timing={match:100*((frequencyError<=MATCH_LIMITS.cadenceRelative?1:0)+(Math.abs(actual.duty-referenceDuty)<=MATCH_LIMITS.dutyAbsolute?1:0)+contactMatches/(reference.frames.length*2))/3,frequencyError,contactMatch:100*contactMatches/(reference.frames.length*2),expectedFrequency};
 let flowMatches=0,flowTotal=0,velocityError=0;
 for(let i=2;i<reference.frames.length-2;i++)for(const name of ['head','leftHand','rightHand','leftFoot','rightFoot']as const){
   const velocity=(frames:BodyPose[],frequency:number)=>new Vector3().fromArray(frames[i+2].points[name]).add(new Vector3().fromArray(frames[i+2].pelvis)).sub(new Vector3().fromArray(frames[i-2].points[name])).sub(new Vector3().fromArray(frames[i-2].pelvis)).multiplyScalar(30*frequency);
   const a=velocity(actual.frames,actual.frequency),r=velocity(reference.frames,expectedFrequency),error=a.distanceTo(r);
   if(error<=MATCH_LIMITS.velocityAbsolute+MATCH_LIMITS.velocityRelative*r.length())flowMatches++;flowTotal++;velocityError+=error;
 }
 const flow={match:100*flowMatches/flowTotal,meanVelocityError:velocityError/flowTotal,checks:flowTotal};
 const match=(Object.values(regions).reduce((s,r)=>s+r.match,0)+timing.match+flow.match)/8;
 return{match,regions,timing,flow};
}
