// ─────────────────────────────────────────────────────────────
//  dsp.js – Audio-Bearbeitung für den Editor
//  Alles wird "offline" berechnet: Original + Regler → neuer Sound.
//  Das Original bleibt immer erhalten, deshalb kann man später neu bearbeiten.
// ─────────────────────────────────────────────────────────────
export const SR = 48000;

export const DEFAULT_EDIT = {
  start: 0, end: null,          // Schnitt in Sekunden (null = bis zum Ende)
  normalize: true,              // Lautstärke angleichen (Spitze auf -1 dB)
  gain: 0, fadeIn: 0, fadeOut: 0,
  tempo: 1, pitch: 0, morph: 0,
  lowCut: 20, low: 0, mid: 0, high: 0, highCut: 20000,
  reverbMix: 0, reverbSize: 2,
  delayMix: 0, delayTime: 0.3, delayFeedback: 0.35,
  drive: 0, robot: 0, lofi: 0,
  deEss: 0, deEssFreq: 6000,    // De-Esser: Stärke 0…1, ab welcher Frequenz
  compThreshold: 0, compRatio: 4, compAttack: 10, compRelease: 150, compMakeup: 0 // Kompressor (Threshold 0 dB = aus)
};

// "Morph" ist ein Makro-Regler: links = Monster, rechts = Helium.
// Er kombiniert Tonhöhe mit passender Klangfärbung.
function effective(p) {
  const e = { ...DEFAULT_EDIT, ...p };
  const m = e.morph;
  if (m < 0) {
    const a = -m;
    e.pitch += -7 * a;
    e.low += 8 * a;
    e.drive = Math.min(1, e.drive + 0.3 * a);
    e.highCut = Math.min(e.highCut, 20000 - 13000 * a);
  } else if (m > 0) {
    e.pitch += 7 * m;
    e.high += 5 * m;
    e.lowCut = Math.max(e.lowCut, 20 + 300 * m);
  }
  return e;
}

// ── Kleine Helfer ────────────────────────────────────────────
const dbToGain = (db) => Math.pow(10, db / 20);

function hann(n) {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

// Zufallszahlen mit festem Startwert → Hall klingt bei Vorschau & Speichern identisch
function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ── Tempo ändern ohne Tonhöhe (WSOLA-Verfahren) ──────────────
export function timeStretch(x, factor) {
  if (Math.abs(factor - 1) < 1e-3) return x.slice();
  const N = 2048, Hs = N / 2, tol = 480;
  const Ha = Hs / factor;
  const win = hann(N);
  const outLen = Math.max(1, Math.round(x.length * factor));
  const out = new Float32Array(outLen + N);
  const wsum = new Float32Array(outLen + N);
  const pad = tol;
  const xp = new Float32Array(x.length + 2 * N + 3 * tol);
  xp.set(x, pad);

  let prev = pad;
  for (let k = 0; k * Hs < outLen; k++) {
    const outPos = k * Hs;
    const nominal = pad + Math.round(k * Ha);
    let best = Math.min(nominal, xp.length - N);
    if (k > 0) best = bestMatch(xp, prev + Hs, nominal, tol, Hs, N);
    for (let i = 0; i < N; i++) {
      out[outPos + i] += xp[best + i] * win[i];
      wsum[outPos + i] += win[i];
    }
    prev = best;
  }
  const y = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) y[i] = wsum[i] > 1e-4 ? out[i] / wsum[i] : 0;
  return y;
}

