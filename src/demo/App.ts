import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import {
  ProceduralWorld,
  Vec3,
  DEG,
  LIMB_IDS,
  createMannequinSkeleton,
  type ProceduralCharacter,
  type Seat,
  type StyleParams,
  type LimbId,
} from '../engine';
import { createScene, type SceneContext } from './scene/SceneSetup';
import { MannequinView } from './character/MannequinView';
import { loadCharacterFile, type LoadedCharacterView } from './character/VrmView';
import { DebugDraw } from './debugging/DebugDraw';
import { GaitDiagram } from './debugging/GaitDiagram';
import { AtomInspector } from './debugging/AtomInspector';
import { Panel } from './controls/Panel';
import { CompositionDemo } from './scenarios/CompositionDemo';

type GizmoTarget = 'none' | 'gaze' | 'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot' | 'seat';

const STYLE_PRESETS: Record<string, Partial<StyleParams>> = {
  Neutral: { energy: 0.5, urgency: 0.5, confidence: 0.5, relaxation: 0.5, heaviness: 0.5, exaggeration: 0.5 },
  Energetic: { energy: 0.92, urgency: 0.6, confidence: 0.75, relaxation: 0.45, heaviness: 0.25, exaggeration: 0.6 },
  Lethargic: { energy: 0.08, urgency: 0.15, confidence: 0.3, relaxation: 0.8, heaviness: 0.75, exaggeration: 0.5 },
  Confident: { energy: 0.65, urgency: 0.4, confidence: 0.95, relaxation: 0.55, heaviness: 0.4, exaggeration: 0.55 },
  Timid: { energy: 0.3, urgency: 0.55, confidence: 0.05, relaxation: 0.2, heaviness: 0.3, exaggeration: 0.5 },
  Heavy: { energy: 0.35, urgency: 0.35, confidence: 0.5, relaxation: 0.6, heaviness: 1, exaggeration: 0.55 },
};

/** The interactive demonstration application. */
export class App {
  readonly ctx: SceneContext;
  readonly world = new ProceduralWorld();
  character!: ProceduralCharacter;
  mannequin!: MannequinView;
  loaded: LoadedCharacterView | null = null;
  debug!: DebugDraw;
  gait!: GaitDiagram;
  inspector!: AtomInspector;
  panel!: Panel;
  readonly timer = new THREE.Timer();
  timeScale = 1;
  paused = false;
  followCamera = true;
  keyboard = { forward: 0, right: 0, run: false };
  private keys = new Set<string>();
  speed = 0;
  direction = 0;
  readonly gizmo: TransformControls;
  gizmoTarget: GizmoTarget = 'none';
  readonly targets: Record<Exclude<GizmoTarget, 'none'>, THREE.Object3D>;
  readonly seat: Seat;
  gazeEnabled = false;
  gazeOrbit = false;
  reachActive = { leftHand: false, rightHand: false };
  holdActive = { leftHand: false, rightHand: false };
  footPinned = { leftFoot: false, rightFoot: false };
  demo: CompositionDemo | null = null;
  private frameMs = 0;
  private hud!: HTMLElement;
  private sideRight!: HTMLElement;
  private lastInspector = 0;
  private lastCam = new THREE.Vector3();
  private fps = 60;

