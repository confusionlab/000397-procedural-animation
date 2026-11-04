import { Quat } from '../../math/Quat';
import { Vec3 } from '../../math/Vec3';
import { BODY_REGIONS, EFFECTOR_IDS, EFFECTOR_TO_LIMB, LIMB_IDS, type BodyRegion, type EffectorId, type LimbId } from '../../rig/HumanoidBones';
import type { HumanoidSkeleton } from '../../rig/Skeleton';
import { computeWorldPose, updateSubtree } from '../../skeleton/FK';
import type { Pose, WorldPose } from '../../skeleton/Pose';
import { applyJointLimits, clampJoint, type JointLimitTable } from '../../skeleton/JointLimits';
import { LimbSolver, type LimbGoal } from '../../ik/LimbSolver';
import type { MotionAtom } from '../atoms/MotionAtom';
import type { ContributionBuffer, OrientationRecord } from './Contribution';
import { applyOrientationGoal } from './OrientationSolver';

export interface AtomEntry {
  atom: MotionAtom;
  buffer: ContributionBuffer;
}

/** Per-atom composition statistics for the inspector. */
export interface AtomCompositionStats {
  records: number;
  /** Mean effective weight of its records after suppression. */
  effective: number;
  /** Mean suppression factor applied by higher-priority claims (0 = none). */
  suppressed: number;
  regions: Set<BodyRegion>;
}

interface WeightedRot {
  q: Quat;
  w: number;
  p: number;
  o: number;
}

interface WeightedPelvis {
  v: Vec3;
  w: number;
  p: number;
  o: number;
}

interface WeightedEffector {
  rec: import('./Contribution').EffectorRecord;
  w: number;
}

interface WeightedOrientation {
  rec: OrientationRecord;
  w: number;
}

function insertionSort<T>(arr: T[], n: number, cmp: (a: T, b: T) => number): void {
  for (let i = 1; i < n; i++) {
    const v = arr[i];
    let j = i - 1;
    while (j >= 0 && cmp(arr[j], v) > 0) {
      arr[j + 1] = arr[j];
      j--;
    }
    arr[j + 1] = v;
  }
}

const byPriority = (a: { p: number; o: number }, b: { p: number; o: number }) => a.p - b.p || a.o - b.o;

const _acc = new Quat();
const _tmp = new Quat();
const _v = new Vec3();
const _hipW = new Quat();
const _hipP = new Vec3();
const _q0 = new Quat();
const _p2 = new Vec3();

/**
 * Central motion composition and constraint resolution.
 *
 * Conflict rules (deterministic):
 *  1. Region claims: a claim (region, w, p) scales every contribution of
 *     strictly lower priority (higher number) in that region by (1 - w).
 *     Multiple claims multiply.
 *  2. Absolute preferences (pose targets, pelvis targets, effector goals) are
 *     resolved by a priority cascade: in ascending priority order each record
 *     takes `w × remaining` of the budget; the remainder falls through to
 *     lower priorities and finally to the rest pose / FK solution.
 *  3. Additive deltas are applied on top, ordered from lowest to highest
 *     priority (higher priority = outermost).
 *  4. Orientation goals (gaze, head stabilization) are applied lowest
 *     priority first, so higher-priority goals have the last word.
 *  5. Pelvis height is lowered when needed so every IK-driven leg can reach
 *     its goal without entering soft extension (contacts never stretch).
 *  6. Limb IK is blended per limb by (goal coverage × user influence).
 *  7. Joint limits are enforced on joint-space bones before IK and on end
 *     effectors after IK; IK hinges respect their flexion range internally.
 */
export class Composer {
  readonly limbs: Record<LimbId, LimbSolver>;
  readonly goals: Record<EffectorId, LimbGoal>;
  readonly goalKinds: Record<EffectorId, 'contact' | 'goal' | 'none'> = { leftFoot: 'none', rightFoot: 'none', leftHand: 'none', rightHand: 'none' };
  readonly stats = new Map<string, AtomCompositionStats>();
  readonly expressions: Record<string, number> = {};
  /** Pelvis lowering applied by the reach constraint (m), diagnostics. */
  pelvisDrop = 0;
  /** Max rate (m/s) at which the reach-driven pelvis drop is released. */
  dropReleaseRate = 0.35;
  /** Simulation step, set by the character before composing. */
  dt = 1 / 120;