function bestMatch(xp, target, nominal, tol, L, N) {
  const maxStart = xp.length - N - 1;
  const lo = Math.max(0, nominal - tol);
  const hi = Math.min(maxStart, nominal + tol);
  if (target + L >= xp.length || lo >= hi) return Math.max(0, Math.min(nominal, maxStart));
  const score = (c, stride) => {
    let corr = 0, energy = 1e-9;
    for (let i = 0; i < L; i += stride) {
      const v = xp[c + i];
      corr += xp[target + i] * v;
      energy += v * v;
    }
    return corr / Math.sqrt(energy);
  };
  let best = Math.max(lo, Math.min(hi, nominal)), bestScore = -Infinity;
  for (let c = lo; c <= hi; c += 8) {
    const s = score(c, 4);
    if (s > bestScore) { bestScore = s; best = c; }
  }
  const rlo = Math.max(lo, best - 8), rhi = Math.min(hi, best + 8);
  bestScore = -Infinity;
  for (let c = rlo; c <= rhi; c++) {
    const s = score(c, 2);
    if (s > bestScore) { bestScore = s; best = c; }
  }
  return best;
}

// Tiefpass (zum Schutz vor Verzerrungen beim Hochpitchen)
function lowpassInPlace(x, fc) {
  biquadInPlace(x, fc, false);
}

function biquadInPlace(x, fc, highpass) {
  const w0 = (2 * Math.PI * fc) / SR, q = 0.707;
  const alpha = Math.sin(w0) / (2 * q), cos = Math.cos(w0);
  const a0 = 1 + alpha;
  const b0 = (highpass ? (1 + cos) / 2 : (1 - cos) / 2) / a0;
  const b1 = (highpass ? -(1 + cos) : 1 - cos) / a0, b2 = b0;
  const a1 = (-2 * cos) / a0, a2 = (1 - alpha) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    x[i] = y0;
  }
}

// Abtastrate umrechnen (ratio > 1 = schneller abspielen = höher)
export function resample(x, ratio) {
  if (Math.abs(ratio - 1) < 1e-4) return x;
  let src = x;
  if (ratio > 1) {
    src = x.slice();
    lowpassInPlace(src, (SR / 2 / ratio) * 0.9);
    lowpassInPlace(src, (SR / 2 / ratio) * 0.9);
  }
  const n = Math.max(1, Math.floor(src.length / ratio));
  const y = new Float32Array(n);
  const at = (i) => src[Math.max(0, Math.min(src.length - 1, i))];
  for (let i = 0; i < n; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos), t = pos - i0;
    const p0 = at(i0 - 1), p1 = at(i0), p2 = at(i0 + 1), p3 = at(i0 + 2);
    // Catmull-Rom-Interpolation
    y[i] = p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
  }
  return y;
}

// ── De-Esser ─────────────────────────────────────────────────
// Erkennt scharfe S-/Zisch-Laute daran, dass oberhalb von `freq` plötzlich
// ein großer Teil der Energie liegt, und senkt dann NUR diesen Bereich ab.
function deEss(chans, amount, freq) {
  const n = chans[0].length;
  const mono = new Float32Array(n);
  for (const c of chans) for (let i = 0; i < n; i++) mono[i] += c[i] / chans.length;
  const high = mono.slice();
  biquadInPlace(high, freq, true);
  biquadInPlace(high, freq, true);

  const att = Math.exp(-1 / (0.001 * SR)), rel = Math.exp(-1 / (0.06 * SR));
  const threshold = 0.5 - 0.38 * amount;      // Anteil der Höhen, ab dem eingegriffen wird
  const strength = 1 + 3 * amount;
  const minGain = Math.pow(10, (-6 - 18 * amount) / 20);
  let envAll = 0, envHigh = 0, g = 1;
  const gains = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.abs(mono[i]), h = Math.abs(high[i]);
    envAll = a > envAll ? att * envAll + (1 - att) * a : rel * envAll + (1 - rel) * a;
    envHigh = h > envHigh ? att * envHigh + (1 - att) * h : rel * envHigh + (1 - rel) * h;
    const ratio = envAll > 1e-4 ? envHigh / envAll : 0;
    const target = ratio > threshold ? Math.max(minGain, Math.pow(threshold / ratio, strength)) : 1;
    g = target < g ? target : rel * g + (1 - rel) * target; // schnell runter, weich zurück
    gains[i] = g;
  }
  // Frequenzweiche (Linkwitz-Riley): tief + hoch ergibt wieder das Original,
  // dazwischen wird nur der hohe Teil abgesenkt
  return chans.map((x) => {
    const lo = x.slice(), hi = x.slice();
    biquadInPlace(lo, freq, false);
    biquadInPlace(lo, freq, false);
    biquadInPlace(hi, freq, true);
    biquadInPlace(hi, freq, true);
    const y = new Float32Array(n);
    for (let i = 0; i < n; i++) y[i] = lo[i] + gains[i] * hi[i];
    return y;
  });
}

