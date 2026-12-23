// ─────────────────────────────────────────────────────────────
//  editor.js – Audio-Editor mit Wellenform, Schnitt und Producer-Reglern
// ─────────────────────────────────────────────────────────────
import { Knob } from './knob.js';
import { DEFAULT_EDIT, renderEdit, findSound, decodeAudio } from './dsp.js';

const $ = (id) => document.getElementById(id);

const pct = (v) => Math.round(v * 100) + ' %';
const db = (v) => (v > 0 ? '+' : '') + v.toFixed(1) + ' dB';
const ms = (v) => (v >= 1000 ? (v / 1000).toFixed(2) + ' s' : Math.round(v) + ' ms');
const hz = (v) => (v >= 1000 ? (v / 1000).toFixed(1) + ' kHz' : Math.round(v) + ' Hz');

const SECTIONS = [
  { title: 'Lautstärke', knobs: [
    { key: 'gain', label: 'Gain', min: -24, max: 12, step: 0.5, format: db },
    { key: 'fadeIn', label: 'Fade In', min: 0, max: 3000, step: 10, format: ms },
    { key: 'fadeOut', label: 'Fade Out', min: 0, max: 3000, step: 10, format: ms }
  ] },
  { title: 'Zeit & Tonhöhe', knobs: [
    { key: 'tempo', label: 'Tempo', min: 0.5, max: 2, step: 0.01, log: true, format: (v) => Math.round(v * 100) + ' %' },
    { key: 'pitch', label: 'Pitch', min: -12, max: 12, step: 0.5, format: (v) => (v > 0 ? '+' : '') + v + ' HT' },
    { key: 'morph', label: 'Morph', min: -1, max: 1, step: 0.01,
      format: (v) => (v < -0.01 ? 'Monster ' + pct(-v) : v > 0.01 ? 'Helium ' + pct(v) : 'neutral') }
  ] },
  { title: 'Equalizer', knobs: [
    { key: 'lowCut', label: 'Low Cut', min: 20, max: 1000, step: 1, log: true, format: (v) => (v <= 21 ? 'aus' : hz(v)) },
    { key: 'low', label: 'Bass', min: -15, max: 15, step: 0.5, format: db },
    { key: 'mid', label: 'Mitten', min: -15, max: 15, step: 0.5, format: db },
    { key: 'high', label: 'Höhen', min: -15, max: 15, step: 0.5, format: db },
    { key: 'highCut', label: 'High Cut', min: 1000, max: 20000, step: 10, log: true, format: (v) => (v >= 19900 ? 'aus' : hz(v)) }
  ] },
  { title: 'Dynamik', knobs: [
    { key: 'deEss', label: 'De-Esser', min: 0, max: 1, step: 0.01, format: (v) => (v < 0.005 ? 'aus' : pct(v)) },
    { key: 'deEssFreq', label: 'S-Frequenz', min: 3000, max: 10000, step: 50, log: true, format: hz },
    { key: 'compThreshold', label: 'Threshold', min: -50, max: 0, step: 0.5, format: (v) => (v > -0.5 ? 'aus' : db(v)) },
    { key: 'compRatio', label: 'Ratio', min: 1, max: 20, step: 0.1, log: true, format: (v) => v.toFixed(1) + ':1' },
    { key: 'compAttack', label: 'Attack', min: 0.5, max: 200, step: 0.5, log: true, format: ms },
    { key: 'compRelease', label: 'Release', min: 20, max: 1000, step: 5, log: true, format: ms },
    { key: 'compMakeup', label: 'Makeup', min: 0, max: 24, step: 0.5, format: db }
  ] },
  { title: 'Raum', knobs: [
    { key: 'reverbMix', label: 'Hall', min: 0, max: 1, step: 0.01, format: pct },
    { key: 'reverbSize', label: 'Raumgröße', min: 0.3, max: 6, step: 0.1, log: true, format: (v) => v.toFixed(1) + ' s' },
    { key: 'delayMix', label: 'Echo', min: 0, max: 1, step: 0.01, format: pct },
    { key: 'delayTime', label: 'Echo-Zeit', min: 0.05, max: 1, step: 0.01, log: true, format: (v) => ms(v * 1000) },
    { key: 'delayFeedback', label: 'Feedback', min: 0, max: 0.9, step: 0.01, format: pct }
  ] },
  { title: 'Charakter', knobs: [
    { key: 'drive', label: 'Verzerrung', min: 0, max: 1, step: 0.01, format: pct },
    { key: 'robot', label: 'Roboter', min: 0, max: 1, step: 0.01, format: pct },
    { key: 'lofi', label: 'Lo-Fi', min: 0, max: 1, step: 0.01, format: pct }
  ] }
];