  private readonly absRot: WeightedRot[][];
  private readonly addRot: WeightedRot[][];
  private readonly nAbs: number[];
  private readonly nAdd: number[];
  private readonly rotPool: WeightedRot[] = [];
  private nRotPool = 0;
  private readonly pelvisAbs: WeightedPelvis[] = [];
  private readonly pelvisAdd: WeightedPelvis[] = [];
  private nPelvisAbs = 0;
  private nPelvisAdd = 0;
  private readonly effectorLists: Record<EffectorId, WeightedEffector[]>;
  private readonly nEff: Record<EffectorId, number> = { leftFoot: 0, rightFoot: 0, leftHand: 0, rightHand: 0 };
  private readonly orients: WeightedOrientation[] = [];
  private nOrients = 0;
  private readonly claims: Record<BodyRegion, { w: number; p: number }[]>;
  private readonly nClaims: Record<BodyRegion, number>;
  private readonly ikSkip: Set<number> = new Set();
  private readonly chestIndex: number;
  private readonly exprAcc = new Map<string, { v: number; w: number }>();

  constructor(readonly skeleton: HumanoidSkeleton, readonly limits: JointLimitTable) {
    const n = skeleton.count;
    this.absRot = Array.from({ length: n }, () => []);
    this.addRot = Array.from({ length: n }, () => []);
    this.nAbs = new Array(n).fill(0);
    this.nAdd = new Array(n).fill(0);
    this.limbs = {
      leftLeg: new LimbSolver('leftLeg', skeleton),
      rightLeg: new LimbSolver('rightLeg', skeleton),
      leftArm: new LimbSolver('leftArm', skeleton),
      rightArm: new LimbSolver('rightArm', skeleton),
    };
    const mkGoal = (): LimbGoal => ({ position: new Vec3(), rotation: new Quat(), rotationWeight: 0, pole: new Vec3(), hasPole: false, pivot: new Vec3(), hasPivot: false, weight: 0 });
    this.goals = { leftFoot: mkGoal(), rightFoot: mkGoal(), leftHand: mkGoal(), rightHand: mkGoal() };
    this.effectorLists = { leftFoot: [], rightFoot: [], leftHand: [], rightHand: [] };
    this.claims = Object.fromEntries(BODY_REGIONS.map((r) => [r, []])) as unknown as Record<BodyRegion, { w: number; p: number }[]>;
    this.nClaims = Object.fromEntries(BODY_REGIONS.map((r) => [r, 0])) as unknown as Record<BodyRegion, number>;
    for (const l of LIMB_IDS) {
      this.ikSkip.add(this.limbs[l].upper);
      this.ikSkip.add(this.limbs[l].lower);
      this.ikSkip.add(this.limbs[l].end);
    }
    this.chestIndex = skeleton.first('upperChest', 'chest', 'spine');
  }

  /** Remaining fraction for a contribution of priority p in region r. */
  private pass(region: BodyRegion, p: number): number {
    const list = this.claims[region];
    let s = 1;
    for (let i = 0; i < this.nClaims[region]; i++) if (list[i].p < p) s *= 1 - list[i].w;
    return s;
  }

  private currentStats: AtomCompositionStats | null = null;
  private readonly note = (region: BodyRegion, raw: number, pass: number): void => {
    const st = this.currentStats!;
    st.records++;
    st.effective += raw * pass;
    st.suppressed += 1 - pass;
    st.regions.add(region);
  };

  private rot(): WeightedRot {
    if (this.nRotPool < this.rotPool.length) return this.rotPool[this.nRotPool++];
    const r = { q: new Quat(), w: 0, p: 0, o: 0 };
    this.rotPool.push(r);
    this.nRotPool++;
    return r;
  }

