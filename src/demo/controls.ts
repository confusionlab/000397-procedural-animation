import type { ProceduralCharacter } from '../engine/Character';
import type { MotionParameters, Style } from '../engine/motion/parameters';
import type { Limb } from '../engine/rig/RigAdapter';

export interface DebugOptions {
  skeleton: boolean;
  axes: boolean;
  targets: boolean;
  contacts: boolean;
  com: boolean;
  support: boolean;
  follow: boolean;
}

export interface DemoActions {
  reset(): void;
  step(): void;
  home(): void;
  importVRM(file: File): Promise<void>;
}

const icons = {
  pause: '<path d="M8 5v14M16 5v14"/>',
  play: '<path d="m8 5 11 7-11 7Z"/>',
  step: '<path d="m5 5 10 7-10 7ZM19 5v14"/>',
  reset: '<path d="M4 10a8 8 0 1 1 1 8M4 4v6h6"/>',
  home: '<path d="m3 11 9-8 9 8M6 9v12h12V9M10 21v-7h4v7"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5"/>',
  sliders: '<path d="M4 7h16M4 17h16M8 4v6M16 14v6"/>',
};

function icon(name: keyof typeof icons): string {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
}

interface SliderOptions {
  id: string;
  label: string;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  description?: string;
  read(): number;
  write(value: number): void;
}

export class DemoControls {
  readonly viewport: HTMLElement;
  readonly debug: DebugOptions = {
    skeleton: false, axes: false, targets: true, contacts: true,
    com: false, support: false, follow: true,
  };
  paused = false;
  targetMode: 'follow' | 'anchor' = 'follow';
  private readonly app: HTMLElement;
  private readonly refreshers: (() => void)[] = [];
  private elapsedFrames = 0;
  private telemetryElapsed = 100;
  private frameTotal = 0;
  private frameSamples = 0;
  private uploading = false;
  private selectedTab = 0;