const PRESETS = {
  'Radio': { lowCut: 300, highCut: 4500, mid: 4, drive: 0.15 },
  'Telefon': { lowCut: 500, highCut: 3000, mid: 6, drive: 0.25, lofi: 0.25 },
  'Große Halle': { reverbMix: 0.5, reverbSize: 4 },
  'Stadion-Echo': { delayMix: 0.4, delayTime: 0.35, delayFeedback: 0.45, reverbMix: 0.3, reverbSize: 3 },
  'Helium': { morph: 0.8 },
  'Monster': { morph: -0.8 },
  'Roboter': { robot: 0.85, mid: 3 },
  'Zeitlupe': { tempo: 0.6, pitch: -5 },
  'Vorspulen': { tempo: 1.6, pitch: 4 },
  'Kaputter Lautsprecher': { drive: 0.8, lowCut: 400, highCut: 5000, lofi: 0.3 },
  'Bass Boost': { low: 12, drive: 0.2 },
  'Unterwasser': { highCut: 600, reverbMix: 0.3, reverbSize: 1.5, pitch: -1 },
  'Podcast-Stimme': { lowCut: 80, low: 2, mid: -2, high: 3, deEss: 0.5, compThreshold: -24, compRatio: 4, compAttack: 8, compRelease: 120 },
  'Fett & laut': { compThreshold: -30, compRatio: 8, compAttack: 3, compRelease: 80, low: 4, drive: 0.1 }
};

const EFFECT_KEYS = SECTIONS.flatMap((s) => s.knobs.map((k) => k.key));

let engine = null;
const knobs = {};
let state = null; // { source, params, view, rendered, resolve, ... }

export function initEditor(audioEngine) {
  engine = audioEngine;

  // Regler bauen
  const container = $('edKnobs');
  for (const section of SECTIONS) {
    const box = document.createElement('div');
    box.className = 'ksection';
    box.innerHTML = `<h4>${section.title}</h4><div class="krow"></div>`;
    for (const k of section.knobs) {
      const knob = new Knob({
        ...k,
        def: DEFAULT_EDIT[k.key],
        onInput: (v) => { state.params[k.key] = v; paramsChanged(); }
      });
      knobs[k.key] = knob;
      box.querySelector('.krow').appendChild(knob.el);
    }
    container.appendChild(box);
  }

  const preset = $('edPreset');
  preset.add(new Option('Preset wählen …', ''));
  for (const name of Object.keys(PRESETS)) preset.add(new Option(name, name));
  preset.addEventListener('change', () => {
    if (!preset.value) return;
    resetEffects();
    Object.assign(state.params, PRESETS[preset.value]);
    syncKnobs();
    paramsChanged();
    preset.value = '';
  });

  $('edNormalize').addEventListener('change', (e) => { state.params.normalize = e.target.checked; paramsChanged(); });
  $('edPlay').addEventListener('click', () => playProcessed());
  $('edPlayOrig').addEventListener('click', () => playOriginal());
  $('edStop').addEventListener('click', () => stopPreview());
  $('edTrim').addEventListener('click', autoTrim);
  $('edZoom').addEventListener('click', toggleZoom);
  $('edReset').addEventListener('click', () => { resetEffects(); syncKnobs(); paramsChanged(); });
  $('edCancel').addEventListener('click', () => close(null));
  $('edClose').addEventListener('click', () => close(null));
  $('edSave').addEventListener('click', save);

  setupWaveform();
  window.addEventListener('resize', () => state && drawWave(true));
  window.addEventListener('keydown', (e) => {
    if (!state || e.target.tagName === 'INPUT') return;
    if (e.code === 'Space') { e.preventDefault(); state.playing ? stopPreview() : playProcessed(); }
    if (e.code === 'Escape') close(null);
  });
}

/**
 * Öffnet den Editor.
 * @param {object} o  { name, bytes (ArrayBuffer) oder buffer (AudioBuffer), edit (gespeicherte Einstellungen), autoTrim }
 * @returns Promise<{ name, edit, rendered } | null>
 */