  compose(
    entries: readonly AtomEntry[],
    rootPosition: Readonly<Vec3>,
    rootYaw: number,
    influence: Readonly<Record<LimbId, number>>,
    pose: Pose,
    world: WorldPose,
  ): void {
    const skel = this.skeleton;
    const bones = skel.bones;
    // ---- reset ----------------------------------------------------------
    this.nRotPool = 0;
    this.nPelvisAbs = 0;
    this.nPelvisAdd = 0;
    this.nOrients = 0;
    for (let i = 0; i < bones.length; i++) {
      this.nAbs[i] = 0;
      this.nAdd[i] = 0;
    }
    for (const e of EFFECTOR_IDS) this.nEff[e] = 0;
    for (const r of BODY_REGIONS) this.nClaims[r] = 0;
    for (const a of this.exprAcc.values()) {
      a.v = 0;
      a.w = 0;
    }

    // ---- 1. claims --------------------------------------------------------
    for (const { atom, buffer } of entries) {
      const g = atom.gain;
      if (g <= 0) continue;
      for (let i = 0; i < buffer.nClaims; i++) {
        const c = buffer.claims[i];
        const list = this.claims[c.region];
        const k = this.nClaims[c.region]++;
        if (k >= list.length) list.push({ w: 0, p: 0 });
        list[k].w = Math.min(1, c.weight * Math.min(1, g));
        list[k].p = c.priority;
      }
    }

    // ---- 2. gather contributions with effective weights -------------------
    let order = 0;
    for (const { atom, buffer } of entries) {
      const g = atom.gain;
      let st = this.stats.get(atom.id);
      if (!st) {
        st = { records: 0, effective: 0, suppressed: 0, regions: new Set() };
        this.stats.set(atom.id, st);
      }
      st.records = 0;
      st.effective = 0;
      st.suppressed = 0;
      st.regions.clear();
      if (g <= 0) continue;
      const note = this.note;
      this.currentStats = st;
      for (let i = 0; i < buffer.nRotations; i++) {
        const r = buffer.rotations[i];
        const region = bones[r.bone].region;
        const pass = this.pass(region, r.priority);
        const w = r.weight * g * pass;
        note(region, r.weight * g, pass);
        if (w <= 1e-6) continue;
        const wr = this.rot();
        wr.q.copy(r.rotation);
        wr.w = w;
        wr.p = r.priority;
        wr.o = order++;
        if (r.mode === 'absolute') {
          const list = this.absRot[r.bone];
          const k = this.nAbs[r.bone]++;
          if (k < list.length) list[k] = wr;
          else list.push(wr);
        } else {
          const list = this.addRot[r.bone];
          const k = this.nAdd[r.bone]++;
          if (k < list.length) list[k] = wr;
          else list.push(wr);
        }
      }
      for (let i = 0; i < buffer.nPelvis; i++) {
        const r = buffer.pelvis[i];
        const pass = this.pass('pelvis', r.priority);
        const w = r.weight * g * pass;
        note('pelvis', r.weight * g, pass);
        if (w <= 1e-6) continue;
        const list = r.mode === 'absolute' ? this.pelvisAbs : this.pelvisAdd;
        const k = r.mode === 'absolute' ? this.nPelvisAbs++ : this.nPelvisAdd++;
        if (k >= list.length) list.push({ v: new Vec3(), w: 0, p: 0, o: 0 });
        list[k].v.copy(r.position);
        list[k].w = w;
        list[k].p = r.priority;
        list[k].o = order++;
      }
      for (let i = 0; i < buffer.nEffectors; i++) {
        const r = buffer.effectors[i];
        const region = EFFECTOR_TO_LIMB[r.effector] as BodyRegion;
        const pass = this.pass(region, r.priority);
        const w = Math.min(1, r.weight * g) * pass;
        note(region, r.weight * g, pass);
        if (w <= 1e-6) continue;
        const list = this.effectorLists[r.effector];
        const k = this.nEff[r.effector]++;
        if (k >= list.length) list.push({ rec: r, w });
        else {
          list[k].rec = r;
          list[k].w = w;
        }
      }
      for (let i = 0; i < buffer.nOrientations; i++) {
        const r = buffer.orientations[i];
        const region = bones[r.chain[r.chain.length - 1]].region;
        const pass = this.pass(region, r.priority);
        const w = Math.min(1, r.weight * g) * pass;
        note(region, r.weight * g, pass);
        if (w <= 1e-6) continue;
        r.order = order++;
        const k = this.nOrients++;
        if (k >= this.orients.length) this.orients.push({ rec: r, w });
        else {
          this.orients[k].rec = r;
          this.orients[k].w = w;
        }
      }
      for (let i = 0; i < buffer.nExpressions; i++) {
        const r = buffer.expressions[i];
        const w = r.weight * g;
        note('face', w, 1);
        let a = this.exprAcc.get(r.name);
        if (!a) {
          a = { v: 0, w: 0 };
          this.exprAcc.set(r.name, a);
        }
        a.v += r.value * w;
        a.w += w;
      }
      if (st.records > 0) {
        st.effective /= st.records;
        st.suppressed /= st.records;
      }
    }

    // ---- 3. joint-space composition ----------------------------------------
    pose.rootPosition.copy(rootPosition);
    pose.rootYaw = rootYaw;
    for (let i = 0; i < bones.length; i++) {
      const q = pose.local[i];
      const na = this.nAbs[i];
      if (na === 0) q.identity();
      else {
        const list = this.absRot[i];
        insertionSort(list, na, byPriority);
        let remaining = 1;
        _acc.set(0, 0, 0, 0);
        for (let k = 0; k < na; k++) {
          const a = Math.min(1, list[k].w) * remaining;
          remaining *= 1 - Math.min(1, list[k].w);
          _tmp.copy(list[k].q).alignHemisphere(Quat.IDENTITY);
          _acc.x += _tmp.x * a;
          _acc.y += _tmp.y * a;
          _acc.z += _tmp.z * a;
          _acc.w += _tmp.w * a;
          if (remaining <= 1e-6) break;
        }
        _acc.w += remaining; // rest pose takes what is left
        q.copy(_acc).normalize();
      }
      const nd = this.nAdd[i];
      if (nd > 0) {
        const list = this.addRot[i];
        insertionSort(list, nd, byPriority);
        // Lowest priority first (inner), highest priority last (outer).
        for (let k = nd - 1; k >= 0; k--) {
          _tmp.copy(list[k].q).scaleAngle(list[k].w);
          q.premultiply(_tmp);
        }
        q.normalize();
      }
    }

    // Pelvis translation (motion-root frame).
    const hips = pose.hipsPosition.copy(bones[0].restPosition);
    if (this.nPelvisAbs > 0) {
      insertionSort(this.pelvisAbs, this.nPelvisAbs, byPriority);
      let remaining = 1;
      _v.set(0, 0, 0);
      for (let k = 0; k < this.nPelvisAbs; k++) {
        const e = this.pelvisAbs[k];
        const w = Math.min(1, e.w);
        _v.addScaled(e.v, w * remaining);
        remaining *= 1 - w;
      }
      _v.addScaled(bones[0].restPosition, remaining);
      hips.copy(_v);
    }
    for (let k = 0; k < this.nPelvisAdd; k++) hips.addScaled(this.pelvisAdd[k].v, this.pelvisAdd[k].w);

    applyJointLimits(pose, this.limits, (i) => this.ikSkip.has(i) || i === 0);

    // ---- 4. resolve effector goals ------------------------------------------
    for (const e of EFFECTOR_IDS) this.resolveGoal(e);

    // ---- 5. pelvis feasibility for IK legs ------------------------------------
    world.rootRotation.setFromYaw(rootYaw);
    world.rootPosition.copy(rootPosition);
    _hipW.multiplyQuats(world.rootRotation, pose.local[0]);
    _hipP.copy(hips).applyQuat(world.rootRotation).add(rootPosition);
    let drop = 0;
    for (const id of ['leftLeg', 'rightLeg'] as const) {
      const limb = this.limbs[id];
      const goal = this.goals[limb.chain.effector];
      // Contacts must be reachable; free-foot goals only partially pull the pelvis.
      const kindW = this.goalKinds[limb.chain.effector] === 'contact' ? 1 : 0.35;
      const w = goal.weight * influence[id] * kindW;
      if (w <= 1e-4) continue;
      _v.copy(bones[limb.upper].restOffset).applyQuat(_hipW).add(_hipP);
      const R = limb.comfortableReach;
      const dx = _v.x - goal.position.x, dz = _v.z - goal.position.z;
      const dxz2 = dx * dx + dz * dz;
      const dy = _v.y - goal.position.y;
      const allowedDy = dxz2 < R * R ? Math.sqrt(R * R - dxz2) : 0;
      const need = Math.min(0.35, Math.max(0, dy - allowedDy));
      drop = Math.max(drop, need * Math.min(1, w));
    }
    // Contacts may demand a drop instantly; releasing it is rate-limited so a
    // contact turning into a swing goal does not pop the pelvis up.
    drop = Math.max(drop, this.pelvisDrop - this.dropReleaseRate * this.dt);
    this.pelvisDrop = drop;
    hips.y -= drop;

    // ---- 6. FK ------------------------------------------------------------------
    computeWorldPose(pose, world);

    // ---- 7. orientation goals (lowest priority first) ----------------------------
    if (this.nOrients > 0) {
      insertionSort(this.orients, this.nOrients, (a, b) => b.rec.priority - a.rec.priority || a.rec.order - b.rec.order);
      for (let k = 0; k < this.nOrients; k++) applyOrientationGoal(pose, world, this.orients[k].rec, this.orients[k].w, this.limits);
    }

    // ---- 8. limb IK (legs, then arms on the final torso) -------------------------
    for (const id of LIMB_IDS) {
      const limb = this.limbs[id];
      const goal = this.goals[limb.chain.effector];
      const w = goal.weight * influence[id];
      limb.apply(pose, world, goal, w, this.chestIndex);
    }

    // ---- 9. end-effector limits ------------------------------------------------
    // A clamped planted foot is not allowed to slide: it rotates about its
    // contact pivot instead (a valid rolling/swivel contact) and the leg is
    // re-solved for the shifted ankle. Two passes converge in practice.
    for (const id of LIMB_IDS) {
      const limb = this.limbs[id];
      const lim = this.limits.get(limb.end);
      if (!lim) continue;
      const goal = this.goals[limb.chain.effector];
      const w = goal.weight * influence[id];
      const pivoted = goal.hasPivot && w > 0.999 && this.goalKinds[limb.chain.effector] === 'contact';
      for (let pass = 0; pass < (pivoted ? 2 : 1); pass++) {
        _q0.copy(world.rotation[limb.end]);
        if (clampJoint(pose.local[limb.end], lim) <= 1e-6) break;
        updateSubtree(pose, world, limb.end);
        if (!pivoted) break;
        // Pivot (world) before the clamp, ankle that keeps it fixed after.
        _v.copy(goal.pivot).applyQuat(_q0).add(world.position[limb.end]);
        _p2.copy(goal.pivot).applyQuat(world.rotation[limb.end]);
        goal.position.subVectors(_v, _p2);
        goal.rotation.copy(world.rotation[limb.end]);
        goal.rotationWeight = 1;
        limb.apply(pose, world, goal, w, this.chestIndex);
      }
    }

    // ---- 10. expressions ----------------------------------------------------------
    for (const k of Object.keys(this.expressions)) this.expressions[k] = 0;
    for (const [name, a] of this.exprAcc) this.expressions[name] = a.w > 0 ? a.v / a.w : 0;
  }