  constructor(readonly container: HTMLElement, readonly ui: HTMLElement) {
    this.ctx = createScene(container);
    const scene = this.ctx.scene;

    // Props & targets.
    const mk = (geo: THREE.BufferGeometry, color: string, pos: THREE.Vector3, name: string) => {
      const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.4, emissive: color, emissiveIntensity: 0.25 }));
      m.position.copy(pos);
      m.castShadow = true;
      m.name = name;
      scene.add(m);
      return m;
    };
    this.targets = {
      gaze: mk(new THREE.SphereGeometry(0.06, 20, 14), '#f2c84b', new THREE.Vector3(1.4, 1.55, 2.6), 'gazeTarget'),
      leftHand: mk(new THREE.BoxGeometry(0.06, 0.06, 0.06), '#4b8cf2', new THREE.Vector3(0.35, 1.15, 0.55), 'leftHandTarget'),
      rightHand: mk(new THREE.BoxGeometry(0.06, 0.06, 0.06), '#f28a4b', new THREE.Vector3(-0.35, 1.15, 0.55), 'rightHandTarget'),
      leftFoot: mk(new THREE.ConeGeometry(0.04, 0.08, 4), '#4b8cf2', new THREE.Vector3(0.15, 0.25, 0.35), 'leftFootTarget'),
      rightFoot: mk(new THREE.ConeGeometry(0.04, 0.08, 4), '#f28a4b', new THREE.Vector3(-0.15, 0.25, 0.35), 'rightFootTarget'),
      seat: this.makeBench(),
    };
    this.targets.leftFoot.visible = this.targets.rightFoot.visible = false;
    this.seat = { id: 'bench', position: new Vec3(-2.4, 0.46, 2.2), facingYaw: Math.PI * 0.5, height: 0.46, depth: 0.42 };
    this.syncSeatObject();

    this.gizmo = new TransformControls(this.ctx.camera, this.ctx.renderer.domElement);
    this.gizmo.setSize(0.7);
    this.gizmo.addEventListener('dragging-changed', (e) => {
      this.ctx.controls.enabled = !(e as unknown as { value: boolean }).value;
    });
    this.gizmo.addEventListener('objectChange', () => this.onGizmoMoved());
    scene.add(this.gizmo.getHelper());

    this.spawnCharacter(createMannequinSkeleton());
    this.buildUI();
    this.bindInput();
    this.ctx.renderer.setAnimationLoop(() => this.frame());
  }

  private makeBench(): THREE.Object3D {
    const g = new THREE.Group();
    g.name = 'bench';
    const wood = new THREE.MeshStandardMaterial({ color: '#8a6a4f', roughness: 0.7 });
    const metal = new THREE.MeshStandardMaterial({ color: '#555b63', roughness: 0.4, metalness: 0.6 });
    const seat = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.05, 0.42), wood);
    seat.position.y = 0.435;
    const back = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.36, 0.04), wood);
    back.position.set(0, 0.68, -0.21);
    back.rotation.x = -0.12;
    for (const x of [-0.45, 0.45]) {
      for (const z of [-0.17, 0.17]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.42, 0.04), metal);
        leg.position.set(x, 0.21, z);
        g.add(leg);
      }
    }
    g.add(seat, back);
    g.traverse((o) => {
      o.castShadow = true;
      o.receiveShadow = true;
    });
    this.ctx.scene.add(g);
    return g;
  }

  private syncSeatObject(): void {
    const b = this.targets.seat;
    b.position.set(this.seat.position.x, 0, this.seat.position.z);
    b.rotation.set(0, this.seat.facingYaw, 0);
  }

  spawnCharacter(skeleton = createMannequinSkeleton(), keepState = false): void {
    const prev = this.character;
    if (this.mannequin) this.mannequin.root.removeFromParent();
    if (this.debug) this.debug.group.removeFromParent();
    if (prev) this.world.remove(prev);
    const c = this.world.spawn({ skeleton, position: keepState && prev ? prev.state.root.position : Vec3.ZERO, yaw: keepState && prev ? prev.state.root.yaw : 0 });
    if (keepState && prev) {
      Object.assign(c.style, prev.style);
      for (const a of prev.atoms) {
        const na = c.atoms.find((x) => x.id === a.id);
        if (!na) continue;
        na.enabled = a.enabled;
        na.weight = a.weight;
        Object.assign(na.params, a.params);
      }
      Object.assign(c.locomotionSettings, prev.locomotionSettings);
    }
    this.character = c;
    this.mannequin = new MannequinView(skeleton);
    this.ctx.scene.add(this.mannequin.root);
    this.debug = new DebugDraw(c);
    this.ctx.scene.add(this.debug.group);
    this.gait = new GaitDiagram(c);
    if (this.inspector) {
      const fresh = new AtomInspector(c, () => this.panel.refresh());
      this.inspector.el.replaceWith(fresh.el);
      this.inspector = fresh;
      const old = this.sideRight.querySelector('.gait-canvas');
      if (old) old.replaceWith(this.gait.canvas);
    }
    this.applyInteractionState();
  }

  // ---------------------------------------------------------------------------
  // UI
  // ---------------------------------------------------------------------------

  private buildUI(): void {
    const left = document.createElement('div');
    left.className = 'side left';
    const right = document.createElement('div');
    right.className = 'side right';
    this.sideRight = right;
    this.ui.append(left, right);
    this.hud = document.createElement('div');
    this.hud.className = 'hud';
    this.hud.dataset.testid = 'hud';
    this.ui.appendChild(this.hud);
    const help = document.createElement('div');
    help.className = 'help';
    help.innerHTML = '<b>WASD</b> move · <b>Shift</b> run · <b>Space</b> jump · <b>P</b> pause · <b>.</b> step · <b>double-click</b> ground to walk there · drag gizmos to move targets';
    this.ui.appendChild(help);

    const title = document.createElement('div');
    title.className = 'title';
    title.innerHTML = '<h1>Atomic Procedural Human</h1><p>Motion emerges from composable atoms, constraints & IK — no clips.</p>';
    left.appendChild(title);
    const panel = new Panel(left);
    this.panel = panel;
    const c = () => this.character;

    // --- Simulation -------------------------------------------------------------
    const sim = panel.section('Simulation');
    sim.buttons([
      { label: '⏯ Pause', id: 'pause', onClick: () => this.togglePause() },
      { label: '⏭ Step', id: 'step', onClick: () => this.stepFrame() },
      { label: '↺ Reset', id: 'reset', onClick: () => this.reset() },
    ]);
    sim.slider('Time scale', 0.05, 1.5, 0.05, () => this.timeScale, (v) => (this.timeScale = v), { id: 'timescale' });
    sim.toggle('Camera follows', () => this.followCamera, (v) => (this.followCamera = v));
    sim.buttons([
      { label: '▶ Composition demo', id: 'demo', title: 'Phase 3: walk + gaze + arm swing + energy + speed + hand FK↔IK, simultaneously', onClick: () => this.startDemo() },
    ]);

    // --- Locomotion -----------------------------------------------------------------
    const loco = panel.section('Locomotion');
    loco.buttons([
      { label: 'Idle', id: 'mode-idle', onClick: () => this.setSpeed(0) },
      { label: 'Walk', id: 'mode-walk', onClick: () => this.setSpeed(1.35) },
      { label: 'Run', id: 'mode-run', onClick: () => this.setSpeed(3.6) },
      { label: 'Sprint', onClick: () => this.setSpeed(5.2) },
    ]);
    loco.slider('Desired speed (m/s)', 0, 6, 0.05, () => this.speed, (v) => this.setSpeed(v), { id: 'speed' });
    loco.slider('Direction (deg)', -180, 180, 1, () => this.direction / DEG, (v) => this.setDirection(v * DEG), { id: 'direction', fmt: (v) => `${v.toFixed(0)}°` });
    loco.slider('Responsiveness', 0.3, 2.5, 0.05, () => c().locomotionSettings.responsiveness, (v) => (c().locomotionSettings.responsiveness = v));
    loco.slider('Stride length', 0.6, 1.5, 0.01, () => c().locomotionSettings.strideScale, (v) => (c().locomotionSettings.strideScale = v), { id: 'stride' });
    loco.slider('Cadence', 0.6, 1.5, 0.01, () => c().locomotionSettings.cadenceScale, (v) => (c().locomotionSettings.cadenceScale = v), { id: 'cadence' });
    loco.select('Gait', ['auto', 'walk', 'run'], () => c().locomotionSettings.gaitMode, (v) => (c().locomotionSettings.gaitMode = v));
    loco.slider('Walk→run speed', 1.4, 3, 0.05, () => c().locomotionSettings.runThreshold, (v) => (c().locomotionSettings.runThreshold = v));
    loco.buttons([
      { label: 'Jump', id: 'jump', onClick: () => c().jump() },
      { label: 'Push →', id: 'push', title: 'Lateral push: watch the capture-point recovery step', onClick: () => this.push() },
      { label: 'Sit', id: 'sit', onClick: () => c().sit(this.seat) },
      { label: 'Stand', id: 'stand', onClick: () => c().standUp() },
    ]);

    // --- Style ------------------------------------------------------------------------
    const style = panel.section('Style');
    style.select('Preset', Object.keys(STYLE_PRESETS), () => 'Neutral', (v) => {
      c().setStyle(STYLE_PRESETS[v]);
      panel.refresh();
    }, 'style-preset');
    for (const k of ['energy', 'urgency', 'confidence', 'relaxation', 'heaviness', 'exaggeration'] as const) {
      style.slider(k[0].toUpperCase() + k.slice(1), 0, 1, 0.01, () => c().style[k], (v) => (c().style[k] = v), { id: `style-${k}` });
    }

    // --- Motion atoms quick params ------------------------------------------------------------
    const atoms = panel.section('Motion atoms', false);
    atoms.note('Toggle / weight every atom in the inspector →. Key parameters:');
    const p = (atom: string, key: string, label: string, min: number, max: number, step: number) =>
      atoms.slider(label, min, max, step, () => c().atom(atom).params[key], (v) => c().setAtomParam(atom, key, v));
    atoms.slider('Arm swing weight', 0, 2, 0.05, () => c().atom('armSwing').weight, (v) => c().setAtomWeight('armSwing', v), { id: 'armswing-weight' });
    p('armSwing', 'amplitude', 'Arm swing amplitude', 0, 2.5, 0.05);
    p('armSwing', 'stiffness', 'Arm spring (Hz)', 0.5, 6, 0.1);
    p('weightShift', 'amplitude', 'Pelvis sway (m)', 0, 0.08, 0.002);
    p('pelvisRotation', 'yawScale', 'Pelvis rotation', 0, 2.5, 0.05);
    p('pelvisRotation', 'listDeg', 'Pelvis list (deg)', 0, 10, 0.25);
    p('torsoCounterRotation', 'counter', 'Torso counter-rotation', 0, 3, 0.05);
    p('torsoRotation', 'twist', 'Torso twist (deg)', -60, 60, 1);
    p('headStabilization', 'strength', 'Head stabilization', 0, 1, 0.05);
    p('lean', 'bias', 'Manual lean (deg)', -20, 30, 0.5);
    p('footRoll', 'pushOff', 'Push-off', 0, 2, 0.05);
    p('swingTrajectory', 'clearance', 'Foot clearance', 0, 2.5, 0.05);
    p('stepPlacement', 'lead', 'Touchdown lead', 0.2, 0.6, 0.01);
    p('pelvisVertical', 'pendulum', 'Pendulum participation', 0, 1, 0.05);
    p('breathing', 'depth', 'Breathing depth', 0, 3, 0.05);
    p('idleSway', 'weightBias', 'Idle weight transfer', 0, 1, 0.05);

    // --- IK / FK -------------------------------------------------------------------------
    const ik = panel.section('IK / FK');
    const limbNames: Record<LimbId, string> = { leftLeg: 'Left leg', rightLeg: 'Right leg', leftArm: 'Left arm', rightArm: 'Right arm' };
    for (const l of LIMB_IDS) {
      ik.slider(`${limbNames[l]} IK influence`, 0, 1, 0.01, () => c().intent.ikInfluence[l], (v) => c().setIKWeight(l, v), { id: `ik-${l}` });
    }
    ik.note('Hands are FK (arm swing) until a goal exists. Reach blends FK→IK from the current hand pose; release blends back.');
    for (const h of ['leftHand', 'rightHand'] as const) {
      const nm = h === 'leftHand' ? 'left' : 'right';
      ik.toggle(`Reach ${nm} hand to target`, () => this.reachActive[h], (v) => {
        this.reachActive[h] = v;
        this.applyInteractionState();
      }, `reach-${nm}`);
      ik.toggle(`Hold/anchor ${nm} hand at target`, () => this.holdActive[h], (v) => {
        this.holdActive[h] = v;
        this.applyInteractionState();
      }, `hold-${nm}`);
    }
    for (const f of ['leftFoot', 'rightFoot'] as const) {
      const nm = f === 'leftFoot' ? 'left' : 'right';
      ik.toggle(`Pin ${nm} foot to target`, () => this.footPinned[f], (v) => {
        this.footPinned[f] = v;
        this.targets[f].visible = v;
        if (v) {
          const foot = c().state.locomotion.feet[f === 'leftFoot' ? 0 : 1];
          this.targets[f].position.set(foot.anklePosition.x, foot.anklePosition.y + 0.15, foot.anklePosition.z + 0.1);
          this.selectGizmo(f);
        }
        this.applyInteractionState();
      });
    }
    ik.select<GizmoTarget>('Gizmo', ['none', 'gaze', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot', 'seat'], () => this.gizmoTarget, (v) => this.selectGizmo(v), 'gizmo');

    // --- Gaze ------------------------------------------------------------------------------
    const gaze = panel.section('Gaze');
    gaze.toggle('Track gaze target', () => this.gazeEnabled, (v) => {
      this.gazeEnabled = v;
      this.applyInteractionState();
    }, 'gaze');
    gaze.toggle('Orbit target around character', () => this.gazeOrbit, (v) => (this.gazeOrbit = v), 'gaze-orbit');
    gaze.slider('Head participation', 0, 1, 0.05, () => c().atom('gaze').params.head, (v) => c().setAtomParam('gaze', 'head', v));
    gaze.slider('Torso participation', 0, 1, 0.05, () => c().atom('gaze').params.torso, (v) => c().setAtomParam('gaze', 'torso', v));
    gaze.slider('Eye participation', 0, 1, 0.05, () => c().atom('gaze').params.eyes, (v) => c().setAtomParam('gaze', 'eyes', v));
    gaze.slider('Head speed (Hz)', 0.3, 5, 0.1, () => c().atom('gaze').params.headSpeed, (v) => c().setAtomParam('gaze', 'headSpeed', v));

    // --- Physics ------------------------------------------------------------------------------
    const phys = panel.section('Physics', false);
    phys.slider('Gravity (m/s²)', 1.6, 20, 0.1, () => c().physics.gravity, (v) => (c().physics.gravity = v));
    phys.slider('Balance correction', 0, 2, 0.05, () => c().physics.balanceGain, (v) => (c().physics.balanceGain = v));
    phys.slider('Secondary stiffness (Hz)', 0.5, 6, 0.1, () => c().physics.secondaryFrequency, (v) => (c().physics.secondaryFrequency = v));
    phys.slider('Secondary damping', 0.1, 1.5, 0.05, () => c().physics.secondaryDamping, (v) => (c().physics.secondaryDamping = v));
    phys.slider('Capture-step margin (m)', 0, 0.15, 0.005, () => c().physics.balanceStepMargin, (v) => (c().physics.balanceStepMargin = v));

    // --- Debug ---------------------------------------------------------------------------------
    const dbg = panel.section('Debug');
    const f = () => this.debug.flags;
    dbg.toggle('Skeleton', () => f().skeleton, (v) => (f().skeleton = v), 'dbg-skeleton');
    dbg.toggle('Joint axes', () => f().axes, (v) => (f().axes = v));
    dbg.toggle('IK targets', () => f().ikTargets, (v) => (f().ikTargets = v));
    dbg.toggle('Foot contacts & slip (×10)', () => f().contacts, (v) => (f().contacts = v));
    dbg.toggle('Footprints', () => f().footprints, (v) => (f().footprints = v));
    dbg.toggle('Swing targets', () => f().swingTargets, (v) => (f().swingTargets = v));
    dbg.toggle('Center of mass / capture point', () => f().com, (v) => (f().com = v));
    dbg.toggle('Support polygon', () => f().support, (v) => (f().support = v));
    dbg.slider('Mannequin opacity', 0.15, 1, 0.05, () => this.mannequin.materials[0].opacity, (v) => this.mannequin.setOpacity(v));

    // --- Character -------------------------------------------------------------------------------
    const chr = panel.section('Character', false);
    chr.slider('Height (m)', 1.2, 2.1, 0.01, () => this.character.skeleton.proportions.height, (v) => {
      this.spawnCharacter(createMannequinSkeleton({ height: v }), true);
    });
    const file = document.createElement('input');
    file.type = 'file';
    file.accept = '.vrm,.glb,.gltf';
    file.addEventListener('change', () => {
      if (file.files?.[0]) void this.loadFile(file.files[0]);
    });
    chr.note('Load a VRM 1.0 / 0.x or Mixamo-named GLB. The canonical skeleton is rebuilt from the model.');
    chr.body.appendChild(file);

    // Right side: inspector + gait diagram.
    const gaitTitle = document.createElement('h3');
    gaitTitle.textContent = 'Gait diagram';
    right.appendChild(gaitTitle);
    right.appendChild(this.gait.canvas);
    const legend = document.createElement('div');
    legend.className = 'legend';
    legend.innerHTML = '<i style="background:#2a9df4"></i>heel <i style="background:#5c7891"></i>flat <i style="background:#f0a020"></i>ball <i style="background:rgba(229,72,77,.35)"></i>flight';
    right.appendChild(legend);
    const inspTitle = document.createElement('h3');
    inspTitle.textContent = 'Motion-atom inspector';
    right.appendChild(inspTitle);
    this.inspector = new AtomInspector(this.character, () => panel.refresh());
    right.appendChild(this.inspector.el);
  }

  // ---------------------------------------------------------------------------
  // Commands
  // ---------------------------------------------------------------------------

  setSpeed(v: number): void {
    this.speed = v;
    this.applyLocomotion();
  }

  setDirection(yaw: number): void {
    this.direction = yaw;
    this.applyLocomotion();
  }

  private applyLocomotion(): void {
    const c = this.character;
    c.intent.desiredVelocity.set(Math.sin(this.direction) * this.speed, 0, Math.cos(this.direction) * this.speed);
    if (this.speed > 0) c.intent.moveTarget = null;
  }

  push(): void {
    const c = this.character;
    const yaw = c.state.root.yaw;
    c.push(new Vec3(-Math.cos(yaw) * 0.7, 0, Math.sin(yaw) * 0.7));
  }

  togglePause(): void {
    this.paused = !this.paused;
    this.world.paused = this.paused;
  }

  stepFrame(): void {
    this.paused = true;
    this.world.paused = true;
    this.world.stepOnce();
  }

  reset(): void {
    this.demo = null;
    this.speed = 0;
    this.direction = 0;
    this.reachActive = { leftHand: false, rightHand: false };
    this.holdActive = { leftHand: false, rightHand: false };
    this.gazeEnabled = false;
    this.spawnCharacter(createMannequinSkeleton({ height: this.character.skeleton.proportions.height }));
    this.debug.clearFootprints();
    this.panel.refresh();
  }

  /**
   * Advance the simulation synchronously by `seconds` of sim time (used by
   * end-to-end tests; drives scenario cues exactly like real frames).
   */
  simulate(seconds: number): void {
    const c = this.character;
    const n = Math.round(seconds / c.fixedDt);
    for (let i = 0; i < n; i++) {
      if (this.demo) this.demo.update(c.fixedDt);
      if (this.gazeOrbit) {
        const t = c.state.time * 0.6;
        const r = c.state.root.position;
        this.targets.gaze.position.set(r.x + Math.sin(t) * 2.2, 1.2 + Math.sin(t * 1.7) * 0.5, r.z + Math.cos(t) * 2.2);
        c.lookAt(this.gazeEnabled ? toVec(this.targets.gaze.position) : null);
      }
      this.world.stepOnce();
      this.gait.record();
    }
    if (this.followCamera) this.updateCamera(10);
  }

  startDemo(): void {
    this.reset();
    this.demo = new CompositionDemo(this);
  }

  applyInteractionState(): void {
    const c = this.character;
    if (!c) return;
    c.lookAt(this.gazeEnabled ? toVec(this.targets.gaze.position) : null);
    for (const h of ['leftHand', 'rightHand'] as const) {
      c.reach(h, this.reachActive[h] ? toVec(this.targets[h].position) : null);
      c.anchor(h, this.holdActive[h] ? toVec(this.targets[h].position) : null);
    }
    for (const f of ['leftFoot', 'rightFoot'] as const) c.anchor(f, this.footPinned[f] ? toVec(this.targets[f].position) : null);
  }

  selectGizmo(t: GizmoTarget): void {
    this.gizmoTarget = t;
    if (t === 'none') this.gizmo.detach();
    else {
      this.gizmo.attach(this.targets[t]);
      this.gizmo.setMode('translate');
      this.gizmo.showY = t !== 'seat';
    }
    this.panel?.refresh();
  }

  private onGizmoMoved(): void {
    if (this.gizmoTarget === 'seat') {
      const b = this.targets.seat;
      b.position.y = 0;
      this.seat.position.set(b.position.x, this.seat.height, b.position.z);
    }
    this.applyInteractionState();
  }

  async loadFile(file: File | string): Promise<void> {
    try {
      const view = await loadCharacterFile(file);
      if (this.loaded) this.loaded.dispose();
      this.loaded = view;
      this.ctx.scene.add(view.root);
      this.spawnCharacter(view.map.skeleton, true);
      this.mannequin.setOpacity(0.18);
    } catch (e) {
      console.error(e);
      alert(`Could not load character: ${(e as Error).message}`);
    }
  }

  // ---------------------------------------------------------------------------
  // Input
  // ---------------------------------------------------------------------------

  private bindInput(): void {
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement).tagName === 'INPUT' && (e.target as HTMLInputElement).type !== 'range') return;
      const k = e.key.toLowerCase();
      if (k === ' ') {
        this.character.jump();
        e.preventDefault();
        return;
      }
      if (k === 'p') this.togglePause();
      if (k === '.') this.stepFrame();
      this.keys.add(k);
      if (e.shiftKey) this.keys.add('shift');
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.key.toLowerCase());
      if (!e.shiftKey) this.keys.delete('shift');
    });
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    this.ctx.renderer.domElement.addEventListener('dblclick', (e) => {
      const r = this.ctx.renderer.domElement.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, this.ctx.camera);
      const hit = ray.intersectObject(this.ctx.ground)[0];
      if (hit) {
        this.speed = 0;
        this.character.moveTo(new Vec3(hit.point.x, 0, hit.point.z), this.keys.has('shift') ? 3.5 : 1.3);
      }
    });
    this.ctx.renderer.domElement.addEventListener('pointerdown', (e) => {
      if (this.gizmo.dragging) return;
      const r = this.ctx.renderer.domElement.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, this.ctx.camera);
      for (const [k, o] of Object.entries(this.targets)) {
        if (!o.visible) continue;
        if (ray.intersectObject(o, true).length) {
          this.selectGizmo(k as GizmoTarget);
          return;
        }
      }
    });
  }

  private handleKeyboard(): void {
    const k = this.keys;
    const fwd = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0);
    const rt = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0);
    const active = fwd !== 0 || rt !== 0;
    if (active) {
      // Camera-relative direction on the ground plane.
      const cam = this.ctx.camera;
      const dir = new THREE.Vector3();
      cam.getWorldDirection(dir);
      dir.y = 0;
      dir.normalize();
      const right = new THREE.Vector3(-dir.z, 0, dir.x);
      const v = dir.multiplyScalar(fwd).add(right.multiplyScalar(rt)).normalize();
      this.direction = Math.atan2(v.x, v.z);
      this.speed = k.has('shift') ? 3.8 : 1.4;
      this.applyLocomotion();
      this.keyboard.forward = 1;
    } else if (this.keyboard.forward) {
      this.keyboard.forward = 0;
      this.speed = 0;
      this.applyLocomotion();
    }
  }

  // ---------------------------------------------------------------------------
  // Frame
  // ---------------------------------------------------------------------------

  private frame(): void {
    const t0 = performance.now();
    this.timer.update();
    const dt = Math.min(0.1, this.timer.getDelta());
    this.fps += (1 / Math.max(1e-3, dt) - this.fps) * 0.05;
    this.handleKeyboard();
    if (this.demo && !this.paused) this.demo.update(dt * this.timeScale);
    if (this.gazeOrbit && !this.paused) {
      const c = this.character;
      const t = c.state.time * 0.6;
      const r = c.state.root.position;
      this.targets.gaze.position.set(r.x + Math.sin(t) * 2.2, 1.2 + Math.sin(t * 1.7) * 0.5, r.z + Math.cos(t) * 2.2);
      c.lookAt(this.gazeEnabled ? toVec(this.targets.gaze.position) : null);
    }
    this.world.timeScale = this.timeScale;
    this.world.update(dt);
    const c = this.character;
    const blink = c.state.expressions.blink ?? 0;
    this.mannequin.applyPose(c.renderPose, blink);
    if (this.loaded) this.loaded.apply(c.renderWorld, c.renderPose.rootYaw, blink, dt);
    this.debug.update();
    this.gait.record();
    this.updateCamera(dt);
    this.ctx.controls.update();
    this.ctx.renderer.render(this.ctx.scene, this.ctx.camera);
    if (t0 - this.lastInspector > 100) {
      this.lastInspector = t0;
      this.inspector.update();
      this.gait.draw();
      this.panel.refresh();
      this.updateHud();
    }
    this.frameMs = performance.now() - t0;
  }

  private updateCamera(dt: number): void {
    if (!this.followCamera) return;
    const c = this.character;
    const hips = c.renderWorld.position[0];
    const target = new THREE.Vector3(hips.x, Math.max(0.6, hips.y * 0.98), hips.z);
    const ctl = this.ctx.controls;
    const k = 1 - Math.exp(-dt * 4);
    const delta = target.clone().sub(ctl.target).multiplyScalar(k);
    ctl.target.add(delta);
    this.ctx.camera.position.add(delta);
    // Shadow camera follows.
    const sun = this.ctx.sun;
    sun.position.set(hips.x + 4, 8, hips.z + 3);
    sun.target.position.set(hips.x, 0, hips.z);
    this.lastCam.copy(target);
  }

  private updateHud(): void {
    const c = this.character;
    const loc = c.state.locomotion;
    const g = loc.gait;
    const feet = loc.feet.map((f) => `${f.side === 'left' ? 'L' : 'R'} ${f.mode === 'stance' ? `● ${f.pivot}` : f.mode === 'swing' ? `○ swing ${(f.swing.progress * 100).toFixed(0)}%` : '○ air'}`).join('  ');
    const slipMax = (c.diagnostics.maxSlip * 1000).toFixed(1);
    const ik = LIMB_IDS.map((l) => `${l.replace('left', 'L').replace('right', 'R')} ${(c.state.ikWeight[l] * 100).toFixed(0)}%`).join(' ');
    this.hud.innerHTML = `
      <div><b>${c.state.mode}</b> · ${c.state.root.speed.toFixed(2)} m/s · ${loc.runBlend > 0.5 ? 'run' : loc.engaged ? 'walk' : 'stand'} (run blend ${loc.runBlend.toFixed(2)})</div>
      <div>cadence ${g.cadence.toFixed(2)} steps/s · step ${g.stepLength.toFixed(2)} m · duty ${g.duty.toFixed(2)} · phase ${loc.phase.toFixed(2)}${g.flightTime > 0.005 ? ` · flight ${(g.flightTime * 1000).toFixed(0)} ms` : ''}</div>
      <div>${feet}</div>
      <div>planted slip (4 s max) <b data-testid="slip">${slipMax}</b> mm · balance margin ${Number.isFinite(c.state.body.balanceMargin) ? `${(c.state.body.balanceMargin * 100).toFixed(1)} cm` : 'airborne'} · exertion ${c.state.body.exertion.toFixed(2)}</div>
      <div>IK ${ik}</div>
      <div>sim tick ${c.diagnostics.tickMs.toFixed(2)} ms · frame ${this.frameMs.toFixed(1)} ms · ${this.fps.toFixed(0)} fps${this.paused ? ' · <b>PAUSED</b>' : ''}${this.timeScale !== 1 ? ` · ×${this.timeScale.toFixed(2)}` : ''}</div>
      ${this.demo ? `<div class="demo-line">demo: ${this.demo.status}</div>` : ''}`;
  }
}

function toVec(v: THREE.Vector3): Vec3 {
  return new Vec3(v.x, v.y, v.z);
}
