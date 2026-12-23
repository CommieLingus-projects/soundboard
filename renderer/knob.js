// ─────────────────────────────────────────────────────────────
//  knob.js – Drehregler wie in einer Producer-Software
//  Bedienung: hoch/runter ziehen · Mausrad · Doppelklick = zurücksetzen
//             Shift gedrückt halten = Feineinstellung
// ─────────────────────────────────────────────────────────────
const START = -135, END = 135;

function polar(cx, cy, r, deg) {
  const a = ((deg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}

function arc(cx, cy, r, from, to) {
  if (Math.abs(to - from) < 0.01) return '';
  const [x1, y1] = polar(cx, cy, r, from);
  const [x2, y2] = polar(cx, cy, r, to);
  const large = Math.abs(to - from) > 180 ? 1 : 0;
  const sweep = to > from ? 1 : 0;
  return `M ${x1} ${y1} A ${r} ${r} 0 ${large} ${sweep} ${x2} ${y2}`;
}

export class Knob {
  constructor({ label, min, max, def, step = 0.01, log = false, format = String, onInput }) {
    Object.assign(this, { label, min, max, def, step, log, format, onInput });
    this.value = def;

    this.el = document.createElement('div');
    this.el.className = 'knob';
    this.el.title = 'Ziehen zum Ändern · Doppelklick = zurücksetzen · Shift = fein';
    this.el.innerHTML = `
      <svg viewBox="0 0 60 60">
        <path class="track" d="${arc(30, 30, 22, START, END)}"/>
        <path class="fill"/>
        <circle class="cap" cx="30" cy="30" r="15"/>
        <line class="pointer" x1="30" y1="30" x2="30" y2="17"/>
      </svg>
      <div class="kval"></div>
      <div class="klabel">${label}</div>`;
    this.fillEl = this.el.querySelector('.fill');
    this.pointerEl = this.el.querySelector('.pointer');
    this.valEl = this.el.querySelector('.kval');

    const svg = this.el.querySelector('svg');
    svg.addEventListener('pointerdown', (e) => {
      svg.setPointerCapture(e.pointerId);
      this.drag = { y: e.clientY, norm: this.toNorm(this.value) };
      this.el.classList.add('active');
    });
    svg.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      const range = e.shiftKey ? 900 : 180;
      const norm = this.drag.norm + (this.drag.y - e.clientY) / range;
      this.update(this.fromNorm(norm));
    });
    const end = () => { this.drag = null; this.el.classList.remove('active'); };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', end);
    svg.addEventListener('dblclick', () => this.update(this.def));
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const delta = (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 0.005 : 0.03);
      this.update(this.fromNorm(this.toNorm(this.value) + delta));
    }, { passive: false });

    this.render();
  }

  toNorm(v) {
    return this.log
      ? Math.log(v / this.min) / Math.log(this.max / this.min)
      : (v - this.min) / (this.max - this.min);
  }

  fromNorm(n) {
    n = Math.max(0, Math.min(1, n));
    let v = this.log
      ? this.min * Math.pow(this.max / this.min, n)
      : this.min + n * (this.max - this.min);
    v = Math.round(v / this.step) * this.step;
    return Math.max(this.min, Math.min(this.max, +v.toFixed(6)));
  }

  update(v) {
    if (v === this.value) return;
    this.value = v;
    this.render();
    this.onInput?.(v);
  }

  set(v) {
    this.value = v;
    this.render();
  }

  render() {
    const deg = START + this.toNorm(this.value) * (END - START);
    // Regler mit Mitte (z. B. -12…+12) füllen von der Mitte aus
    const bipolar = this.min < 0 && this.max > 0 && !this.log;
    const origin = bipolar ? START + this.toNorm(0) * (END - START) : START;
    this.fillEl.setAttribute('d', arc(30, 30, 22, Math.min(origin, deg), Math.max(origin, deg)));
    this.pointerEl.setAttribute('transform', `rotate(${deg} 30 30)`);
    this.valEl.textContent = this.format(this.value);
    this.el.classList.toggle('changed', Math.abs(this.value - this.def) > 1e-6);
  }
}