// ── Kompressor ───────────────────────────────────────────────
// Klassischer Studio-Kompressor: Was lauter als der Threshold ist, wird
// im Verhältnis "Ratio" leiser gemacht. Weiches Knie (6 dB), Kanäle gekoppelt.
function compress(chans, threshold, ratio, attackMs, releaseMs, makeupDb) {
  const n = chans[0].length;
  const att = Math.exp(-1 / ((attackMs / 1000) * SR));
  const rel = Math.exp(-1 / ((releaseMs / 1000) * SR));
  const knee = 6;
  const makeup = dbToGain(makeupDb);
  const out = chans.map(() => new Float32Array(n));
  let env = 0; // aktuelle Absenkung in dB
  for (let i = 0; i < n; i++) {
    let peak = 0;
    for (const c of chans) { const v = Math.abs(c[i]); if (v > peak) peak = v; }
    const level = 20 * Math.log10(peak + 1e-9);
    const over = level - threshold;
    let reduction = 0;
    if (2 * over > knee) reduction = over - over / ratio;
    else if (2 * over > -knee) reduction = (1 - 1 / ratio) * ((over + knee / 2) ** 2) / (2 * knee);
    env = reduction > env ? att * env + (1 - att) * reduction : rel * env + (1 - rel) * reduction;
    const g = dbToGain(-env) * makeup;
    for (let c = 0; c < chans.length; c++) out[c][i] = chans[c][i] * g;
  }
  return out;
}

function bitcrush(x, amount) {
  const bits = 16 - amount * 12;
  const q = Math.pow(2, bits - 1);
  const hold = 1 + Math.floor(amount * amount * 20);
  const y = new Float32Array(x.length);
  let v = 0;
  for (let i = 0; i < x.length; i++) {
    if (i % hold === 0) v = Math.round(x[i] * q) / q;
    y[i] = v;
  }
  return y;
}

function driveCurve(amount) {
  const k = amount * 60;
  const n = 2048, curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  return curve;
}

function impulseResponse(ctx, seconds) {
  const len = Math.floor(SR * seconds);
  const ir = ctx.createBuffer(2, len, SR);
  const pre = Math.floor(SR * 0.012);
  for (let c = 0; c < 2; c++) {
    const rnd = seededRandom(1234 + c * 999);
    const d = ir.getChannelData(c);
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / (len - pre);
      d[i] = (rnd() * 2 - 1) * Math.pow(1 - t, 3.5);
    }
  }
  return ir;
}

