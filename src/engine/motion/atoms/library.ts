import { Euler, Quaternion, Vector3 } from 'three';
import { clamp, damp, mix, smoothstep, smootherstep, Spring } from '../../math/scalar';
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

function limbGoal(output: MotionContribution, limb: Limb, position: Vector3, orientation: Quaternion, priority: number, hard: boolean): void {
  let pool = limbPools.get(output);
  if (!pool) { pool = []; limbPools.set(output, pool); }
  const index = output.limbs.length;
  const goal = pool[index] ?? (pool[index] = { limb, position, orientation, weight: 1, priority, hard });
  goal.limb = limb; goal.position = position; goal.orientation = orientation; goal.priority = priority; goal.hard = hard;
  output.limbs.push(goal);
}

export function createAtoms(): MotionAtom[] {
  const sway = new Spring(), lean = new Spring();
  const roll = new Quaternion(), pitchAxis = new Vector3(1, 0, 0);
  const rollOffset = new Vector3();
  const local = new Vector3(), gaze = new Vector3(), inverse = new Quaternion();
  let gazeYaw = 0, gazePitch = 0, gazeInfluence = 0;
  let supportHeight: number | null = null;
  return [
    new Atom('footContact', 'Foot contact', 'Roll the ankle around fixed heel/toe ground pivots; hard contact wins over free-limb IK.', ['legs'], 'CONTACT', PRIORITY.contact, true, (context, _dt, output) => {
      for (const side of ['left', 'right'] as const) {
        const foot = context.gait.feet[side];
        if (foot.contact) {
          // The ground pivot stays fixed while the ankle rolls over heel/toe.
          const stance = foot.phase / foot.duty;
          const activity = context.gait.gait.activity;
          const walkingPitch = -0.22 * (1 - smootherstep(stance / 0.16))
            + 0.42 * smootherstep((stance - 0.78) / 0.22);
          const runningPitch = 0.10 * smootherstep((stance - 0.25) / 0.75);
          const pitch = mix(walkingPitch, runningPitch, context.gait.gait.run) * activity;
          const toe = pitch > 0;
          const scale = context.rig.ankleHeight / 0.085;
          local.set(0, -context.rig.ankleHeight, (toe ? 0.175 : -0.065) * scale);
          foot.orientation.copy(foot.landingOrientation).multiply(roll.setFromAxisAngle(pitchAxis, pitch));
          foot.target.copy(local).applyQuaternion(foot.landingOrientation).add(foot.anchor);
          foot.target.sub(local.applyQuaternion(roll).applyQuaternion(foot.landingOrientation));
          limbGoal(output, `${side}Foot`, foot.target, foot.orientation, PRIORITY.contact, true);
        }
      }
    }),
    new Atom('swingFoot', 'Swing trajectory', 'Generate a quintic step trajectory with ground clearance from shared foot phase.', ['legs'], 'IK GOAL', PRIORITY.movement, true, (context, _dt, output) => {
      for (const side of ['left', 'right'] as const) {
        const foot = context.gait.feet[side];
        if (foot.contact) continue;
        const swing = foot.swing;
        const recovery = swing * smoothstep(swing / 0.12);
        const coast = mix(recovery, smootherstep(swing), smootherstep((swing - 0.80) / 0.20));
        const runningTravel = mix(smootherstep(swing ** 1.3), coast, 0.64);
        const extensionDelay = 1.08 + 0.55 * Math.exp(-(((swing - 0.78) / 0.18) ** 2));
        const amount = mix(smootherstep(swing ** extensionDelay), runningTravel, context.gait.gait.run);
        foot.target.lerpVectors(foot.start, foot.landing, amount);
        foot.target.y += context.gait.gait.clearance * Math.sin(Math.PI * foot.swing ** mix(0.65, 0.78, context.gait.gait.run)) ** 2;
        // Preserve dorsiflexion clearance during terminal running recovery.
        // This also prevents the opposite recovery leg from forcing a crouch.
        foot.target.y += context.gait.gait.run * context.rig.legLength * 0.06
          * Math.sin(Math.PI * swing) * smootherstep((swing - 0.70) / 0.20);
        foot.orientation.slerpQuaternions(foot.startOrientation, foot.landingOrientation, smootherstep(foot.swing / 0.55));
        const pitch = -0.22 * smootherstep((foot.swing - 0.65) / 0.35) * (1 - context.gait.gait.run);
        foot.orientation.multiply(roll.setFromAxisAngle(pitchAxis, pitch));
        // Meet the raised heel-strike ankle, rather than snapping up on contact.
        local.set(0, -context.rig.ankleHeight, -0.065 * context.rig.ankleHeight / 0.085);
        rollOffset.copy(local).sub(local.applyQuaternion(roll)).applyQuaternion(foot.landingOrientation);
        foot.target.add(rollOffset);
        limbGoal(output, `${side}Foot`, foot.target, foot.orientation, PRIORITY.movement, false);
      }
    }),
    new Atom('weightShift', 'Weight transfer', 'Transfer pelvis toward the supporting side with a damped response.', ['pelvis'], 'COM GOAL', PRIORITY.balance, true, (context, dt, output) => {
      const support = Math.sin((context.gait.phase - 0.10) * Math.PI * 2);
      const amount = sway.update(support * context.rig.hipWidth * 0.15 * context.gait.gait.activity, dt, context.parameters.stiffness, context.parameters.damping, context.parameters.mass / 18);
      const advance = context.rig.legLength * 0.035 * context.gait.gait.activity * (1 - context.gait.gait.run)
        * ((1 + Math.cos(context.gait.phase * Math.PI * 4)) * 0.5) ** 4;
      local.set(amount, 0, advance).applyQuaternion(context.gait.rotation);
      output.pelvis.copy(local);
    }, () => sway.reset()),
    new Atom('pelvisHeight', 'Pelvis support', 'Compute pelvis height from support-leg geometry and gravity-informed flight.', ['pelvis'], 'ROOT GOAL', PRIORITY.balance, true, (context, dt, output) => {
      const { gait, rig } = context;
      const neutralHeight = rig.hipHeight - (0.035 + gait.gait.run * 0.035) * (rig.legLength / 0.86);
      const hipDrop = -rig.rest.get('leftUpperLeg')!.position.y;
      const phase = (gait.phase % 0.5) * 2;
      const load = Math.exp(-(((phase - 0.15) / 0.13) ** 2));
      let height = neutralHeight + gait.gait.activity * (1 - gait.gait.run)
        * rig.legLength * (0.012 * Math.cos((phase - 0.52) * Math.PI * 2) - 0.012 * load);
      for (const side of ['left', 'right'] as const) {
        const foot = gait.feet[side];
        const advance = rig.legLength * 0.035 * gait.gait.activity * (1 - gait.gait.run)
          * ((1 + Math.cos(gait.phase * Math.PI * 4)) * 0.5) ** 4;
        local.set((side === 'left' ? 1 : -1) * rig.hipWidth * 0.5, 0, advance).applyQuaternion(gait.rotation).add(gait.position);
        const support = foot.target;
        const horizontal = Math.hypot(support.x - local.x, support.z - local.z);
        const reach = Math.sqrt(Math.max(0.01, (rig.legLength * 0.985) ** 2 - horizontal ** 2));
        const preparation = foot.contact ? 1 : smootherstep((foot.swing - 0.55) / 0.40);
        height = Math.min(height, mix(neutralHeight, support.y + reach + hipDrop, preparation));
      }
      if (!gait.feet.left.contact && !gait.feet.right.contact) {
        const progress = Math.min(gait.feet.left.swing, gait.feet.right.swing);
        const flightDuration = Math.max(0, 0.5 - gait.gait.duty) / gait.gait.frequency;
        const flightPhase = clamp(progress * (1 - gait.gait.duty) / Math.max(0.01, 0.5 - gait.gait.duty), 0, 1);
        height += 0.5 * context.parameters.gravity * flightDuration ** 2 * flightPhase * (1 - flightPhase);
      }
      supportHeight = supportHeight === null ? height : Math.min(height, supportHeight + dt * rig.legLength / 0.86);
      output.pelvis.y = supportHeight - rig.hipHeight;
    }, () => { supportHeight = null; }),
    new Atom('pelvisSway', 'Pelvis rotation', 'Couple pelvic yaw and roll to support transfer, independently of torso.', ['pelvis'], 'FK OFFSET', PRIORITY.secondary, true, (context, _dt, output) => {
      const wave = Math.sin(context.gait.phase * Math.PI * 2) * context.gait.gait.activity;
      joint(output, 'hips', 0, Math.cos(context.gait.phase * Math.PI * 2) * context.gait.gait.activity * 0.075 * context.parameters.pelvisSway, -wave * 0.045 * context.parameters.pelvisSway);
    }),
    new Atom('torsoRotation', 'Torso counter-rotation', 'Counter pelvic angular momentum with distributed spinal rotation.', ['torso'], 'FK OFFSET', PRIORITY.secondary, true, (context, _dt, output) => {
      const wave = Math.sin(context.gait.phase * Math.PI * 2) * context.gait.gait.activity * context.parameters.torsoRotation;
      joint(output, context.rig.bones.chest ? 'chest' : 'spine', 0, -Math.cos((context.gait.phase - 0.04) * Math.PI * 2) * context.gait.gait.activity * context.parameters.torsoRotation * 0.12, wave * 0.025);
    }),
    new Atom('armSwing', 'Reciprocal arm swing', 'Oppose the ipsilateral leg; interaction goals take precedence on that arm.', ['arms'], 'FK OFFSET', PRIORITY.secondary, true, (context, _dt, output) => {
      const activity = context.gait.gait.activity;
      const run = context.gait.gait.run;
      const amplitude = mix(0.12 + context.gait.velocity.length() * 0.015, 0.32 + Math.max(0, context.gait.velocity.length() - 3.1) * 0.015, run) * context.parameters.armSwing * mix(0.5, 1.25, context.style.energy) * mix(0.8, 1.35, context.style.exaggeration);
      for (const side of ['left', 'right'] as const) {
        const sign = side === 'left' ? 1 : -1;
        const swing = (mix(0.08, 0.46, run) * context.parameters.armSwing
          + Math.cos((context.gait.phase + run * 0.10) * Math.PI * 2) * sign * amplitude) * activity;
        joint(output, `${side}UpperArm`, swing, 0, sign * 0.065);
        joint(output, `${side}LowerArm`, -mix(0.42, 1.75, context.gait.gait.run) - Math.max(0, swing) * mix(0.45, 0.32, context.gait.gait.run), 0, 0);
        joint(output, `${side}Hand`, 0.03 * Math.sin((context.gait.phase - 0.10) * Math.PI * 2) * sign * activity, 0, sign * 0.025);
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
      const target = clamp(context.gait.velocity.length() * 0.025 + local.z * 0.018, -0.13, 0.22);
      const angle = lean.update(target, dt, context.parameters.stiffness, context.parameters.damping, context.parameters.mass / 18);
      joint(output, 'spine', angle, 0, 0, PRIORITY.movement);
    }, () => lean.reset()),
    new Atom('headStabilization', 'Head stabilization', 'Counter torso lean and gait-driven oscillation to keep the horizon readable.', ['head'], 'FK OFFSET', PRIORITY.secondary, true, (context, _dt, output) => {
      const weight = context.parameters.headStability;
      joint(output, 'head', -context.gait.velocity.length() * 0.02 * weight, Math.sin(context.gait.phase * Math.PI * 2) * 0.04 * context.gait.gait.activity * weight, 0);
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