  constructor(private readonly character: ProceduralCharacter, private readonly actions: DemoActions) {
    const app = document.getElementById('app');
    if (!app) throw new Error('The motion laboratory requires an #app element.');
    this.app = app;
    character.setDesiredVelocity(1.2);
    app.innerHTML = `
      <a class="skip-link" href="#lab-controls">Skip to motion controls</a>
      <div class="laboratory">
        <header class="lab-header">
          <a class="brand" href="#" aria-label="Atomic motion laboratory home"><span class="brand-mark" aria-hidden="true">A<span>·</span></span><span class="brand-name">ATOMIC<span class="brand-divider">/</span><span class="brand-subtitle">MOTION LABORATORY</span></span></a>
          <div class="header-meta"><span class="live-badge"><i></i> ENGINE LIVE</span><span class="version-label">PROCEDURAL HUMAN · V.01</span></div>
          <button class="controls-toggle" type="button" aria-label="Toggle motion controls" aria-controls="lab-controls" aria-expanded="false">${icon('sliders')}<span>Controls</span></button>
        </header>
        <div class="lab-workspace">
          <main class="stage-column" id="main-content">
            <div class="stage-heading"><div><p class="eyebrow">THE HUMAN, DECONSTRUCTED</p><h1>Movement from <em>first principles.</em></h1></div><span class="experiment-id">EXPERIMENT <b>001</b></span></div>
            <section class="scene" aria-label="Interactive procedural character scene">
              <div class="viewport" data-testid="viewport" role="img" aria-label="Live 3D procedural mannequin. Drag to orbit, scroll to zoom, and drag visible hand targets to reach."></div>
              <div class="scene-top"><span class="scene-label"><i></i> LIVE SIMULATION</span><span class="scene-coordinate">Y-UP <span> / </span> METERS</span></div>
              <div class="scene-caption"><span class="scene-index">01</span><div><strong>Canonical human</strong><span data-readout="rig-description">Coordinated rules. No animation clips.</span></div></div>
              <div class="scene-tools"><button class="icon-button" type="button" data-action="home" title="Reset camera to home view" aria-label="Reset camera to home view">${icon('home')}</button><span class="axis-key" aria-hidden="true"><b>Y</b><span>↗</span> X <small>Z</small></span></div>
              <div class="scene-bottom"><span class="orbit-hint">DRAG TO ORBIT <span>·</span> SCROLL TO ZOOM</span><span class="scene-performance"><b data-readout="frame-ms">0.0</b> ms <i>/</i> <b data-readout="fps">0</b> fps</span></div>
            </section>
            <section class="metrics" aria-label="Live engine metrics">
              <article class="metric"><span class="metric-label">01 / VELOCITY</span><div><strong data-readout="velocity">0.00</strong><span>m/s</span></div><small>Actual world-space speed</small></article>
              <article class="metric"><span class="metric-label">02 / GAIT PHASE</span><div><strong data-testid="phase" data-readout="phase">0.000</strong><span>cycle</span></div><small data-readout="gait-label">Coordinated locomotion</small></article>
              <article class="metric"><span class="metric-label">03 / CONTACT ERROR</span><div><strong data-testid="contact-error" data-readout="contact-error">0.00</strong><span>mm</span></div><small>Foot-to-anchor distance</small></article>
              <article class="metric"><span class="metric-label">04 / SUPPORT</span><div><strong data-readout="support">2</strong><span>contacts</span></div><small data-readout="support-error">COM offset 0.0 mm</small></article>
            </section>
            <section class="transport" aria-label="Simulation playback and gait timeline">
              <div class="transport-top"><div class="playback-buttons"><button type="button" class="play-button" data-action="pause" aria-label="Pause simulation" aria-pressed="false">${icon('pause')}</button><button type="button" class="icon-button" data-action="step" aria-label="Step simulation one fixed frame" title="Step one frame (.)">${icon('step')}</button><button type="button" class="icon-button" data-action="reset" aria-label="Reset simulation" title="Reset simulation">${icon('reset')}</button></div><div class="transport-state"><i></i><span data-readout="playback">RUNNING</span></div><div class="timecode"><b data-readout="elapsed">00:00.00</b><span><span data-readout="frames">000000</span> FRAMES</span></div></div>
              <div class="timeline" role="group" aria-label="Live gait cycle and foot contact phases"><div class="timeline-ruler"><span>GAIT CYCLE</span><span>0.00</span><span>0.25</span><span>0.50</span><span>0.75</span><span>1.00</span></div><div class="foot-track"><span class="foot-label">L FOOT</span><div class="phase-track" data-track="left"><span class="stance-band"></span><span class="phase-cursor"></span></div><output data-readout="left-contact">STANCE</output></div><div class="foot-track"><span class="foot-label">R FOOT</span><div class="phase-track" data-track="right"><span class="stance-band"></span><span class="phase-cursor"></span></div><output data-readout="right-contact">STANCE</output></div><div class="timeline-legend"><span><i></i> GROUND CONTACT</span><span><i></i> SWING</span><span class="keyboard-hint"><kbd>SPACE</kbd> pause <kbd>.</kbd> step</span></div></div>
            </section>
            <footer class="stage-footer"><span>NO KEYFRAMES. NO CLIPS. <b>JUST RULES.</b></span><span>120 Hz FIXED SIMULATION</span></footer>
          </main>
          <aside class="control-panel" id="lab-controls" aria-label="Character configuration">
            <div class="panel-heading"><div><p class="eyebrow">CONTROL ROOM</p><h2>Shape the motion<span>.</span></h2></div><span class="panel-number">/ 01</span></div>
            <div class="control-tabs" role="tablist" aria-label="Control categories"><button type="button" role="tab" id="tab-motion" aria-controls="panel-motion" aria-selected="true" tabindex="0">Motion</button><button type="button" role="tab" id="tab-atoms" aria-controls="panel-atoms" aria-selected="false" tabindex="-1">Atoms <span>${character.atoms.length}</span></button><button type="button" role="tab" id="tab-rig" aria-controls="panel-rig" aria-selected="false" tabindex="-1">Rig</button></div>
            <div class="panel-scroll"><div id="panel-motion" role="tabpanel" aria-labelledby="tab-motion" tabindex="0"></div><div id="panel-atoms" role="tabpanel" aria-labelledby="tab-atoms" tabindex="0" hidden></div><div id="panel-rig" role="tabpanel" aria-labelledby="tab-rig" tabindex="0" hidden></div></div>
            <div class="panel-status"><span class="status-dot"></span><p data-testid="status" role="status" aria-live="polite" aria-atomic="true">All systems ready. Make it move.</p></div>
          </aside>
        </div>
      </div>`;
    this.viewport = this.element<HTMLElement>('[data-testid="viewport"]');
    this.buildMotion();
    this.buildAtoms();
    this.buildRig();
    this.bindNavigation();
    this.bindPlayback();
    this.renderTelemetry(0);
  }