// ── Hauptfunktion: Original + Einstellungen → fertiger Sound ─
export async function renderEdit(source, params) {
  const p = effective(params);
  const dur = source.duration;
  const s0 = Math.max(0, Math.floor(p.start * source.sampleRate));
  const s1 = Math.min(source.length, Math.floor((p.end ?? dur) * source.sampleRate));
  let chans = [];
  for (let c = 0; c < Math.min(2, source.numberOfChannels); c++) {
    chans.push(source.getChannelData(c).slice(s0, Math.max(s0 + 1, s1)));
  }

  // 1) Tempo & Tonhöhe
  const ratio = Math.pow(2, p.pitch / 12);
  const stretch = ratio / p.tempo;
  if (Math.abs(stretch - 1) > 1e-3 || Math.abs(ratio - 1) > 1e-3) {
    chans = chans.map((x) => resample(timeStretch(x, stretch), ratio));
  }

  // 2) De-Esser
  if (p.deEss > 0.005) chans = deEss(chans, p.deEss, p.deEssFreq);

  // 2a) Kompressor
  if (p.compThreshold < -0.5) {
    chans = compress(chans, p.compThreshold, p.compRatio, p.compAttack, p.compRelease, p.compMakeup);
  }

  // 2b) Lo-Fi
  if (p.lofi > 0.005) chans = chans.map((x) => bitcrush(x, p.lofi));

  // 3) Effektkette
  let tail = 0.05;
  if (p.reverbMix > 0.005) tail = Math.max(tail, p.reverbSize + 0.1);
  if (p.delayMix > 0.005) {
    const repeats = Math.log(0.001) / Math.log(Math.max(0.05, p.delayFeedback));
    tail = Math.max(tail, Math.min(6, p.delayTime * (repeats + 1)));
  }
  const bodyLen = chans[0].length;
  const ctx = new OfflineAudioContext(2, bodyLen + Math.ceil(tail * SR), SR);
  const inBuf = ctx.createBuffer(chans.length, bodyLen, SR);
  chans.forEach((x, c) => inBuf.copyToChannel(x, c));
  const src = ctx.createBufferSource();
  src.buffer = inBuf;
  let node = src;

  const gainNode = (v) => { const g = ctx.createGain(); g.gain.value = v; return g; };

  if (p.robot > 0.005) {
    const mix = gainNode(1);
    const ring = gainNode(0);
    const osc = ctx.createOscillator();
    osc.frequency.value = 55;
    osc.connect(ring.gain);
    osc.start();
    node.connect(gainNode(1 - p.robot)).connect(mix);
    node.connect(ring).connect(gainNode(p.robot * 1.6)).connect(mix);
    node = mix;
  }

  if (p.drive > 0.005) {
    const ws = ctx.createWaveShaper();
    ws.curve = driveCurve(p.drive);
    ws.oversample = '4x';
    node.connect(ws);
    node = ws;
  }

  const filters = [
    ['highpass', p.lowCut, 0.707, 0, p.lowCut > 21],
    ['lowshelf', 150, 0, p.low, Math.abs(p.low) > 0.05],
    ['peaking', 1000, 0.9, p.mid, Math.abs(p.mid) > 0.05],
    ['highshelf', 6000, 0, p.high, Math.abs(p.high) > 0.05],
    ['lowpass', p.highCut, 0.707, 0, p.highCut < 19900]
  ];
  for (const [type, freq, q, gain, on] of filters) {
    if (!on) continue;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    if (q) f.Q.value = q;
    f.gain.value = gain;
    node.connect(f);
    node = f;
  }

  const out = gainNode(1);
  out.connect(ctx.destination);
  node.connect(out);

  if (p.delayMix > 0.005) {
    const d = ctx.createDelay(2);
    d.delayTime.value = p.delayTime;
    const fb = gainNode(p.delayFeedback);
    node.connect(d);
    d.connect(fb).connect(d);
    d.connect(gainNode(p.delayMix)).connect(out);
  }
  if (p.reverbMix > 0.005) {
    const conv = ctx.createConvolver();
    conv.buffer = impulseResponse(ctx, p.reverbSize);
    node.connect(conv).connect(gainNode(p.reverbMix * 1.5)).connect(out);
  }

  src.start();
  const rendered = await ctx.startRendering();
  const L = rendered.getChannelData(0), R = rendered.getChannelData(1);

  // 4) Stille am Ende des Halls abschneiden
  let last = L.length - 1;
  while (last > bodyLen && Math.abs(L[last]) < 3e-4 && Math.abs(R[last]) < 3e-4) last--;
  const len = Math.max(1, Math.min(L.length, last + Math.floor(0.01 * SR)));
  const outL = L.slice(0, len), outR = R.slice(0, len);

  // 5) Ein- und Ausblenden
  const fadeIn = Math.min(len, Math.floor((p.fadeIn / 1000) * SR));
  const fadeOut = Math.min(len, Math.floor((p.fadeOut / 1000) * SR));
  for (let i = 0; i < fadeIn; i++) {
    const g = Math.sin(((i / fadeIn) * Math.PI) / 2) ** 2;
    outL[i] *= g; outR[i] *= g;
  }
  for (let i = 0; i < fadeOut; i++) {
    const g = Math.sin(((i / fadeOut) * Math.PI) / 2) ** 2;
    outL[len - 1 - i] *= g; outR[len - 1 - i] *= g;
  }

  // 6) Lautstärke angleichen + Gain + sanftes Begrenzen
  let peak = 1e-9;
  for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(outL[i]), Math.abs(outR[i]));
  let g = dbToGain(p.gain);
  if (p.normalize) g *= dbToGain(-1) / peak;
  const soft = (v) => {
    const a = Math.abs(v);
    return a <= 0.9 ? v : Math.sign(v) * (0.9 + 0.1 * Math.tanh((a - 0.9) / 0.1));
  };
  for (let i = 0; i < len; i++) {
    outL[i] = soft(outL[i] * g);
    outR[i] = soft(outR[i] * g);
  }

  const result = new AudioBuffer({ numberOfChannels: 2, length: len, sampleRate: SR });
  result.copyToChannel(outL, 0);
  result.copyToChannel(outR, 1);
  return result;
}

