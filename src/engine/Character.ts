import { Quaternion, Vector3 } from 'three';
import { createCanonicalRig } from './rig/canonical';
import { LIMBS } from './rig/RigAdapter';
import type { Limb, RigAdapter } from './rig/RigAdapter';
import type { HumanBoneName } from './rig/semantics';
import { LocomotionCoordinator } from './locomotion/LocomotionCoordinator';
import { DEFAULT_PARAMETERS, DEFAULT_STYLE } from './motion/parameters';
import type { MotionParameters, Style } from './motion/parameters';
import type { MotionAtom, MotionContext } from './motion/types';
import { createAtoms } from './motion/atoms/library';
import { Composer } from './motion/composition/Composer';
import { Interactions } from './motion/behaviors/Interactions';
import { BalanceModel } from './physics/Balance';
import { applyTwoBoneIK } from './ik/twoBone';
import { clamp, damp, smoothstep } from './math/scalar';

export interface LimbState {
  requested: number; influence: number; target: Vector3; acquiring: boolean;
  error: number; flexion: number; pole: Vector3;
}
interface Snapshot { position: Vector3; rotations: Map<HumanBoneName, Quaternion>; hips: Vector3; rotation: Quaternion; }
const FIXED_STEP = 1 / 120;

export class ProceduralCharacter {
  readonly style: Style = { ...DEFAULT_STYLE };
  readonly parameters: MotionParameters = { ...DEFAULT_PARAMETERS };
  readonly gait: LocomotionCoordinator;
  readonly composer = new Composer();
  readonly balance = new BalanceModel();
  readonly interactions = new Interactions();
  readonly atoms: MotionAtom[];
  readonly limbs: Record<Limb, LimbState>;
  readonly gazeTarget = new Vector3(1.5, 1.6, 2.5);
  gazeEnabled = false;
  time = 0;
  ticks = 0;
  contactError = 0;
  private accumulator = 0;
  private readonly context: MotionContext;
  private readonly previous: Snapshot;
  private readonly current: Snapshot;
  private readonly scratch = new Vector3();
  private readonly orientation = new Quaternion();
  private readonly contactOffset = new Vector3();
  private readonly correctionVector = new Vector3();
  private renderApplied = false;
  private reachHeightOffset = 0;

  constructor(readonly rig: RigAdapter = createCanonicalRig()) {
    this.gait = new LocomotionCoordinator(rig, this.style, this.parameters);
    this.atoms = [...createAtoms(), this.interactions];
    const limb = (requested: number): LimbState => ({ requested, influence: requested, target: new Vector3(), acquiring: true, error: 0, flexion: 0, pole: new Vector3() });
    this.limbs = { leftHand: limb(0), rightHand: limb(0), leftFoot: limb(1), rightFoot: limb(1) };
    this.context = { rig, gait: this.gait, style: this.style, parameters: this.parameters, gaze: null, balanceOffset: this.balance.correction, time: 0 };
    const snapshot = (): Snapshot => ({ position: new Vector3(), rotations: new Map([...rig.rest.keys()].map(name => [name, new Quaternion()])), hips: new Vector3(), rotation: new Quaternion() });
    this.previous = snapshot(); this.current = snapshot();
    for (const atom of this.atoms) atom.initialize(this.context);
    this.capture(this.current); this.capture(this.previous);
    this.step();
  }

  setDesiredVelocity(speed: number): void { if (Number.isFinite(speed)) this.gait.desiredSpeed = clamp(speed, 0, 4.5); }
  setMovementDirection(direction: Vector3 | number): void {
    if (typeof direction === 'number') { if (Number.isFinite(direction)) this.gait.desiredHeading = direction; }
    else if (direction.lengthSq() > 1e-8) this.gait.desiredHeading = Math.atan2(direction.x, direction.z);
  }
  setStyle(style: Partial<Style>): void {
    for (const key of Object.keys(style) as (keyof Style)[]) {
      const value = style[key]; if (value !== undefined && Number.isFinite(value)) this.style[key] = clamp(value, 0, 1);
    }
  }
  lookAt(target: Vector3 | null): void { this.gazeEnabled = target !== null; if (target) this.gazeTarget.copy(target); }
  setIKWeight(limb: Limb, weight: number): void {
    if (!Number.isFinite(weight)) return;
    this.limbs[limb].requested = clamp(weight, 0, 1);
    if (limb.endsWith('Hand')) {
      if (weight > 0 && !this.interactions.active[limb]) {
        this.interactions.targets[limb].set(limb === 'leftHand' ? 0.42 : -0.42, 1.25, 0.4).applyQuaternion(this.gait.rotation).add(this.gait.position);
      }
      this.interactions.active[limb] = weight > 0;
    }
  }
  setIKTarget(limb: Limb, target: Vector3): void { this.interactions.targets[limb].copy(target); this.interactions.active[limb] = true; }
  setAtomWeight(id: string, weight: number): void { const atom = this.atoms.find(atom => atom.id === id); if (atom && Number.isFinite(weight)) atom.weight = clamp(weight, 0, 1); }
  setAtomEnabled(id: string, enabled: boolean): void { const atom = this.atoms.find(atom => atom.id === id); if (atom) atom.enabled = enabled; }

