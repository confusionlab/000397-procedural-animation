/** Tiny dependency-free control panel builder. */
export class Panel {
  readonly el: HTMLElement;
  private refreshers: (() => void)[] = [];

  constructor(parent: HTMLElement, className = 'panel') {
    this.el = document.createElement('div');
    this.el.className = className;
    parent.appendChild(this.el);
  }

  section(title: string, open = true): Section {
    const s = new Section(this.el, title, open, this.refreshers);
    return s;
  }

  /** Re-sync displayed values with external state. */
  refresh(): void {
    for (const r of this.refreshers) r();
  }
}

export class Section {
  readonly el: HTMLDetailsElement;
  readonly body: HTMLElement;

  constructor(parent: HTMLElement, title: string, open: boolean, private refreshers: (() => void)[]) {
    this.el = document.createElement('details');
    this.el.className = 'section';
    this.el.open = open;
    const sum = document.createElement('summary');
    sum.textContent = title;
    this.el.appendChild(sum);
    this.body = document.createElement('div');
    this.body.className = 'section-body';
    this.el.appendChild(this.body);
    parent.appendChild(this.el);
  }

  slider(label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, opts: { id?: string; fmt?: (v: number) => string; hint?: string } = {}): HTMLInputElement {
    const row = document.createElement('label');
    row.className = 'row';
    if (opts.hint) row.title = opts.hint;
    const name = document.createElement('span');
    name.className = 'lbl';
    name.textContent = label;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(get());
    if (opts.id) input.dataset.testid = opts.id;
    const val = document.createElement('span');
    val.className = 'val';
    const fmt = opts.fmt ?? ((v: number) => (Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(2)));
    val.textContent = fmt(get());
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      set(v);
      val.textContent = fmt(v);
    });
    this.refreshers.push(() => {
      if (document.activeElement === input) return;
      const v = get();
      if (Math.abs(parseFloat(input.value) - v) > step * 0.5) input.value = String(v);
      val.textContent = fmt(v);
    });
    row.append(name, input, val);
    this.body.appendChild(row);
    return input;
  }

  toggle(label: string, get: () => boolean, set: (v: boolean) => void, id?: string): HTMLInputElement {
    const row = document.createElement('label');
    row.className = 'row toggle';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = get();
    if (id) input.dataset.testid = id;
    input.addEventListener('change', () => set(input.checked));
    const name = document.createElement('span');
    name.textContent = label;
    this.refreshers.push(() => {
      if (input.checked !== get()) input.checked = get();
    });
    row.append(input, name);
    this.body.appendChild(row);
    return input;
  }

  buttons(items: { label: string; onClick: () => void; id?: string; title?: string }[]): HTMLButtonElement[] {
    const row = document.createElement('div');
    row.className = 'btn-row';
    const out = items.map((it) => {
      const b = document.createElement('button');
      b.textContent = it.label;
      if (it.id) b.dataset.testid = it.id;
      if (it.title) b.title = it.title;
      b.addEventListener('click', it.onClick);
      row.appendChild(b);
      return b;
    });
    this.body.appendChild(row);
    return out;
  }

  select<T extends string>(label: string, options: T[], get: () => T, set: (v: T) => void, id?: string): HTMLSelectElement {
    const row = document.createElement('label');
    row.className = 'row';
    const name = document.createElement('span');
    name.className = 'lbl';
    name.textContent = label;
    const sel = document.createElement('select');
    if (id) sel.dataset.testid = id;
    for (const o of options) {
      const opt = document.createElement('option');
      opt.value = o;
      opt.textContent = o;
      sel.appendChild(opt);
    }
    sel.value = get();
    sel.addEventListener('change', () => set(sel.value as T));
    this.refreshers.push(() => {
      if (sel.value !== get()) sel.value = get();
    });
    row.append(name, sel);
    this.body.appendChild(row);
    return sel;
  }

  note(html: string): HTMLElement {
    const d = document.createElement('div');
    d.className = 'note';
    d.innerHTML = html;
    this.body.appendChild(d);
    return d;
  }
}
