import { Quaternion, Vector3 } from 'three';
import data from './calibratedProfiles.json';
import type { HumanBoneName } from '../rig/semantics';
type Curve = number[][];
const profiles = data as unknown as Record<'walk'|'run', { curves: Record<string,Curve> }>;
const walkRotation = new Quaternion(), runRotation = new Quaternion();
const basisCache = Array.from({length:12},()=>({phase:NaN, values:new Float64Array(9)}));
let basisCursor=0;
function basis(phase:number):Float64Array {
  const existing=basisCache.find(entry=>entry.phase===phase);if(existing)return existing.values;
  const entry=basisCache[basisCursor++%basisCache.length];entry.phase=phase;entry.values[0]=1;
  for(let k=1;k<=4;k++){const angle=phase*Math.PI*2*k;entry.values[2*k-1]=Math.cos(angle);entry.values[2*k]=Math.sin(angle);}
  return entry.values;
}
function value(curve: Curve, component: number, phase: number): number {
  const coefficients=curve[component],wave=basis(phase);let result=0;
  for(let i=0;i<9;i++)result+=coefficients[i]*wave[i];return result;
}
function quaternion(curve: Curve, phase: number, output: Quaternion): Quaternion {return output.set(value(curve,0,phase),value(curve,1,phase),value(curve,2,phase),value(curve,3,phase)).normalize();}
export function gaitRotation(name: HumanBoneName, phase: number, run: number, output: Quaternion, world=false): Quaternion {
  const key=`${name}${world?'World':''}Quaternion`;
  quaternion(profiles.walk.curves[key],phase,walkRotation);quaternion(profiles.run.curves[key],phase,runRotation);
  return output.slerpQuaternions(walkRotation,runRotation,run);
}
export function gaitPath(name: string, phase: number, run: number, output: Vector3): Vector3 {
  const a=profiles.walk.curves[name], b=profiles.run.curves[name];
  return output.set(value(a,0,phase)*(1-run)+value(b,0,phase)*run,value(a,1,phase)*(1-run)+value(b,1,phase)*run,value(a,2,phase)*(1-run)+value(b,2,phase)*run);
}
export function gaitAnchor(side: 'left'|'right', run: number, duty: number, stride: number, output: Vector3): Vector3 {
  const a=data.walk.anchors[side],b=data.run.anchors[side];
  return output.set(a[0]*(1-run)+b[0]*run,0,a[2]*(1-run)+b[2]*run+stride*duty*0.5);
}
