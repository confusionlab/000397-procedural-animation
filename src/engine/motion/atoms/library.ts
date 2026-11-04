import { Euler, Quaternion, Vector3 } from 'three';
import { clamp, damp, smootherstep, Spring } from '../../math/scalar';
import { gaitRotation, gaitPath } from '../profiles';
import { PRIORITY } from '../types';
import type { JointGoal, LimbGoal, MotionAtom, MotionContext, MotionContribution, Region } from '../types';
import type { Limb } from '../../rig/RigAdapter';
import type { HumanBoneName } from '../../rig/semantics';

type Generator = (context: MotionContext, dt: number, output: MotionContribution) => void;
const euler = new Euler();
const jointPools = new WeakMap<MotionContribution, JointGoal[]>();
const limbPools = new WeakMap<MotionContribution, LimbGoal[]>();

class Atom implements MotionAtom {
  enabled = true;
  weight = 1;
  readonly contribution: MotionContribution = { joints: [], limbs: [], pelvis: new Vector3(), pelvisWeight: 1 };
  constructor(
    readonly id: string, readonly label: string, readonly responsibility: string,
    readonly regions: readonly Region[], readonly output: string, readonly priority: number,
    readonly coordinated: boolean, private readonly generate: Generator,
    private readonly onReset: () => void = () => {},
  ) {}
  initialize(_context: MotionContext): void { this.reset(); }
  evaluate(context: MotionContext, dt: number): MotionContribution {
    this.contribution.joints.length = 0;
    this.contribution.limbs.length = 0;
    this.contribution.pelvis.set(0, 0, 0);
    this.generate(context, dt, this.contribution);
    return this.contribution;
  }
  reset(): void { this.onReset(); }
}

function joint(output: MotionContribution, bone: HumanBoneName, x: number, y: number, z: number, priority: number = PRIORITY.secondary, weight = 1, mode: 'additive' | 'preference' = 'additive'): void {
  let pool = jointPools.get(output);
  if (!pool) { pool = []; jointPools.set(output, pool); }
  const index = output.joints.length;
  const goal = pool[index] ?? (pool[index] = { bone, rotation: new Quaternion(), weight, priority, mode });
  goal.bone = bone; goal.weight = weight; goal.priority = priority; goal.mode = mode;
  goal.rotation.setFromEuler(euler.set(x, y, z, 'YXZ'));
  output.joints.push(goal);
}

function profileJoint(output: MotionContribution, context: MotionContext, bone: HumanBoneName, weight: number, rotation: Quaternion, identity: Quaternion): void {
  gaitRotation(bone, context.gait.phase, context.gait.gait.run, rotation);
  rotation.slerp(identity, 1 - clamp(weight * context.gait.gait.activity, 0, 2));
  joint(output, bone, 0, 0, 0);
  output.joints[output.joints.length - 1].rotation.copy(rotation);
}

function limbGoal(output: MotionContribution, limb: Limb, position: Vector3, orientation: Quaternion, priority: number, hard: boolean, pole?: Vector3): void {
  let pool = limbPools.get(output);
  if (!pool) { pool = []; limbPools.set(output, pool); }
  const index = output.limbs.length;
  const goal = pool[index] ?? (pool[index] = { limb, position, orientation, weight: 1, priority, hard });
  goal.limb = limb; goal.position = position; goal.orientation = orientation; goal.priority = priority; goal.hard = hard; goal.pole = pole;
  output.limbs.push(goal);
}