  update(frameMs: number): void {
    this.elapsedFrames++;
    const duration = Number.isFinite(frameMs) && frameMs > 0 ? frameMs : 0;
    this.frameTotal += duration;
    this.frameSamples++;
    this.telemetryElapsed += duration;
    if (this.telemetryElapsed < 100) return;
    this.renderTelemetry(this.frameSamples ? this.frameTotal / this.frameSamples : 0);
    this.telemetryElapsed = 0;
    this.frameTotal = 0;
    this.frameSamples = 0;
  }

  setMessage(message: string, error = false): void {
    const status = this.element<HTMLElement>('[data-testid="status"]');
    status.textContent = message;
    status.parentElement?.classList.toggle('is-error', error);
  }

  private element<ElementType extends Element>(selector: string): ElementType {
    const element = this.app.querySelector<ElementType>(selector);
    if (!element) throw new Error(`Missing laboratory element: ${selector}`);
    return element;
  }

  private section(panel: string, number: string, title: string, description?: string): HTMLElement {
    const section = document.createElement('section');
    section.className = 'control-section';
    const heading = document.createElement('h3');
    heading.innerHTML = `<span>${number}</span>`;
    heading.append(document.createTextNode(title));
    section.append(heading);
    if (description) {
      const paragraph = document.createElement('p');
      paragraph.className = 'section-description';
      paragraph.textContent = description;
      section.append(paragraph);
    }
    this.element(`#panel-${panel}`).append(section);
    return section;
  }

  private slider(parent: HTMLElement, options: SliderOptions): HTMLInputElement {
    const field = document.createElement('div');
    field.className = 'slider-field';
    const label = document.createElement('label');
    label.htmlFor = options.id;
    label.textContent = options.label;
    const output = document.createElement('output');
    output.htmlFor = options.id;
    output.id = `${options.id}-value`;
    if (options.id === 'speed') output.dataset.testid = 'speed-value';
    const input = document.createElement('input');
    input.type = 'range';
    input.id = options.id;
    input.min = String(options.min);
    input.max = String(options.max);
    input.step = String(options.step ?? 0.01);
    input.setAttribute('aria-label', options.label);
    if (options.description) {
      label.title = options.description;
      const description = document.createElement('span');
      description.className = 'sr-only';
      description.id = `${options.id}-description`;
      description.textContent = options.description;
      input.setAttribute('aria-describedby', description.id);
      field.append(description);
    }
    const refresh = (): void => {
      const value = options.read();
      if (document.activeElement !== input) input.value = String(value);
      const precision = (options.step ?? 0.01) >= 1 ? 0 : (options.step ?? 0.01) >= 0.1 ? 1 : 2;
      output.textContent = `${value.toFixed(precision)}${options.unit ? ` ${options.unit}` : ''}`;
      input.setAttribute('aria-valuetext', output.textContent);
      input.style.setProperty('--fill', `${Math.max(0, Math.min(100, (value - options.min) / (options.max - options.min) * 100))}%`);
    };
    input.addEventListener('input', () => { options.write(input.valueAsNumber); refresh(); });
    const row = document.createElement('div');
    row.className = 'field-label';
    row.append(label, output);
    field.append(row, input);
    parent.append(field);
    this.refreshers.push(refresh);
    refresh();
    return input;
  }

