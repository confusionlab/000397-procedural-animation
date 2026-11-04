import type { App } from '../App';

interface Cue {
  t: number;
  label: string;
  run: (app: App) => void;
}

/**
 * Phase-3 composition demonstration. Over ~17 s the character walks while
 * independently: tracking a moving gaze target, changing arm-swing
 * intensity, changing energy, changing speed, and moving its right hand
 * FK → IK (carrying a target in front of the chest) → FK — all while the
 * planted feet stay locked. The planted-slip peak is reported at the end.
 */
export class CompositionDemo {
  t = 0;
  status = 'starting';
  peakSlip = 0;
  done = false;
  private cue = 0;
  private carrying = false;
  private readonly cues: Cue[] = [
    { t: 0, label: 'walk 1.2 m/s + gaze tracking an orbiting target', run: (a) => {
      a.setSpeed(1.2);
      a.gazeEnabled = true;
      a.gazeOrbit = true;
      a.applyInteractionState();
    } },
    { t: 2.5, label: 'arm swing weight → 1.7', run: (a) => a.character.setAtomWeight('armSwing', 1.7) },
    { t: 4.5, label: 'energy → 0.9 (brisk)', run: (a) => a.character.setStyle({ energy: 0.9 }) },
    { t: 6, label: 'speed → 1.8 m/s', run: (a) => a.setSpeed(1.8) },
    { t: 7.5, label: 'right hand FK → IK (carry in front of chest)', run: () => { this.carrying = true; } },
    { t: 10.5, label: 'right hand IK → FK (release)', run: (a) => {
      this.carrying = false;
      a.reachActive.rightHand = false;
      a.applyInteractionState();
    } },
    { t: 11.5, label: 'arm swing → 0.4, energy → 0.25, speed → 0.9', run: (a) => {
      a.character.setAtomWeight('armSwing', 0.4);
      a.character.setStyle({ energy: 0.25 });
      a.setSpeed(0.9);
    } },
    { t: 14.5, label: 'stop', run: (a) => a.setSpeed(0) },
    { t: 17, label: 'done', run: () => { this.done = true; } },
  ];

  constructor(readonly app: App) {
    app.character.resetSlipStats();
  }

  update(dt: number): void {
    if (this.done) return;
    this.t += dt;
    const a = this.app;
    while (this.cue < this.cues.length && this.t >= this.cues[this.cue].t) {
      const c = this.cues[this.cue++];
      c.run(a);
      this.status = `${c.t.toFixed(1)}s ${c.label}`;
    }
    if (this.carrying) {
      // Carry target rides with the body, in front of the right chest.
      const r = a.character.state.root;
      const yaw = r.yaw;
      const x = -0.18, z = 0.42, y = 1.12 * (a.character.skeleton.proportions.height / 1.75);
      a.targets.rightHand.position.set(r.position.x + x * Math.cos(yaw) + z * Math.sin(yaw), y, r.position.z - x * Math.sin(yaw) + z * Math.cos(yaw));
      a.reachActive.rightHand = true;
      a.applyInteractionState();
    }
    this.peakSlip = Math.max(this.peakSlip, a.character.diagnostics.slip[0], a.character.diagnostics.slip[1]);
    if (this.done) this.status = `done — peak planted-foot slip ${(this.peakSlip * 1000).toFixed(1)} mm`;
  }
}