export function createAtoms(): MotionAtom[] {
  const lean = new Spring();
  const calibrated = new Quaternion(), identity = new Quaternion();
  const roll = new Quaternion(), landingRoll = new Quaternion();
  const rollOffset = new Vector3();
  const soleCorner = new Vector3();
  const curveStart = new Vector3(), curveEnd = new Vector3(), residual = new Vector3();
  const poles = { left: new Vector3(), right: new Vector3() };
  const pole = (context: MotionContext, side: 'left'|'right'): Vector3 => {
    gaitPath(`${side}LowerLegPath`, context.gait.phase, context.gait.feet[side].contact ? context.gait.gait.run : context.gait.feet[side].swingRun, poles[side]);
    return poles[side].multiplyScalar(context.rig.legLength).applyQuaternion(context.gait.rotation).add(context.gait.position);
  };
  const local = new Vector3(), gaze = new Vector3(), inverse = new Quaternion();
  let gazeYaw = 0, gazePitch = 0, gazeInfluence = 0;
  let supportHeight: number | null = null;
  return [
    new Atom('footContact', 'Foot contact', 'Roll the ankle around fixed heel/toe ground pivots; hard contact wins over free-limb IK.', ['legs'], 'CONTACT', PRIORITY.contact, true, (context, _dt, output) => {
      for (const side of ['left', 'right'] as const) {
        const foot = context.gait.feet[side];
        if (foot.contact) {
          // The ground pivot stays fixed while the ankle rolls over heel/toe.
          gaitRotation(`${side}Foot`, context.gait.phase, context.gait.gait.run, roll, true);
          roll.slerp(identity,1-context.gait.gait.activity);
          euler.setFromQuaternion(roll,'YXZ');
          const pitch = euler.x;
          const toe = pitch > 0;
          const scale = context.rig.ankleHeight / 0.085;
          const geometry = context.rig.footGeometry;
          local.set(0, -(geometry?.sole ?? context.rig.ankleHeight), geometry ? (toe ? geometry.toe : geometry.heel) : (toe ? 0.175 : -0.065) * scale);
          foot.pivot.copy(local);
          foot.orientation.copy(foot.landingOrientation).multiply(roll);
          foot.target.copy(local).applyQuaternion(foot.landingOrientation).add(foot.anchor);
          foot.target.sub(local.applyQuaternion(roll).applyQuaternion(foot.landingOrientation));
          limbGoal(output, `${side}Foot`, foot.target, foot.orientation, PRIORITY.contact, true, pole(context, side));
        }
      }
    }),
    new Atom('swingFoot', 'Swing trajectory', 'Generate a quintic step trajectory with ground clearance from shared foot phase.', ['legs'], 'IK GOAL', PRIORITY.movement, true, (context, _dt, output) => {
      for (const side of ['left', 'right'] as const) {
        const foot = context.gait.feet[side];
        if (foot.contact) continue;
        const swing = foot.swing;
        gaitPath(`${side}FootPath`, context.gait.phase, foot.swingRun, residual);
        const offset = side === 'left' ? 0 : 0.5;
        gaitPath(`${side}FootPath`, foot.duty + offset, foot.swingRun, curveStart);
        gaitPath(`${side}FootPath`, 1 + offset, foot.swingRun, curveEnd);
        residual.sub(local.lerpVectors(curveStart, curveEnd, swing));
        const energy=(0.105+foot.swingRun*0.15+context.style.energy*0.025)/(0.105+foot.swingRun*0.15+0.65*0.025);
        residual.y*=energy*(0.8+context.style.exaggeration*0.5)/1.025;
        residual.multiplyScalar(foot.swingActivity);
        foot.target.lerpVectors(foot.start, foot.landing, swing);
        foot.target.add(residual.multiplyScalar(context.rig.legLength).applyQuaternion(context.gait.rotation));
        gaitRotation(`${side}Foot`, offset, foot.swingRun, landingRoll, true);
        landingRoll.slerp(identity,1-foot.swingActivity);
        euler.setFromQuaternion(landingRoll,'YXZ');
        const endpointGeometry=context.rig.footGeometry;
        const endpointToe=euler.x>0;
        local.set(0,-(endpointGeometry?.sole??context.rig.ankleHeight), endpointGeometry?(endpointToe?endpointGeometry.toe:endpointGeometry.heel):(endpointToe?0.175:-0.065)*context.rig.ankleHeight/0.085);
        rollOffset.copy(local).sub(local.applyQuaternion(landingRoll)).applyQuaternion(foot.landingOrientation);
        foot.target.addScaledVector(rollOffset,smootherstep(swing));
        gaitRotation(`${side}Foot`, context.gait.phase, foot.swingRun, roll, true);
        roll.slerp(identity,1-foot.swingActivity).premultiply(context.gait.rotation);
        foot.orientation.slerpQuaternions(foot.startOrientation, roll, smootherstep(swing / 0.18));
        const geometry = context.rig.footGeometry;
        const sole = geometry?.sole ?? context.rig.ankleHeight;
        const heel = geometry?.heel ?? -0.065 * context.rig.ankleHeight / 0.085;
        const toe = geometry?.toe ?? 0.175 * context.rig.ankleHeight / 0.085;
        for(const x of [-0.06,0.06]) for(const z of [heel,toe]) {
          soleCorner.set(x * context.rig.ankleHeight / 0.085,-sole,z).applyQuaternion(foot.orientation);
          foot.target.y=Math.max(foot.target.y,-soleCorner.y+0.002);
        }
        limbGoal(output, `${side}Foot`, foot.target, foot.orientation, PRIORITY.movement, false, pole(context, side));
      }
    }),
    new Atom('weightShift', 'Weight transfer', 'Transfer pelvis toward the supporting side with a damped response.', ['pelvis'], 'COM GOAL', PRIORITY.balance, true, (context, dt, output) => {
      gaitPath('pelvis', context.gait.phase, context.gait.gait.run, local).multiplyScalar(context.rig.legLength * context.gait.gait.activity);
      local.y=0;local.applyQuaternion(context.gait.rotation);
      output.pelvis.copy(local);
      void dt;
    }),
    new Atom('pelvisHeight', 'Pelvis support', 'Compute pelvis height from support-leg geometry and gravity-informed flight.', ['pelvis'], 'ROOT GOAL', PRIORITY.balance, true, (context, dt, output) => {
      const { gait, rig } = context;
      gaitPath('pelvis', gait.phase, gait.gait.run, rollOffset);
      const neutralHeight = rig.hipHeight + rollOffset.y * rig.legLength * gait.gait.activity;
      let height = neutralHeight;
      supportHeight = supportHeight === null ? height : Math.min(height, supportHeight + dt * rig.legLength / 0.86);
      output.pelvis.y = supportHeight - rig.hipHeight;
    }, () => { supportHeight = null; }),
    new Atom('pelvisSway', 'Pelvis rotation', 'Couple pelvic yaw and roll to support transfer, independently of torso.', ['pelvis'], 'FK OFFSET', PRIORITY.secondary, true, (context, _dt, output) => {
      profileJoint(output, context, 'hips', context.parameters.pelvisSway, calibrated, identity);
    }),
    new Atom('torsoRotation', 'Torso counter-rotation', 'Distribute calibrated recoil, twist and lean through the spine.', ['torso'], 'FK OFFSET', PRIORITY.secondary, true, (context, _dt, output) => {
      for (const bone of ['spine','chest','upperChest'] as const) {
        if (context.rig.bones[bone]) profileJoint(output, context, bone, context.parameters.torsoRotation, calibrated, identity);
      }
    }),
    new Atom('armSwing', 'Reciprocal arm swing', 'Coordinate shoulder rotation, elbow flexion and wrist follow-through.', ['arms'], 'FK OFFSET', PRIORITY.secondary, true, (context, _dt, output) => {
      for (const side of ['left','right'] as const) for(const part of ['Shoulder','UpperArm','LowerArm','Hand'] as const) {
        const bone = `${side}${part}` as const;
        if(context.rig.bones[bone]) profileJoint(output, context, bone, context.parameters.armSwing, calibrated, identity);
      }
    }),
    new Atom('legSwingFK', 'Leg swing FK', 'Generate a phase-coordinated free-leg posture so FK and task-space stepping share the same intent.', ['legs'], 'FK POSTURE', PRIORITY.movement + 1, true, (context, _dt, output) => {
      for (const side of ['left', 'right'] as const) {
        const foot = context.gait.feet[side];
        const activity = context.gait.gait.activity;
        const travel = Math.min(context.rig.legLength * 0.8, context.gait.velocity.length() * foot.duty / context.gait.gait.frequency);
        const progress = foot.contact ? 1 - 2 * foot.phase / foot.duty : 2 * smootherstep(foot.swing) - 1;
        const flexion = 0.12 + (foot.contact ? 0 : Math.sin(Math.PI * foot.swing) ** 2 * (0.75 + context.gait.gait.run * 0.6)) * activity;
        const hip = -Math.atan2(travel * 0.5 * progress, context.rig.legLength * 0.9) - flexion * 0.5;
        joint(output, `${side}UpperLeg`, hip, 0, 0, PRIORITY.movement + 1, 1, 'preference');
        joint(output, `${side}LowerLeg`, flexion, 0, 0, PRIORITY.movement + 1, 1, 'preference');
      }
    }),
    new Atom('upright', 'Upright posture', 'Maintain a relaxed neutral spine and prevent permanently locked knees in FK.', ['torso', 'legs'], 'POSTURE', PRIORITY.movement, false, (context, _dt, output) => {
      joint(output, 'spine', (context.style.relaxation - context.style.confidence) * 0.055, 0, 0, PRIORITY.movement);
      for (const side of ['left', 'right'] as const) {
        joint(output, `${side}UpperLeg`, -0.06, 0, 0, PRIORITY.movement);
        joint(output, `${side}LowerLeg`, 0.12, 0, 0, PRIORITY.movement);
      }
    }),
    new Atom('inertia', 'Inertial lean', 'Spring-damped response to acceleration and speed; mass alters response.', ['torso'], 'SPRING', PRIORITY.movement, true, (context, dt, output) => {
      local.copy(context.gait.acceleration).applyQuaternion(inverse.copy(context.gait.rotation).invert());
      const target = clamp((1-context.gait.gait.activity) * context.gait.velocity.length() * 0.025 + local.z * 0.018, -0.13, 0.22);
      const angle = lean.update(target, dt, context.parameters.stiffness, context.parameters.damping, context.parameters.mass / 18);
      joint(output, 'spine', angle, 0, 0, PRIORITY.movement);
    }, () => lean.reset()),
    new Atom('headStabilization', 'Head stabilization', 'Counter torso lean and gait-driven oscillation to keep the horizon readable.', ['head'], 'FK OFFSET', PRIORITY.secondary, true, (context, _dt, output) => {
      for(const bone of ['neck','head'] as const) if(context.rig.bones[bone]) profileJoint(output, context, bone, context.parameters.headStability, calibrated, identity);
    }),
    new Atom('breathing', 'Breathing', 'Continuous low-amplitude chest expansion and shoulder response.', ['torso'], 'ADDITIVE', PRIORITY.decorative, false, (context, _dt, output) => {
      const breath = Math.sin(context.time * (1.35 + context.gait.velocity.length() * 0.22));
      joint(output, context.rig.bones.chest ? 'chest' : 'spine', breath * 0.012, 0, 0, PRIORITY.decorative);
      output.pelvis.y = breath * 0.0015;
    }),
    new Atom('idleSway', 'Idle micro-motion', 'Small deterministic multi-frequency postural motion, suppressed during locomotion.', ['pelvis', 'torso'], 'ADDITIVE', PRIORITY.decorative, false, (context, _dt, output) => {
      const idle = 1 - context.gait.gait.activity;
      local.set(Math.sin(context.time * 0.61) * 0.004, 0, Math.sin(context.time * 0.43) * 0.003).multiplyScalar(idle).applyQuaternion(context.gait.rotation);
      output.pelvis.copy(local);
      joint(output, 'spine', 0, Math.sin(context.time * 0.37) * 0.012 * idle, Math.sin(context.time * 0.61) * 0.008 * idle, PRIORITY.decorative);
    }),
    new Atom('balance', 'Support correction', 'Apply a bounded COM correction from the previous support estimate.', ['pelvis'], 'COM GOAL', PRIORITY.balance, true, (context, _dt, output) => {
      output.pelvis.copy(context.balanceOffset).multiplyScalar(context.parameters.balance);
    }),
    new Atom('gaze', 'Gaze tracking', 'Distribute target orientation between head and torso with anatomical limits.', ['head', 'torso'], 'PREFERENCE', PRIORITY.movement, false, (context, dt, output) => {
      gazeInfluence = damp(gazeInfluence, context.gaze ? 1 : 0, 8, dt);
      if (context.gaze) {
        context.rig.bone('head').getWorldPosition(gaze);
        gaze.subVectors(context.gaze, gaze).applyQuaternion(inverse.copy(context.gait.rotation).invert());
        gazeYaw = damp(gazeYaw, clamp(Math.atan2(gaze.x, gaze.z), -1.15, 1.15), 8, dt);
        gazePitch = damp(gazePitch, clamp(-Math.atan2(gaze.y, Math.hypot(gaze.x, gaze.z)), -0.6, 0.6), 8, dt);
      }
      joint(output, 'head', gazePitch, gazeYaw, 0, PRIORITY.movement, context.parameters.gazeHead * gazeInfluence, 'preference');
      joint(output, context.rig.bones.chest ? 'chest' : 'spine', gazePitch * 0.3, gazeYaw * 0.4, 0, PRIORITY.movement, context.parameters.gazeTorso * gazeInfluence, 'preference');
    }, () => { gazeYaw = 0; gazePitch = 0; gazeInfluence = 0; }),
    new Atom('footRoll', 'Swing foot roll', 'Procedural toe clearance and heel preparation. Stance anchors remain authoritative.', ['legs'], 'ORIENTATION', PRIORITY.secondary, true, (context, _dt, output) => {
      for (const side of ['left', 'right'] as const) {
        const foot = context.gait.feet[side];
        if (!foot.contact) joint(output, `${side}Foot`, Math.sin(foot.swing * Math.PI) * 0.06, 0, 0);
      }
    }),
  ];
}
