import type { ProceduralCharacter } from '../../engine';

interface Sample {
  t: number;
  l: string;
  r: string;
  lp: string;
  rp: string;
  hips: number;
  speed: number;
  slip: number;
  phase: number;
}

/**
 * Scrolling gait diagram: stance bars per foot (colored by contact pivot),
 * swing/flight gaps, pelvis height and slip traces. Makes contact patterns
 * (double support vs flight) and timing directly visible.
 */
export class GaitDiagram {
  readonly canvas = document.createElement('canvas');
  private samples: Sample[] = [];
  private window = 4;

  constructor(readonly character: ProceduralCharacter) {
    this.canvas.className = 'gait-canvas';
    this.canvas.width = 340 * 2;
    this.canvas.height = 150 * 2;
  }

  record(): void {
    const c = this.character;
    const loc = c.state.locomotion;
    const t = c.state.time;
    const last = this.samples[this.samples.length - 1];
    if (last && t - last.t < 1 / 90) return;
    if (last && t < last.t) this.samples = [];
    this.samples.push({
      t,
      l: loc.feet[0].mode,
      r: loc.feet[1].mode,
      lp: loc.feet[0].pivot,
      rp: loc.feet[1].pivot,
      hips: c.world.position[0].y,
      speed: c.state.root.speed,
      slip: Math.max(c.diagnostics.slip[0], c.diagnostics.slip[1]),
      phase: loc.phase,
    });
    while (this.samples.length && this.samples[0].t < t - this.window) this.samples.shift();
  }

  draw(): void {
    const g = this.canvas.getContext('2d')!;
    const W = this.canvas.width, H = this.canvas.height;
    g.clearRect(0, 0, W, H);
    g.fillStyle = '#fbfbfa';
    g.fillRect(0, 0, W, H);
    if (this.samples.length < 2) return;
    const t1 = this.samples[this.samples.length - 1].t;
    const t0 = t1 - this.window;
    const x = (t: number) => ((t - t0) / this.window) * (W - 70) + 60;
    const rows = [
      { key: 'l' as const, piv: 'lp' as const, y: 18, label: 'L foot', base: '#5c7891' },
      { key: 'r' as const, piv: 'rp' as const, y: 52, label: 'R foot', base: '#94765c' },
    ];
    g.font = '22px ui-sans-serif, system-ui';
    for (const row of rows) {
      g.fillStyle = '#555';
      g.fillText(row.label, 4, row.y + 22);
      for (let i = 1; i < this.samples.length; i++) {
        const a = this.samples[i - 1], b = this.samples[i];
        if (a[row.key] !== 'stance') continue;
        const piv = a[row.piv];
        g.fillStyle = piv === 'heel' ? '#2a9df4' : piv === 'ball' ? '#f0a020' : row.base;
        g.fillRect(x(a.t), row.y, Math.max(1, x(b.t) - x(a.t) + 0.5), 26);
      }
    }
    // Flight highlight.
    g.fillStyle = 'rgba(229,72,77,0.18)';
    for (let i = 1; i < this.samples.length; i++) {
      const a = this.samples[i - 1], b = this.samples[i];
      if (a.l !== 'stance' && a.r !== 'stance') g.fillRect(x(a.t), 14, x(b.t) - x(a.t) + 0.5, 68);
    }
    // Pelvis height trace.
    const plotTop = 96, plotH = 84;
    let lo = Infinity, hi = -Infinity;
    for (const s of this.samples) {
      lo = Math.min(lo, s.hips);
      hi = Math.max(hi, s.hips);
    }
    const span = Math.max(0.04, hi - lo);
    g.strokeStyle = '#ff6a00';
    g.lineWidth = 3;
    g.beginPath();
    this.samples.forEach((s, i) => {
      const yy = plotTop + plotH - ((s.hips - lo) / span) * plotH;
      if (i === 0) g.moveTo(x(s.t), yy);
      else g.lineTo(x(s.t), yy);
    });
    g.stroke();
    // Slip trace (mm, 0..20 mm).
    g.strokeStyle = '#e5484d';
    g.lineWidth = 2;
    g.beginPath();
    this.samples.forEach((s, i) => {
      const yy = plotTop + plotH + 100 - Math.min(1, s.slip / 0.02) * 90;
      if (i === 0) g.moveTo(x(s.t), yy);
      else g.lineTo(x(s.t), yy);
    });
    g.stroke();
    g.fillStyle = '#555';
    g.fillText(`pelvis ${(span * 100).toFixed(1)} cm`, 4, plotTop + 20);
    g.fillText('slip', 4, plotTop + plotH + 70);
    g.fillStyle = '#888';
    g.fillText('0–20 mm', 4, plotTop + plotH + 96);
    g.strokeStyle = '#ddd';
    g.beginPath();
    g.moveTo(60, plotTop + plotH + 100);
    g.lineTo(W, plotTop + plotH + 100);
    g.stroke();
  }
}