  update(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    this.restore();
    this.accumulator += Math.min(dt, 0.25);
    while (this.accumulator + 1e-10 >= FIXED_STEP) { this.step(); this.accumulator -= FIXED_STEP; }
  }

  step(): void {
    this.restore();
    this.copySnapshot(this.current, this.previous);
    this.time += FIXED_STEP; this.ticks++;
    this.context.time = this.time;
    this.context.gaze = this.gazeEnabled ? this.gazeTarget : null;
    this.gait.update(FIXED_STEP, this.style, this.parameters);
    this.composer.evaluate(this.atoms, this.context, FIXED_STEP);
    this.rig.resetPose();
    this.rig.motionRoot.position.copy(this.gait.position);
    this.rig.motionRoot.quaternion.copy(this.gait.rotation);
    this.scratch.copy(this.composer.pelvis).applyQuaternion(this.orientation.copy(this.gait.rotation).invert());
    this.rig.bone('hips').position.add(this.scratch);
    for (const [name, rotation] of this.composer.joints) this.rig.bones[name]?.quaternion.multiply(rotation);
    this.rig.updateWorld();
    this.enforceContactReach();
    this.contactError = 0;
    for (const limb of LIMBS) this.solveLimb(limb);
    this.rig.updateWorld();
    this.balance.update(this.rig, this.gait, FIXED_STEP, this.parameters.gravity);
    this.capture(this.current);
  }

  interpolate(): void {
    const alpha = clamp(this.accumulator / FIXED_STEP, 0, 1);
    this.rig.motionRoot.position.lerpVectors(this.previous.position, this.current.position, alpha);
    this.rig.motionRoot.quaternion.slerpQuaternions(this.previous.rotation, this.current.rotation, alpha);
    this.rig.bone('hips').position.lerpVectors(this.previous.hips, this.current.hips, alpha);
    for (const [name, rotation] of this.current.rotations) this.rig.bone(name).quaternion.slerpQuaternions(this.previous.rotations.get(name)!, rotation, alpha);
    this.rig.updateWorld();
    this.renderApplied = true;
  }

  private enforceContactReach(): void {
    // Recover from reach-driven compression at a bounded speed, rather than
    // dropping the correction as soon as a swing target moves back into range.
    this.reachHeightOffset = Math.min(0, this.reachHeightOffset + FIXED_STEP * this.rig.legLength / 0.86);
    this.rig.bone('hips').position.y += this.reachHeightOffset;
    this.contactOffset.multiplyScalar(Math.exp(-5 * FIXED_STEP));
    this.correctionVector.copy(this.contactOffset).applyQuaternion(this.orientation.copy(this.gait.rotation).invert());
    this.rig.bone('hips').position.add(this.correctionVector);
    this.rig.updateWorld();
    for (let iteration = 0; iteration < 4; iteration++) {
      for (const limb of ['leftFoot', 'rightFoot'] as const) {
        const goal = this.composer.limbs.get(limb);
        if (!goal?.hard) continue;
        const chain = this.rig.chains[limb];
        chain.upper.getWorldPosition(this.scratch);
        this.correctionVector.subVectors(goal.position, this.scratch); this.correctionVector.y = 0;
        const distance = this.correctionVector.length();
        const radius = (chain.upperLength + chain.lowerLength) * 0.78;
        if (distance <= radius) continue;
        this.correctionVector.multiplyScalar((distance - radius) / distance);
        this.contactOffset.add(this.correctionVector);
        this.correctionVector.applyQuaternion(this.orientation.copy(this.gait.rotation).invert());
        this.rig.bone('hips').position.add(this.correctionVector);
        this.rig.updateWorld();
      }
    }
    // Reserve reachable swing flexion, with deeper recovery flexion in running.
    // Otherwise the ankle can arrive outside reach and lock the knee before heel strike.
    let correction = 0;
    for (const limb of ['leftFoot', 'rightFoot'] as const) {
      const goal = this.composer.limbs.get(limb);
      if (!goal || (!goal.hard && (goal.priority !== 40 || this.limbs[limb].requested < 0.999))) continue;
      const chain = this.rig.chains[limb];
      chain.upper.getWorldPosition(this.scratch);
      const horizontalSq = (this.scratch.x - goal.position.x) ** 2 + (this.scratch.z - goal.position.z) ** 2;
      const maxLength = (chain.upperLength + chain.lowerLength) * (goal.hard ? 0.997 : 0.9945 - this.gait.gait.run * 0.0185);
      const maxHeight = Math.sqrt(Math.max(0.005, maxLength * maxLength - horizontalSq));
      correction = Math.min(correction, maxHeight - (this.scratch.y - goal.position.y));
    }
    // Soft swing recovery must not compress a planted knee beyond its limit.
    for(const limb of ['leftFoot','rightFoot'] as const) {
      const goal=this.composer.limbs.get(limb);if(!goal?.hard)continue;
      const chain=this.rig.chains[limb];chain.upper.getWorldPosition(this.scratch);
      const horizontalSq=(this.scratch.x-goal.position.x)**2+(this.scratch.z-goal.position.z)**2;
      const minReachSq=chain.upperLength**2+chain.lowerLength**2+2*chain.upperLength*chain.lowerLength*Math.cos(chain.maxFlexion);
      const minVertical=Math.sqrt(Math.max(0,minReachSq-horizontalSq));
      correction=Math.max(correction,goal.position.y+minVertical+0.001-this.scratch.y);
    }
    if (Math.abs(correction) > 1e-10) {
      this.reachHeightOffset += correction;
      this.rig.bone('hips').position.y += correction;
      this.rig.updateWorld();
    }
  }