  private resolveGoal(e: EffectorId): void {
    const goal = this.goals[e];
    const n = this.nEff[e];
    goal.weight = 0;
    goal.rotationWeight = 0;
    goal.hasPole = false;
    goal.hasPivot = false;
    this.goalKinds[e] = 'none';
    if (n === 0) return;
    const list = this.effectorLists[e];
    insertionSort(list, n, (a, b) => a.rec.priority - b.rec.priority);
    let remaining = 1;
    let sumA = 0, sumRot = 0;
    goal.position.set(0, 0, 0);
    _acc.set(0, 0, 0, 0);
    let contact = 0;
    for (let k = 0; k < n; k++) {
      const { rec, w } = list[k];
      const a = w * remaining;
      remaining *= 1 - w;
      sumA += a;
      goal.position.addScaled(rec.position, a);
      const ra = a * rec.rotationWeight;
      if (ra > 0) {
        _tmp.copy(rec.rotation);
        if (sumRot > 0) _tmp.alignHemisphere(_acc);
        _acc.x += _tmp.x * ra;
        _acc.y += _tmp.y * ra;
        _acc.z += _tmp.z * ra;
        _acc.w += _tmp.w * ra;
        sumRot += ra;
      }
      if (rec.hasPole && !goal.hasPole) {
        goal.pole.copy(rec.pole);
        goal.hasPole = true;
      }
      if (rec.kind === 'contact') contact += a;
      if (rec.hasPivot && !goal.hasPivot) {
        goal.pivot.copy(rec.pivot);
        goal.hasPivot = true;
      }
      if (remaining <= 1e-6) break;
    }
    if (sumA <= 1e-9) return;
    goal.position.scale(1 / sumA);
    goal.weight = 1 - remaining;
    if (sumRot > 0) {
      goal.rotation.copy(_acc).normalize();
      goal.rotationWeight = sumRot / sumA;
    }
    this.goalKinds[e] = contact > sumA * 0.5 ? 'contact' : 'goal';
  }
}