// ── Stille am Anfang/Ende finden ─────────────────────────────
export function findSound(buffer, thresholdDb = -45, from = 0, to = buffer.duration) {
  const thr = dbToGain(thresholdDb);
  const sr = buffer.sampleRate;
  const chans = [...Array(buffer.numberOfChannels).keys()].map((c) => buffer.getChannelData(c));
  const a = Math.floor(from * sr), b = Math.min(buffer.length, Math.floor(to * sr));
  const loud = (i) => chans.some((d) => Math.abs(d[i]) > thr);
  let s = a; while (s < b && !loud(s)) s++;
  let e = b - 1; while (e > s && !loud(e)) e--;
  if (s >= b) return null; // nur Stille
  const padding = 0.02;
  return { start: Math.max(0, s / sr - padding), end: Math.min(buffer.duration, (e + 1) / sr + padding) };
}

export function trimBuffer(buffer, start, end) {
  const sr = buffer.sampleRate;
  const s = Math.floor(start * sr), e = Math.max(s + 1, Math.floor(end * sr));
  const out = new AudioBuffer({ numberOfChannels: buffer.numberOfChannels, length: e - s, sampleRate: sr });
  for (let c = 0; c < buffer.numberOfChannels; c++) out.copyToChannel(buffer.getChannelData(c).slice(s, e), c);
  return out;
}

// ── AudioBuffer → WAV-Datei (16 Bit) ─────────────────────────
export function encodeWav(buffer) {
  const ch = buffer.numberOfChannels, len = buffer.length, sr = buffer.sampleRate;
  const data = new DataView(new ArrayBuffer(44 + len * ch * 2));
  const str = (o, s) => [...s].forEach((c, i) => data.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); data.setUint32(4, 36 + len * ch * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); data.setUint32(16, 16, true); data.setUint16(20, 1, true);
  data.setUint16(22, ch, true); data.setUint32(24, sr, true);
  data.setUint32(28, sr * ch * 2, true); data.setUint16(32, ch * 2, true); data.setUint16(34, 16, true);
  str(36, 'data'); data.setUint32(40, len * ch * 2, true);
  const chans = [...Array(ch).keys()].map((c) => buffer.getChannelData(c));
  let o = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, chans[c][i]));
      data.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  }
  return data.buffer;
}

export function decodeAudio(arrayBuffer) {
  return new OfflineAudioContext(2, 1, SR).decodeAudioData(arrayBuffer.slice(0));
}