  private solveLimb(limb: Limb): void {
    const state = this.limbs[limb], chain = this.rig.chains[limb];
    const goal = this.composer.limbs.get(limb);
    const isLeg = limb.endsWith('Foot'), sign = limb.startsWith('left') ? 1 : -1;
    let desiredWeight = goal ? (goal.hard ? 1 : clamp(goal.weight, 0, 1) * state.requested) : 0;
    if (goal && isLeg && !goal.hard && goal.priority === 40) {
      const foot = this.gait.feet[limb === 'leftFoot' ? 'left' : 'right'];
      const landingInfluence = smoothstep((foot.swing - 0.25) / 0.4);
      desiredWeight = Math.max(desiredWeight, landingInfluence);
      state.influence = Math.max(state.influence, landingInfluence);
    }
    state.influence = goal?.hard ? 1 : damp(state.influence, desiredWeight, 7, FIXED_STEP);
    if (goal) {
      if (state.acquiring) { chain.end.getWorldPosition(state.target); state.acquiring = false; }
      if (isLeg || goal.hard) state.target.copy(goal.position);
      else state.target.lerp(goal.position, 1 - Math.exp(-9 * FIXED_STEP));
    } else if (state.influence < 0.001) { state.acquiring = true; state.influence = 0; }
    state.pole.set(isLeg ? sign * 0.10 : sign * 0.60, isLeg ? 0.5 : 1.0, isLeg ? 1 : -0.4).applyQuaternion(this.gait.rotation).add(this.gait.position);
    if (goal?.pole) state.pole.copy(goal.pole);
    if (state.influence > 0) {
      let orientation: Quaternion | undefined;
      if (goal?.orientation) {
        this.orientation.copy(goal.orientation);
        const roll = this.composer.joints.get(limb);
        if (roll && !goal.hard) this.orientation.multiply(roll);
        orientation = this.orientation;
      }
      const result = applyTwoBoneIK(chain, state.target, state.pole, state.influence, orientation);
      state.flexion = result.flexion;
      chain.end.getWorldPosition(this.scratch);
      state.error = this.scratch.distanceTo(state.target);
      if (goal?.hard && isLeg) {
        const anchor = goal.position;
        this.contactError = Math.max(this.contactError, this.scratch.distanceTo(anchor));
      }
    } else { state.error = 0; state.flexion = 0; }
    if (isLeg && !goal?.hard) {
      chain.end.getWorldPosition(this.scratch);
      if (this.scratch.y < this.rig.ankleHeight - 1e-6) {
        this.scratch.y = this.rig.ankleHeight;
        applyTwoBoneIK(chain, this.scratch, state.pole, 1);
      }
    }
  }

  private capture(snapshot: Snapshot): void {
    snapshot.position.copy(this.rig.motionRoot.position);
    snapshot.rotation.copy(this.rig.motionRoot.quaternion);
    snapshot.hips.copy(this.rig.bone('hips').position);
    for (const [name, rotation] of snapshot.rotations) rotation.copy(this.rig.bone(name).quaternion);
  }
  private copySnapshot(from: Snapshot, to: Snapshot): void {
    to.position.copy(from.position); to.rotation.copy(from.rotation); to.hips.copy(from.hips);
    for (const [name, rotation] of to.rotations) rotation.copy(from.rotations.get(name)!);
  }
  private restore(): void {
    if (!this.renderApplied) return;
    this.rig.motionRoot.position.copy(this.current.position);
    this.rig.motionRoot.quaternion.copy(this.current.rotation);
    this.rig.bone('hips').position.copy(this.current.hips);
    for (const [name, rotation] of this.current.rotations) this.rig.bone(name).quaternion.copy(rotation);
    this.rig.updateWorld();
    this.renderApplied = false;
  }
}
