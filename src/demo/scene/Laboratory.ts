import {
  ACESFilmicToneMapping, AmbientLight, AxesHelper, BufferGeometry, CanvasTexture, CircleGeometry, Color,
  DirectionalLight, Float32BufferAttribute, Fog, GridHelper, Group, HemisphereLight, Line,
  LineBasicMaterial, LineLoop, Mesh, MeshBasicMaterial, MeshStandardMaterial, PCFSoftShadowMap,
  PerspectiveCamera, PlaneGeometry, Raycaster, RepeatWrapping, RingGeometry, Scene, SkeletonHelper,
  SphereGeometry, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import type { ProceduralCharacter } from '../../engine/Character';
import type { Limb } from '../../engine/rig/RigAdapter';
import type { VRMCharacter } from '../../engine/rig/vrm';
import type { DemoControls } from '../controls';
import { WalkReference } from './WalkReference';
import { HumanSkin } from '../character/HumanSkin';

export class Laboratory {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(34, 1, 0.05, 200);
  readonly renderer: WebGLRenderer;
  readonly orbit: OrbitControls;
  readonly mannequin: HumanSkin;
  readonly skeleton: SkeletonHelper;
  readonly transform: TransformControls;
  private readonly targetGroup = new Group();
  private readonly diagnostics = new Group();
  private readonly targets = new Map<Limb | 'gaze', Mesh>();
  private readonly contacts: Mesh[] = [];
  private readonly com: Mesh;
  private readonly capture: Mesh;
  private readonly comLine: Line;
  private readonly support: LineLoop;
  private readonly stage: Mesh;
  private readonly grid: GridHelper;
  private readonly groundTexture: CanvasTexture;
  private readonly raycaster = new Raycaster();
  private readonly pointer = new Vector2();
  private readonly previousRoot = new Vector3();
  private readonly offset = new Vector3();
  private readonly scratch = new Vector3();
  private imported?: VRMCharacter;
  private reference?: WalkReference;
  private comparing = false;
  private compareButton?: HTMLButtonElement;
  private disposed = false;
  private readonly resizeObserver: ResizeObserver;

  constructor(readonly character: ProceduralCharacter, readonly ui: DemoControls, human: HumanSkin) {
    this.scene.background = new Color('#1c2225');
    this.scene.fog = new Fog('#1c2225', 12, 34);
    this.renderer = new WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.25;
    this.renderer.domElement.setAttribute('aria-label', 'Interactive procedural humanoid viewport');
    this.renderer.domElement.setAttribute('data-testid', 'scene-canvas');
    ui.viewport.prepend(this.renderer.domElement);
    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    this.orbit.minDistance = 2.2; this.orbit.maxDistance = 14;
    this.orbit.maxPolarAngle = Math.PI * 0.49;
    this.home();
    const compare = document.createElement('button');
    this.compareButton = compare;
    compare.title = 'Same human mesh; captured motion is synchronized to the procedural stride phase.';
    compare.type = 'button'; compare.className = 'walk-reference-toggle';
    compare.textContent = 'Compare real walk / run'; compare.setAttribute('aria-pressed', 'false');
    ui.viewport.append(compare);
    compare.addEventListener('click', async () => {
      compare.disabled = true;
      try {
        if (!this.reference) {
          this.reference = await WalkReference.load(character.rig.legLength);
          if (this.disposed) { this.reference.dispose(); return; }
          this.scene.add(this.reference.display);
        }
        this.comparing = !this.comparing;
        this.reference.display.visible = this.comparing;
        compare.setAttribute('aria-pressed', String(this.comparing));
        compare.textContent = this.comparing ? 'CMU capture · rust shorts / procedural · blue shorts' : 'Compare real walk / run';
        this.home();
      } catch (error) { ui.setMessage(String(error), true); }
      finally { compare.disabled = false; }
    });
    this.scene.add(new HemisphereLight('#e0e9f3', '#2e383e', 1.7), new AmbientLight('#a4b8c0', 0.45));
    const key = new DirectionalLight('#fff1d6', 3.5);
    key.position.set(3, 6, 4); key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048); key.shadow.camera.left = -4; key.shadow.camera.right = 4;
    key.shadow.camera.top = 4; key.shadow.camera.bottom = -4; key.shadow.camera.near = 0.1; key.shadow.camera.far = 16;
    key.shadow.normalBias = 0.015; key.shadow.bias = -0.00015;
    this.scene.add(key, key.target);
    const rim = new DirectionalLight('#d7edd0', 1.6); rim.position.set(-4, 3, -2); this.scene.add(rim);
    const ground = document.createElement('canvas'); ground.width = ground.height = 128;
    const paint = ground.getContext('2d')!;
    paint.fillStyle = '#11191d'; paint.fillRect(0, 0, 128, 128);
    paint.strokeStyle = '#293a42'; paint.lineWidth = 1;
    paint.beginPath(); paint.moveTo(64, 0); paint.lineTo(64, 128); paint.moveTo(0, 64); paint.lineTo(128, 64); paint.stroke();
    paint.strokeStyle = '#43545a'; paint.lineWidth = 1.5;
    paint.strokeRect(0, 0, 128, 128);
    this.groundTexture = new CanvasTexture(ground);
    this.groundTexture.colorSpace = SRGBColorSpace;
    this.groundTexture.wrapS = this.groundTexture.wrapT = RepeatWrapping;
    this.groundTexture.repeat.set(20000, 20000);
    this.groundTexture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    const floor = new Mesh(new PlaneGeometry(20000, 20000), new MeshStandardMaterial({ map: this.groundTexture, roughness: 1 }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -0.004; floor.receiveShadow = true; this.scene.add(floor);
    this.grid = new GridHelper(100, 100, '#758488', '#526064');
    this.grid.position.y = 0.012; this.grid.material.transparent = true; this.grid.material.opacity = 0.32; this.scene.add(this.grid);
    this.stage = new Mesh(new RingGeometry(1.48, 1.49, 100), new MeshBasicMaterial({ color: '#66715c', transparent: true, opacity: 0.4, depthWrite: false }));
    this.stage.rotation.x = -Math.PI / 2; this.stage.position.y = 0.003; this.scene.add(this.stage);
    const origin = new Mesh(new CircleGeometry(0.015, 16), new MeshBasicMaterial({ color: '#acbd8e' }));
    origin.rotation.x = -Math.PI / 2; origin.position.y = 0.004; this.scene.add(origin);
    this.scene.add(character.rig.motionRoot);
    this.mannequin = human; this.scene.add(human.root);
    this.skeleton = new SkeletonHelper(character.rig.motionRoot);
    for (const material of Array.isArray(this.skeleton.material) ? this.skeleton.material : [this.skeleton.material]) {
      material.depthTest = false; material.transparent = true;
    }
    this.skeleton.renderOrder = 20; this.scene.add(this.skeleton);
    for (const [name, bone] of Object.entries(character.rig.bones)) {
      if (name.includes('Thumb') || name.includes('Index') || name.includes('Middle') || name.includes('Ring') || name.includes('Little')) continue;
      const axis = new AxesHelper(0.1); bone.add(axis);
      axis.userData.jointAxis = true;
    }
    for (const [name, color] of [['leftHand', '#c7f788'], ['rightHand', '#c7f788'], ['leftFoot', '#94c8df'], ['rightFoot', '#94c8df'], ['gaze', '#c7a9ff']] as const) {
      const target = new Mesh(new SphereGeometry(name === 'gaze' ? 0.045 : 0.027, 16, 12), new MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthTest: false }));
      target.name = name; target.renderOrder = 30; this.targets.set(name, target); this.targetGroup.add(target);
      const ring = new Mesh(new RingGeometry(0.047, 0.052, 32), new MeshBasicMaterial({ color, transparent: true, opacity: 0.6, side: 2, depthTest: false }));
      target.add(ring);
    }
    this.scene.add(this.targetGroup);
    this.transform = new TransformControls(this.camera, this.renderer.domElement);
    this.transform.setMode('translate'); this.transform.setSize(0.65); this.scene.add(this.transform.getHelper());
    this.transform.addEventListener('dragging-changed', event => { this.orbit.enabled = !event.value; });
    this.transform.addEventListener('objectChange', () => {
      const target = this.transform.object;
      if (!target) return;
      ui.targetMode = 'anchor';
      if (target.name === 'gaze') character.lookAt(target.position);
      else { character.setIKTarget(target.name as Limb, target.position); character.setIKWeight(target.name as Limb, 1); }
    });
    this.renderer.domElement.addEventListener('pointerdown', event => {
      if (this.transform.dragging || this.transform.axis) return;
      const bounds = this.renderer.domElement.getBoundingClientRect();
      this.pointer.set((event.clientX - bounds.left) / bounds.width * 2 - 1, -(event.clientY - bounds.top) / bounds.height * 2 + 1);
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = this.raycaster.intersectObjects([...this.targets.values()].filter(target => target.visible), false);
      if (hits[0]) this.transform.attach(hits[0].object);
    });
    for (const side of ['left', 'right'] as const) {
      const marker = new Mesh(new RingGeometry(0.07, 0.083, 32), new MeshBasicMaterial({ color: '#c4ee7a', transparent: true, opacity: 0.85, side: 2, depthWrite: false }));
      marker.rotation.x = -Math.PI / 2; marker.userData.side = side;
      this.contacts.push(marker); this.diagnostics.add(marker);
    }
    this.com = new Mesh(new SphereGeometry(0.035, 12, 10), new MeshBasicMaterial({ color: '#ffd584', depthTest: false }));
    this.capture = new Mesh(new SphereGeometry(0.023, 12, 10), new MeshBasicMaterial({ color: '#ed967e', depthTest: false }));
    this.comLine = new Line(new BufferGeometry().setFromPoints([new Vector3(), new Vector3()]), new LineBasicMaterial({ color: '#ffd584', transparent: true, opacity: 0.6, depthTest: false }));
    this.support = new LineLoop(new BufferGeometry().setAttribute('position', new Float32BufferAttribute(new Float32Array(12), 3)), new LineBasicMaterial({ color: '#c4ee7a', transparent: true, opacity: 0.7 }));
    this.diagnostics.add(this.com, this.capture, this.comLine, this.support); this.scene.add(this.diagnostics);
    this.resizeObserver = new ResizeObserver(() => this.resize()); this.resizeObserver.observe(ui.viewport);
    this.resize();
    const updateLighting = (): void => {
      key.position.copy(character.gait.position).add(this.scratch.set(3, 6, 4));
      key.target.position.copy(character.gait.position);
    };
    this.scene.onBeforeRender = updateLighting;
  }

  home(): void {
    const position = this.character.gait.position;
    this.orbit?.target.copy(position).add(new Vector3(0, 0.85, 0));
    this.camera.position.copy(position).add(new Vector3(2.6, 1.9, 3.8));
    if (this.comparing) {
      this.camera.position.copy(position).add(new Vector3(3.4, 1.7, 4.7));
      this.orbit.target.x -= 0.5;
    }
    this.camera.lookAt(this.orbit.target);
  }

  async importVRM(file: File): Promise<void> {
    const { loadVRMCharacter } = await import('../../engine/rig/vrm');
    const next = await loadVRMCharacter(file, this.character.rig);
    if (this.disposed) { next.dispose(); return; }
    if (this.imported) { this.scene.remove(this.imported.root); this.imported.dispose(); }
    this.imported = next; this.scene.add(next.root); this.mannequin.setVisible(false);
  }

  update(dt: number): void {
    const { character, ui } = this;
    const root = character.gait.position;
    this.offset.subVectors(root, this.previousRoot);
    if (ui.debug.follow) { this.camera.position.add(this.offset); this.orbit.target.add(this.offset); }
    this.previousRoot.copy(root);
    this.orbit.update();
    this.stage.position.set(root.x, 0.003, root.z);
    this.grid.position.set(Math.round(root.x / 10) * 10, 0.012, Math.round(root.z / 10) * 10);
    if (ui.targetMode === 'follow') {
      for (const side of ['left', 'right'] as const) {
        const limb: Limb = `${side}Hand`;
        if (character.interactions.active[limb]) {
          this.scratch.set(side === 'left' ? 0.42 : -0.42, 1.25, 0.40).applyQuaternion(character.gait.rotation).add(root);
          character.interactions.targets[limb].copy(this.scratch);
        }
      }
    }
    for (const [name, target] of this.targets) {
      const visible = ui.debug.targets && (name === 'gaze' ? character.gazeEnabled : name.endsWith('Foot') || character.limbs[name].requested > 0);
      target.visible = visible;
      if (name === 'gaze') target.position.copy(character.gazeTarget);
      else if (name.endsWith('Foot') && !character.interactions.active[name]) target.position.copy(character.gait.feet[name === 'leftFoot' ? 'left' : 'right'].target);
      else target.position.copy(character.interactions.targets[name]);
    }
    if (this.transform.object && !this.transform.object.visible) this.transform.detach();
    this.transform.enabled = ui.debug.targets;
    this.skeleton.visible = ui.debug.skeleton;
    this.mannequin.update(character.rig);
    this.mannequin.setVisible(!this.imported);
    for (const bone of Object.values(character.rig.bones)) for (const child of bone.children) if (child.userData.jointAxis) child.visible = ui.debug.axes;
    for (const marker of this.contacts) {
      const foot = character.gait.feet[marker.userData.side as 'left' | 'right'];
      marker.visible = ui.debug.contacts;
      marker.position.copy(foot.contact ? foot.anchor : foot.target); marker.position.y = 0.008;
      (marker.material as MeshBasicMaterial).color.set(foot.contact ? '#c4ee7a' : '#db8d78');
      marker.scale.setScalar(foot.contact ? 1 : 0.7);
    }
    this.com.visible = this.comLine.visible = ui.debug.com;
    this.capture.visible = ui.debug.com && character.balance.supported;
    this.com.position.copy(character.balance.centerOfMass);
    this.capture.position.copy(character.balance.capturePoint).setY(0.025);
    const points = this.comLine.geometry.attributes.position;
    points.setXYZ(0, this.com.position.x, this.com.position.y, this.com.position.z);
    points.setXYZ(1, this.com.position.x, 0.008, this.com.position.z); points.needsUpdate = true;
    this.comLine.geometry.computeBoundingSphere();
    this.support.visible = ui.debug.support && character.balance.supported;
    const left = character.gait.feet.left, right = character.gait.feet.right;
    const first = left.contact ? left.anchor : right.anchor;
    const second = right.contact ? right.anchor : left.anchor;
    this.scratch.subVectors(second, first); this.scratch.y = 0;
    if (this.scratch.lengthSq() < 1e-5) this.scratch.set(1, 0, 0); else this.scratch.normalize();
    this.offset.set(-this.scratch.z, 0, this.scratch.x).multiplyScalar(0.075);
    const supportPoints = this.support.geometry.attributes.position;
    supportPoints.setXYZ(0, first.x + this.offset.x - this.scratch.x * 0.06, 0.01, first.z + this.offset.z - this.scratch.z * 0.06);
    supportPoints.setXYZ(1, second.x + this.offset.x + this.scratch.x * 0.06, 0.01, second.z + this.offset.z + this.scratch.z * 0.06);
    supportPoints.setXYZ(2, second.x - this.offset.x + this.scratch.x * 0.06, 0.01, second.z - this.offset.z + this.scratch.z * 0.06);
    supportPoints.setXYZ(3, first.x - this.offset.x - this.scratch.x * 0.06, 0.01, first.z - this.offset.z - this.scratch.z * 0.06);
    supportPoints.needsUpdate = true; this.support.geometry.computeBoundingSphere();
    this.reference?.update(character);
    if (this.comparing && this.reference && this.compareButton) {
      this.compareButton.textContent = `${this.reference.kind === 'run' ? 'CMU run 35/17' : 'CMU walk 35/01'} · rust / procedural · blue`;
    }
    this.imported?.update(character.rig, dt);
    this.renderer.render(this.scene, this.camera);
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.ui.viewport;
    if (!width || !height) return;
    this.camera.aspect = width / height; this.camera.updateProjectionMatrix(); this.renderer.setSize(width, height);
  }

  dispose(): void {
    this.disposed = true; this.resizeObserver.disconnect(); this.orbit.dispose(); this.transform.dispose(); this.imported?.dispose();
    this.scene.traverse(object => {
      if (object instanceof Mesh || object instanceof Line) {
        object.geometry.dispose();
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) material.dispose();
      }
    });
    this.mannequin.dispose();
    this.reference?.dispose();
    this.groundTexture.dispose(); this.renderer.dispose();
  }
}