export async function openEditor(o) {
  const source = o.buffer || await decodeAudio(o.bytes);
  const params = { ...DEFAULT_EDIT, ...(o.edit || {}) };
  if (params.end == null || params.end > source.duration) params.end = source.duration;
  if (params.start >= params.end) params.start = 0;

  state = {
    source,
    params,
    view: { from: 0, to: source.duration },
    zoomed: false,
    rendered: null,
    renderedKey: '',
    playing: null,
    peaks: null
  };

  $('edName').value = o.name || 'Neuer Sound';
  $('edNormalize').checked = params.normalize;
  syncKnobs();
  $('editor').hidden = false;
  if (o.autoTrim && !o.edit) autoTrim();
  drawWave(true);
  setStatus('');

  return new Promise((resolve) => { state.resolve = resolve; });
}

function close(result) {
  if (!state) return;
  stopPreview();
  $('editor').hidden = true;
  const resolve = state.resolve;
  state = null;
  resolve(result);
}

async function save() {
  const btn = $('edSave');
  btn.disabled = true;
  setStatus('Wird berechnet …');
  try {
    const rendered = await getRendered();
    close({ name: $('edName').value.trim() || 'Sound', edit: { ...state.params }, rendered });
  } catch (err) {
    console.error(err);
    setStatus('Fehler beim Berechnen: ' + err.message);
  } finally {
    btn.disabled = false;
  }
}

function resetEffects() {
  for (const k of EFFECT_KEYS) state.params[k] = DEFAULT_EDIT[k];
}

function syncKnobs() {
  for (const k of EFFECT_KEYS) knobs[k].set(state.params[k]);
  $('edNormalize').checked = state.params.normalize;
}

function setStatus(text) {
  $('edStatus').textContent = text;
}

// ── Berechnen (mit Zwischenspeicher) ─────────────────────────
function paramsKey() {
  return JSON.stringify(state.params);
}

async function getRendered() {
  const key = paramsKey();
  if (state.rendered && state.renderedKey === key) return state.rendered;
  const started = performance.now();
  const rendered = await renderEdit(state.source, state.params);
  if (!state) throw new Error('Editor geschlossen');
  state.rendered = rendered;
  state.renderedKey = key;
  const t = performance.now() - started;
  if (t > 400) setStatus(`berechnet in ${(t / 1000).toFixed(1)} s`);
  return rendered;
}

// Bei Regler-Änderung: wenn gerade die bearbeitete Version läuft, kurz danach neu starten
let changeTimer = null;
function paramsChanged() {
  clearTimeout(changeTimer);
  drawWave();
  if (state.playing?.processed) {
    changeTimer = setTimeout(() => playProcessed(), 250);
  }
}

// ── Vorhören (nur auf deinen Kopfhörern) ─────────────────────
async function playProcessed() {
  if (!state) return;
  const token = (state.playToken = Symbol());
  try {
    setStatus('Wird berechnet …');
    const buffer = await getRendered();
    if (!state || state.playToken !== token) return;
    setStatus('');
    startPreview(buffer, true, 0);
  } catch (err) {
    console.error(err);
    setStatus('Fehler: ' + err.message);
  }
}

function playOriginal() {
  if (!state) return;
  state.playToken = Symbol();
  const { start, end } = state.params;
  startPreview(state.source, false, start, end - start);
}

function startPreview(buffer, processed, offset, duration) {
  stopPreview();
  const handle = engine.playPreview(buffer, offset, duration, () => {
    if (state?.playing === handle) { state.playing = null; drawWave(); }
  });
  if (!handle) return;
  handle.processed = processed;
  handle.length = duration ?? buffer.duration;
  state.playing = handle;
  animatePlayhead();
}

function stopPreview() {
  engine.stopPreview();
  if (state) state.playing = null;
  drawWave();
}

function animatePlayhead() {
  if (!state?.playing) return;
  drawWave();
  requestAnimationFrame(animatePlayhead);
}

// ── Schnitt-Helfer ───────────────────────────────────────────
function autoTrim() {
  const found = findSound(state.source);
  if (!found) { setStatus('Nur Stille gefunden.'); return; }
  state.params.start = found.start;
  state.params.end = found.end;
  if (state.zoomed) zoomToSelection();
  paramsChanged();
}

function toggleZoom() {
  state.zoomed = !state.zoomed;
  if (state.zoomed) zoomToSelection();
  else state.view = { from: 0, to: state.source.duration };
  $('edZoom').classList.toggle('on', state.zoomed);
  drawWave(true);
}

function zoomToSelection() {
  const { start, end } = state.params;
  const margin = Math.max(0.1, (end - start) * 0.15);
  state.view = { from: Math.max(0, start - margin), to: Math.min(state.source.duration, end + margin) };
  drawWave(true);
}