  private toggle(parent: HTMLElement, id: string, label: string, read: () => boolean, write: (value: boolean) => void, description?: string): void {
    const row = document.createElement('label');
    row.className = 'toggle-field';
    row.htmlFor = id;
    const text = document.createElement('span');
    text.textContent = label;
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = id;
    input.setAttribute('aria-label', label);
    const track = document.createElement('span');
    track.className = 'toggle-track';
    track.setAttribute('aria-hidden', 'true');
    row.append(text, input, track);
    if (description) row.title = description;
    input.checked = read();
    input.addEventListener('change', () => write(input.checked));
    this.refreshers.push(() => { input.checked = read(); });
    parent.append(row);
  }

  private parameter(parent: HTMLElement, key: keyof MotionParameters, label: string, min: number, max: number, step = 0.01, unit?: string): void {
    this.slider(parent, { id: `param-${key}`, label, min, max, step, unit,
      read: () => this.character.parameters[key],
      write: value => { this.character.parameters[key] = value; },
    });
  }

  private buildMotion(): void {
    const locomotion = this.section('motion', '01', 'Locomotion', 'One shared rhythm. Every part connected.');
    const presets = document.createElement('div');
    presets.className = 'segmented-control motion-presets';
    presets.setAttribute('role', 'group');
    presets.setAttribute('aria-label', 'Desired speed presets');
    for (const [label, speed] of [['Idle', 0], ['Walk', 1.2], ['Run', 3.4]] as const) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.setAttribute('aria-label', `${label} at ${speed} meters per second`);
      button.addEventListener('click', () => { this.character.setDesiredVelocity(speed); this.refreshControls(); });
      this.refreshers.push(() => { button.setAttribute('aria-pressed', String(Math.abs(this.character.gait.desiredSpeed - speed) < 0.001)); });
      presets.append(button);
    }
    locomotion.append(presets);
    this.slider(locomotion, { id: 'speed', label: 'Desired speed', min: 0, max: 4.5, step: 0.1, unit: 'm/s', read: () => this.character.gait.desiredSpeed, write: value => this.character.setDesiredVelocity(value) });
    this.slider(locomotion, { id: 'heading', label: 'Heading', min: -180, max: 180, step: 1, unit: '°', read: () => this.character.gait.desiredHeading * 180 / Math.PI, write: value => this.character.setMovementDirection(value * Math.PI / 180) });
    this.parameter(locomotion, 'responsiveness', 'Responsiveness', 0.2, 10, 0.1);
    this.parameter(locomotion, 'stride', 'Stride length', 0.4, 1.8, 0.01, '×');
    this.parameter(locomotion, 'cadence', 'Cadence', 0.4, 2, 0.01, '×');
    const style = this.section('motion', '02', 'Character', 'Same mechanics. A different personality.');
    for (const [key, label] of [['energy', 'Energy'], ['relaxation', 'Relaxation'], ['confidence', 'Confidence'], ['exaggeration', 'Exaggeration']] as const satisfies readonly (readonly [keyof Style, string])[]) {
      this.slider(style, { id: `style-${key}`, label, min: 0, max: 1, read: () => this.character.style[key], write: value => this.character.setStyle({ [key]: value }) });
    }
    const articulation = this.section('motion', '03', 'Articulation');
    this.parameter(articulation, 'armSwing', 'Arm swing', 0, 2);
    this.parameter(articulation, 'pelvisSway', 'Pelvis sway', 0, 2);
    this.parameter(articulation, 'torsoRotation', 'Torso rotation', 0, 2);
    this.parameter(articulation, 'headStability', 'Head stability', 0, 1);
  }

  private buildAtoms(): void {
    const section = this.section('atoms', '01', 'Motion atoms', 'Independent intentions, composed into one body. Disable an atom to reveal its responsibility.');
    const legend = document.createElement('div');
    legend.className = 'atom-legend';
    legend.innerHTML = '<span><i></i> SHARED GAIT</span><span>WEIGHT / 0—1</span>';
    section.append(legend);
    for (const atom of this.character.atoms) {
      const card = document.createElement('article');
      card.className = 'atom-card';
      const description = document.createElement('p');
      description.className = 'atom-responsibility';
      description.id = `atom-${atom.id}-responsibility`;
      description.textContent = atom.responsibility;
      this.toggle(card, `atom-${atom.id}`, atom.label, () => atom.enabled, value => this.character.setAtomEnabled(atom.id, value), atom.responsibility);
      card.querySelector('input')?.setAttribute('aria-describedby', description.id);
      const metadata = document.createElement('div');
      metadata.className = 'atom-metadata';
      const regions = document.createElement('span');
      regions.textContent = atom.regions.join(' + ');
      const output = document.createElement('span');
      output.textContent = atom.output;
      if (atom.coordinated) regions.classList.add('is-coordinated');
      metadata.append(regions, output);
      card.append(metadata, description);
      const weight = this.slider(card, { id: `weight-${atom.id}`, label: `${atom.label} weight`, min: 0, max: 1,
        read: () => atom.weight, write: value => this.character.setAtomWeight(atom.id, value),
      });
      this.refreshers.push(() => { card.classList.toggle('is-disabled', !atom.enabled); weight.disabled = !atom.enabled; });
      section.append(card);
    }
  }

  private buildRig(): void {
    const ik = this.section('rig', '01', 'Inverse kinematics', 'Blend each limb between free motion and a solved target.');
    for (const [limb, label] of [['leftHand', 'Left hand IK'], ['rightHand', 'Right hand IK'], ['leftFoot', 'Left leg IK'], ['rightFoot', 'Right leg IK']] as const satisfies readonly (readonly [Limb, string])[]) {
      this.slider(ik, { id: `ik-${limb}`, label, min: 0, max: 1, read: () => this.character.limbs[limb].requested, write: value => this.character.setIKWeight(limb, value) });
    }
    const reach = document.createElement('button');
    reach.type = 'button';
    reach.className = 'outline-button reach-button';
    reach.textContent = '↗ Reach with left hand';
    reach.addEventListener('click', () => { this.character.setIKWeight('leftHand', this.character.limbs.leftHand.requested > 0 ? 0 : 1); this.refreshControls(); });
    this.refreshers.push(() => { reach.setAttribute('aria-pressed', String(this.character.limbs.leftHand.requested > 0)); });
    ik.append(reach);
    const modeLabel = document.createElement('p');
    modeLabel.className = 'control-label';
    modeLabel.textContent = 'Hand target space';
    const modes = document.createElement('div');
    modes.className = 'segmented-control';
    modes.setAttribute('role', 'group');
    modes.setAttribute('aria-label', 'Hand target space');
    for (const [mode, label] of [['follow', 'Follow body'], ['anchor', 'World anchor']] as const) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.addEventListener('click', () => { this.targetMode = mode; this.refreshControls(); });
      this.refreshers.push(() => { button.setAttribute('aria-pressed', String(this.targetMode === mode)); });
      modes.append(button);
    }
    const hint = document.createElement('p');
    hint.className = 'helper-hint';
    hint.textContent = 'Enable hand IK, then drag a visible target in the scene. Follow moves with the body; World anchor keeps the reach fixed in space.';
    ik.append(modeLabel, modes, hint);
    const influence = document.createElement('p');
    influence.className = 'rig-telemetry';
    influence.dataset.readout = 'influence';
    ik.append(influence);
    const gaze = this.section('rig', '02', 'Attention & gaze');
    this.toggle(gaze, 'gaze-enabled', 'Track gaze target', () => this.character.gazeEnabled, value => { this.character.gazeEnabled = value; });
    for (const axis of ['x', 'y', 'z'] as const) {
      this.slider(gaze, { id: `gaze-${axis}`, label: `Gaze target ${axis.toUpperCase()}`, min: axis === 'y' ? 0 : -5, max: 5, step: 0.1, unit: 'm', read: () => this.character.gazeTarget[axis], write: value => { this.character.gazeTarget[axis] = value; } });
    }
    this.parameter(gaze, 'gazeHead', 'Gaze · head weight', 0, 1);
    this.parameter(gaze, 'gazeTorso', 'Gaze · torso weight', 0, 1);
    const physics = this.section('rig', '03', 'Physical response');
    this.parameter(physics, 'mass', 'Body mass', 25, 150, 1, 'kg');
    this.parameter(physics, 'gravity', 'Gravity', 1, 20, 0.01, 'm/s²');
    this.parameter(physics, 'stiffness', 'Spring stiffness', 20, 400, 1);
    this.parameter(physics, 'damping', 'Spring damping', 1, 80, 1);
    this.parameter(physics, 'balance', 'Balance correction', 0, 1);
    const debug = this.section('rig', '04', 'Scene overlays');
    const debugLabels: [keyof DebugOptions, string][] = [
      ['skeleton', 'Skeleton'], ['axes', 'Joint axes'], ['targets', 'IK targets'],
      ['contacts', 'Foot contacts'], ['com', 'Center of mass'], ['support', 'Support geometry'], ['follow', 'Camera follows body'],
    ];
    for (const [key, label] of debugLabels) this.toggle(debug, `debug-${key}`, label, () => this.debug[key], value => { this.debug[key] = value; });
    const telemetry = document.createElement('p');
    telemetry.className = 'rig-telemetry';
    telemetry.dataset.readout = 'com';
    debug.append(telemetry);
    const model = this.section('rig', '05', 'Bring your own body', 'VRM 1.0 retarget preview. Different limb ratios may slide; contact diagnostics describe the canonical rig, not the imported mesh.');
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.vrm';
    input.id = 'vrm-file';
    input.className = 'sr-only';
    input.setAttribute('aria-label', 'Import a humanoid VRM file');
    const upload = document.createElement('button');
    upload.type = 'button';
    upload.className = 'outline-button upload-button';
    upload.innerHTML = `${icon('upload')}<span>Import .vrm model</span><span class="file-tag">LOCAL</span>`;
    upload.addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (file) void this.importModel(file, upload);
    });
    model.append(input, upload);
  }

  private async importModel(file: File, button: HTMLButtonElement): Promise<void> {
    if (this.uploading) return;
    if (!/\.vrm$/i.test(file.name)) { this.setMessage('Choose a .vrm humanoid model file.', true); return; }
    this.uploading = true;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    this.setMessage(`Mapping ${file.name}…`);
    try {
      await this.actions.importVRM(file);
      this.setMessage(`Loaded ${file.name} · retarget preview; contact metrics remain canonical.`);
      this.element<HTMLElement>('[data-readout="rig-description"]').textContent = file.name;
    } catch (error: unknown) {
      this.setMessage(`Import failed: ${error instanceof Error ? error.message : String(error)}`, true);
    } finally {
      this.uploading = false;
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  }

  private bindNavigation(): void {
    this.element('.brand').addEventListener('click', event => { event.preventDefault(); this.actions.home(); });
    const toggle = this.element<HTMLButtonElement>('.controls-toggle');
    toggle.addEventListener('click', () => {
      const open = toggle.getAttribute('aria-expanded') !== 'true';
      toggle.setAttribute('aria-expanded', String(open));
      this.app.classList.toggle('controls-open', open);
      if (open) this.element<HTMLButtonElement>('[role="tab"][aria-selected="true"]').focus();
    });
    const tabs = [...this.app.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const select = (index: number): void => {
      this.selectedTab = index;
      tabs.forEach((tab, current) => {
        const selected = current === index;
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
        this.element<HTMLElement>(`#${tab.getAttribute('aria-controls')}`).hidden = !selected;
      });
    };
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => select(index));
      tab.addEventListener('keydown', event => {
        let next = this.selectedTab;
        if (event.key === 'ArrowRight') next = (next + 1) % tabs.length;
        else if (event.key === 'ArrowLeft') next = (next + tabs.length - 1) % tabs.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = tabs.length - 1;
        else return;
        event.preventDefault();
        select(next);
        tabs[next].focus();
      });
    });
  }

  private bindPlayback(): void {
    this.element('[data-action="pause"]').addEventListener('click', () => this.pause());
    this.element('[data-action="step"]').addEventListener('click', () => this.step());
    this.element('[data-action="reset"]').addEventListener('click', () => {
      this.actions.reset();
      this.elapsedFrames = 0;
      this.setMessage('Simulation reset. Ready for another experiment.');
      this.renderTelemetry(0);
    });
    this.element('[data-action="home"]').addEventListener('click', () => this.actions.home());
    document.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return;
      if (event.code === 'Space' || event.key === ' ') {
        if (target instanceof Element && target.closest('button, a')) return;
        event.preventDefault();
        this.pause();
      }
      if (event.key === '.') { event.preventDefault(); this.step(); }
    });
  }

  private pause(): void {
    this.paused = !this.paused;
    this.refreshPlayback();
  }

  private step(): void {
    this.paused = true;
    this.actions.step();
    this.renderTelemetry(0);
  }

  private refreshPlayback(): void {
    const button = this.element<HTMLButtonElement>('[data-action="pause"]');
    const label = this.paused ? 'Resume simulation' : 'Pause simulation';
    button.setAttribute('aria-label', label);
    button.title = `${label} (Space)`;
    button.setAttribute('aria-pressed', String(this.paused));
    const state = this.paused ? 'paused' : 'running';
    if (button.dataset.state !== state) {
      button.innerHTML = icon(this.paused ? 'play' : 'pause');
      button.dataset.state = state;
    }
    this.element<HTMLElement>('[data-readout="playback"]').textContent = state.toUpperCase();
    this.element('.transport-state').classList.toggle('is-paused', this.paused);
  }

  private refreshControls(): void {
    for (const refresh of this.refreshers) refresh();
  }

  private renderTelemetry(frameMs: number): void {
    const character = this.character;
    const velocity = character.gait.velocity.length();
    const phase = ((character.gait.phase % 1) + 1) % 1;
    const seconds = Math.max(0, character.time);
    const time = `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toFixed(2).padStart(5, '0')}`;
    const com = character.balance.centerOfMass;
    const values: Record<string, string> = {
      velocity: velocity.toFixed(2), phase: phase.toFixed(3),
      'contact-error': (character.contactError * 1000).toFixed(2),
      support: String(character.balance.supportCount),
      'support-error': `COM offset ${(character.balance.supportError * 1000).toFixed(1)} mm`,
      'gait-label': velocity < 0.05 ? 'Idle · breathing & balance' : character.gait.gait.run > 0.5 ? 'Running · flight & contact' : 'Walking · stance & swing',
      'frame-ms': frameMs.toFixed(1), fps: frameMs > 0 ? String(Math.round(1000 / frameMs)) : '—',
      elapsed: time, frames: String(this.elapsedFrames).padStart(6, '0'),
      com: `COM  X ${com.x.toFixed(2)}  /  Y ${com.y.toFixed(2)}  /  Z ${com.z.toFixed(2)} m`,
      influence: `SOLVED IK · HAND L ${character.limbs.leftHand.influence.toFixed(2)} / R ${character.limbs.rightHand.influence.toFixed(2)} · LEG L ${character.limbs.leftFoot.influence.toFixed(2)} / R ${character.limbs.rightFoot.influence.toFixed(2)}`,
    };
    for (const [key, value] of Object.entries(values)) this.element<HTMLElement>(`[data-readout="${key}"]`).textContent = value;
    for (const side of ['left', 'right'] as const) {
      const foot = character.gait.feet[side];
      const output = this.element<HTMLOutputElement>(`[data-readout="${side}-contact"]`);
      output.textContent = foot.contact ? 'STANCE' : 'SWING';
      output.dataset.contact = String(foot.contact);
      output.title = `Phase ${foot.phase.toFixed(3)} · swing ${foot.swing.toFixed(3)}`;
      const track = this.element<HTMLElement>(`[data-track="${side}"]`);
      track.style.setProperty('--phase', `${((foot.phase % 1 + 1) % 1) * 100}%`);
      track.style.setProperty('--stance', `${foot.duty * 100}%`);
      track.dataset.contact = String(foot.contact);
      track.setAttribute('aria-label', `${side} foot ${foot.contact ? 'ground contact' : 'swing'}, phase ${foot.phase.toFixed(2)}`);
    }
    this.refreshPlayback();
    this.refreshControls();
  }
}
