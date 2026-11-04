import { priorityBand, type MotionAtom, type ProceduralCharacter } from '../../engine';

const CAT_COLORS: Record<string, string> = {
  locomotion: '#2f7dd1',
  posture: '#2f9e6b',
  secondary: '#9a6bd6',
  interaction: '#d9822b',
  behavior: '#c2455c',
};

interface Row {
  atom: MotionAtom;
  el: HTMLElement;
  act: HTMLElement;
  eff: HTMLElement;
  sup: HTMLElement;
  regions: HTMLElement;
  check: HTMLInputElement;
  weight: HTMLInputElement;
  weightLabel: HTMLElement;
}

/**
 * Live motion-atom inspector: per atom, its category, priority band, user
 * weight, current activity, effective weight after composition, how much it
 * is suppressed by higher-priority claims, and the regions it touched.
 */
export class AtomInspector {
  readonly el = document.createElement('div');
  private rows: Row[] = [];

  constructor(readonly character: ProceduralCharacter, onChange?: () => void) {
    this.el.className = 'inspector';
    const head = document.createElement('div');
    head.className = 'insp-head';
    head.innerHTML = '<span>atom</span><span>w</span><span>activity · effective · suppressed</span>';
    this.el.appendChild(head);
    for (const atom of character.atoms) {
      const el = document.createElement('div');
      el.className = 'insp-row';
      el.dataset.atom = atom.id;
      const color = CAT_COLORS[atom.category] ?? '#666';
      el.innerHTML = `
        <label class="insp-name" title="${atom.description}">
          <input type="checkbox" ${atom.enabled ? 'checked' : ''}/>
          <span class="dot" style="background:${color}"></span>
          <span class="nm">${atom.label}</span>
          <span class="band">${priorityBand(atom.priority)} ${atom.priority}</span>
        </label>
        <div class="insp-w"><input type="range" min="0" max="1.5" step="0.05" value="${atom.weight}"/><span class="wl">${atom.weight.toFixed(2)}</span></div>
        <div class="insp-bars">
          <div class="bar"><i class="act"></i></div>
          <div class="bar"><i class="eff"></i></div>
          <div class="bar sup"><i class="supv"></i></div>
        </div>
        <div class="insp-regions"></div>`;
      const check = el.querySelector('input[type=checkbox]') as HTMLInputElement;
      const weight = el.querySelector('input[type=range]') as HTMLInputElement;
      const weightLabel = el.querySelector('.wl') as HTMLElement;
      check.addEventListener('change', () => {
        atom.enabled = check.checked;
        onChange?.();
      });
      weight.addEventListener('input', () => {
        atom.weight = parseFloat(weight.value);
        weightLabel.textContent = atom.weight.toFixed(2);
        onChange?.();
      });
      this.rows.push({
        atom,
        el,
        act: el.querySelector('.act') as HTMLElement,
        eff: el.querySelector('.eff') as HTMLElement,
        sup: el.querySelector('.supv') as HTMLElement,
        regions: el.querySelector('.insp-regions') as HTMLElement,
        check,
        weight,
        weightLabel,
      });
      this.el.appendChild(el);
    }
  }

  update(): void {
    const stats = this.character.composer.stats;
    for (const r of this.rows) {
      const st = stats.get(r.atom.id);
      const on = r.atom.enabled && r.atom.weight > 0;
      r.act.style.width = `${Math.round(Math.min(1, r.atom.activity) * 100)}%`;
      r.eff.style.width = `${Math.round(Math.min(1, st?.effective ?? 0) * 100)}%`;
      r.sup.style.width = `${Math.round(Math.min(1, st?.suppressed ?? 0) * 100)}%`;
      r.el.classList.toggle('off', !on);
      r.el.classList.toggle('active', on && r.atom.activity > 0.05);
      const regions = st ? [...st.regions].join(' ') : '';
      if (r.regions.textContent !== regions) r.regions.textContent = regions || (r.atom.produces.includes('plan') ? 'plan: ' + r.atom.regions.join(' ') : '');
      if (r.check.checked !== r.atom.enabled) r.check.checked = r.atom.enabled;
      if (document.activeElement !== r.weight && parseFloat(r.weight.value) !== r.atom.weight) {
        r.weight.value = String(r.atom.weight);
        r.weightLabel.textContent = r.atom.weight.toFixed(2);
      }
    }
  }
}