// ── Wellenform ───────────────────────────────────────────────
function setupWaveform() {
  const canvas = $('edWave');
  const timeAt = (x) => {
    const r = canvas.getBoundingClientRect();
    const { from, to } = state.view;
    return Math.max(0, Math.min(state.source.duration, from + ((x - r.left) / r.width) * (to - from)));
  };
  const xOf = (t) => {
    const r = canvas.getBoundingClientRect();
    const { from, to } = state.view;
    return r.left + ((t - from) / (to - from)) * r.width;
  };
  let drag = null;

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    const { start, end } = state.params;
    if (Math.abs(e.clientX - xOf(start)) < 8) drag = { mode: 'start' };
    else if (Math.abs(e.clientX - xOf(end)) < 8) drag = { mode: 'end' };
    else drag = { mode: 'new', anchor: timeAt(e.clientX) };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!state) return;
    const { start, end } = state.params;
    if (!drag) {
      const near = Math.abs(e.clientX - xOf(start)) < 8 || Math.abs(e.clientX - xOf(end)) < 8;
      canvas.style.cursor = near ? 'ew-resize' : 'crosshair';
      return;
    }
    const t = timeAt(e.clientX);
    const minLen = 0.02;
    if (drag.mode === 'start') state.params.start = Math.min(t, end - minLen);
    else if (drag.mode === 'end') state.params.end = Math.max(t, start + minLen);
    else {
      state.params.start = Math.min(drag.anchor, t);
      state.params.end = Math.max(drag.anchor + minLen, t);
    }
    drawWave();
  });
  const end = () => {
    if (drag) { drag = null; paramsChanged(); }
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
}

function computePeaks(width) {
  const { source, view } = state;
  const sr = source.sampleRate;
  const chans = [...Array(Math.min(2, source.numberOfChannels)).keys()].map((c) => source.getChannelData(c));
  const from = Math.floor(view.from * sr), to = Math.floor(view.to * sr);
  const per = Math.max(1, (to - from) / width);
  const min = new Float32Array(width), max = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const a = Math.floor(from + x * per), b = Math.min(to, Math.floor(from + (x + 1) * per));
    let lo = 0, hi = 0;
    const stride = Math.max(1, Math.floor((b - a) / 400)); // bei langen Clips nicht jedes Sample
    for (let i = a; i < b; i += stride) {
      for (const d of chans) {
        const v = d[i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    min[x] = lo; max[x] = hi;
  }
  return { min, max };
}

function fmt(t) {
  const m = Math.floor(t / 60);
  return `${m}:${(t % 60).toFixed(2).padStart(5, '0')}`;
}

function drawWave(recompute = false) {
  if (!state) return;
  const canvas = $('edWave');
  const dpr = window.devicePixelRatio || 1;
  const w = Math.floor(canvas.clientWidth * dpr), h = Math.floor(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; recompute = true; }
  if (recompute || !state.peaks) state.peaks = computePeaks(w);
  const g = canvas.getContext('2d');
  const { from, to } = state.view;
  const X = (t) => ((t - from) / (to - from)) * w;
  const { start, end } = state.params;
  const sx = X(start), ex = X(end);
  const mid = h / 2;

  g.clearRect(0, 0, w, h);
  g.fillStyle = 'rgba(108,140,255,0.10)';
  g.fillRect(sx, 0, ex - sx, h);

  const { min, max } = state.peaks;
  for (let x = 0; x < w; x++) {
    g.fillStyle = x >= sx && x <= ex ? '#8fa6ff' : '#3a4050';
    const top = mid - max[x] * mid * 0.95, bot = mid - min[x] * mid * 0.95;
    g.fillRect(x, top, 1, Math.max(1, bot - top));
  }

  g.fillStyle = '#e8eaf0';
  for (const x of [sx, ex]) {
    g.fillRect(x - 1 * dpr, 0, 2 * dpr, h);
    g.fillRect(x - 5 * dpr, 0, 10 * dpr, 6 * dpr);
    g.fillRect(x - 5 * dpr, h - 6 * dpr, 10 * dpr, 6 * dpr);
  }

  // Abspielposition
  const p = state.playing;
  if (p) {
    const elapsed = engine.previewTime();
    const frac = Math.min(1, elapsed / p.length);
    const t = start + frac * (end - start);
    g.fillStyle = '#3ddc97';
    g.fillRect(X(t) - dpr, 0, 2 * dpr, h);
  }

  $('edTimes').textContent = `Auswahl ${fmt(start)} – ${fmt(end)}  ·  Länge ${(end - start).toFixed(2)} s  ·  Gesamt ${fmt(state.source.duration)}`;
}
