import { expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Vector3 } from 'three';
import type { SkinnedMesh } from 'three';
import { HumanSkin } from '../src/demo/character/HumanSkin';
import { ProceduralCharacter } from '../src/engine/Character';
import { sampleProcedural, sampleCapture, gaitMetrics, rmse } from './helpers/gaitSamples';

export async function humanFixture() {
  const data=readFileSync('public/models/human.glb');
  const gltf=await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
  return new HumanSkin(gltf.scene);
}
it('uses a real skinned human, preserving joint endpoints across both gaits',async()=>{
  const human=await humanFixture(), rig=human.createDriver(), character=new ProceduralCharacter(rig);
  let worstContact=0,worstEndpoint=0,bottom=0;
  for(const speed of [1.2,3.4,4.5,0]){
    character.setDesiredVelocity(speed);
    for(let i=0;i<360;i++){
      character.step();human.update(rig);worstContact=Math.max(worstContact,character.contactError);
      for(const [name,bone] of human.bones){const a=bone.getWorldPosition(new Vector3()),b=rig.bone(name).getWorldPosition(new Vector3());worstEndpoint=Math.max(worstEndpoint,a.distanceTo(b));}
      if(i%30===0)human.model.traverse(o=>{const mesh=o as SkinnedMesh;if(!mesh.isSkinnedMesh)return;mesh.skeleton.update();const a=mesh.geometry.attributes.position;for(let v=0;v<a.count;v++){const point=new Vector3().fromBufferAttribute(a,v);if(point.y>.2)continue;mesh.applyBoneTransform(v,point).applyMatrix4(mesh.matrixWorld);bottom=Math.min(bottom,point.y);}});
    }
  }
  expect(worstContact).toBeLessThan(.001);expect(worstEndpoint).toBeLessThan(1e-6);
  if(process.env.HUMAN_REPORT)writeFileSync(process.env.HUMAN_REPORT,JSON.stringify({worstContact,worstEndpoint,lowestSole:bottom},null,2));
  expect(bottom).toBeGreaterThan(-.015);
  human.dispose();
});
it.each(['walk','run'] as const)('measures the actual human proportions for %s',async kind=>{
  const human=await humanFixture(),character=new ProceduralCharacter(human.createDriver());
  const sample=sampleProcedural(character,kind==='walk'?1.2:3.4),capture=sampleCapture(kind,character.rig.legLength);
  const current=gaitMetrics(sample.rows,sample.frequency),reference=gaitMetrics(capture.rows,capture.frequency);
  const error=rmse(current.kneeCurve,reference.kneeCurve);
  if(process.env.HUMAN_METRICS)writeFileSync(`${process.env.HUMAN_METRICS}-${kind}.json`,JSON.stringify({current,reference,error},null,2));
  expect(error).toBeLessThan(kind==='walk'?12:18);human.dispose();
});

it('retargets captured walk and run onto the same skin with finite bones and a bounded loop seam',async()=>{
  const {WalkReference,parseCapture,CAPTURE_CYCLES}=await import('../src/demo/scene/WalkReference');
  const human=await humanFixture(),driver=await humanFixture(),character=new ProceduralCharacter(driver.createDriver());
  const captures={walk:parseCapture(readFileSync('public/reference/cmu-35-01.bvh','utf8'),character.rig.legLength),run:parseCapture(readFileSync('public/reference/cmu-35-17.bvh','utf8'),character.rig.legLength)};
  const reference=new WalkReference(human,captures);reference.display.visible=true;
  for(const kind of ['walk','run'] as const){
    character.gait.gait.run=kind==='run'?1:0;
    let minSole=0;const endpoints:Vector3[][]=[];
    for(const phase of [0,.1,.25,.5,.75,.99,0]){
      character.gait.phase=phase;reference.update(character);
      expect(reference.kind).toBe(kind);
      const joints=[...human.bones.values()].map(b=>b.getWorldPosition(new Vector3()));
      expect(joints.flatMap(v=>v.toArray()).every(Number.isFinite)).toBe(true);endpoints.push(joints);
      for(const side of ['left','right'] as const)minSole=Math.min(minSole,human.bones.get(`${side}Toes`)!.getWorldPosition(new Vector3()).y);
    }
    expect(minSole,kind).toBeGreaterThan(-.025);
    expect(endpoints[0][0].distanceTo(endpoints.at(-1)![0])).toBeLessThan(1e-6);
    const last=endpoints.at(-2)!;const first=endpoints[0];
    expect(Math.max(...first.map((p,i)=>p.distanceTo(last[i]))),`${kind}: loop seam ${CAPTURE_CYCLES[kind].duration}s`).toBeLessThan(.12);
  }
  reference.dispose();driver.dispose();
});
