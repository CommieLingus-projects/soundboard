// ─────────────────────────────────────────────────────────────
//  audio-engine.js – das komplette Audio-Mischen
//
//  CALL (geht nach "CABLE Input" → Discord/Zoom hört "CABLE Output"):
//    Mikrofon → [Rauschunterdrückung] → Mikro-Lautstärke → Ducking ─┐
//    Sounds   → Lautstärke pro Sound  → Sound-Gesamtlautstärke ─────┴→ Limiter → Ausgang
//
//  MITHÖREN (geht auf deine Kopfhörer, nur die Sounds, nicht deine Stimme):
//    Sounds   → Lautstärke pro Sound  → Mithör-Lautstärke → Kopfhörer
// ─────────────────────────────────────────────────────────────
import {
  loadRnnoise,
  RnnoiseWorkletNode
} from '../node_modules/@sapphi-red/web-noise-suppressor/dist/index.js';

const NS_BASE = '../node_modules/@sapphi-red/web-noise-suppressor/dist/';
const SAMPLE_RATE = 48000; // RNNoise braucht 48 kHz, Discord nutzt ebenfalls 48 kHz

let rnnoiseWasm = null; // wird nur einmal geladen

async function setSink(ctx, deviceId) {
  // deviceId: '' = Windows-Standardgerät, null = nirgendwo ausgeben
  if (deviceId === null) {
    await ctx.setSinkId({ type: 'none' });
  } else {
    await ctx.setSinkId(deviceId === 'default' ? '' : deviceId);
  }
}

export class AudioEngine {
  constructor() {
    this.running = false;
    this.active = new Map(); // padId → Set von laufenden Sounds
    this.duckCount = 0;
    this.settings = {};
    this.onPadStateChange = () => {};
  }

  /**
   * Startet (oder startet neu) die komplette Audio-Kette.
   * @param {object} s  Einstellungen: micId, callId, monitorId, noise, ...
   * @returns {string[]} Warnungen, die in der Oberfläche angezeigt werden
   */
  async start(s) {
    await this.stop();
    const warnings = [];
    this.settings = { ...s };

    this.callCtx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: 'interactive' });
    this.monCtx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: 'interactive' });

    try {
      await setSink(this.callCtx, s.callId || null);
    } catch (err) {
      warnings.push('Call-Ausgang konnte nicht geöffnet werden: ' + err.message);
      await setSink(this.callCtx, null);
    }
    try {
      await setSink(this.monCtx, s.monitorId ?? '');
    } catch (err) {
      warnings.push('Kopfhörer-Ausgang konnte nicht geöffnet werden: ' + err.message);
    }

    // ── Call-Mischpult ──
    const c = this.callCtx;
    this.limiter = c.createDynamicsCompressor();
    this.limiter.threshold.value = -3;
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.1;

    this.outAnalyser = c.createAnalyser();
    this.outAnalyser.fftSize = 1024;
    this.limiter.connect(this.outAnalyser).connect(c.destination);

    this.soundsBus = c.createGain();
    this.soundsBus.connect(this.limiter);

    this.micVolume = c.createGain();
    this.duckGain = c.createGain();
    this.micAnalyser = c.createAnalyser();
    this.micAnalyser.fftSize = 1024;
    this.micVolume.connect(this.duckGain).connect(this.micAnalyser).connect(this.limiter);

    // ── Mithör-Mischpult ──
    this.monitorBus = this.monCtx.createGain();
    this.monitorBus.connect(this.monCtx.destination);

    // ── Mikrofon ──
    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: s.micId && s.micId !== 'default' ? { exact: s.micId } : undefined,
          channelCount: 1,
          sampleRate: SAMPLE_RATE,
          echoCancellation: false,
          autoGainControl: false,
          noiseSuppression: s.noise === 'standard'
        }
      });
      let node = c.createMediaStreamSource(this.micStream);
      if (s.noise === 'rnnoise') {
        try {
          if (!rnnoiseWasm) {
            rnnoiseWasm = await loadRnnoise({
              url: new URL(NS_BASE + 'rnnoise.wasm', import.meta.url).href,
              simdUrl: new URL(NS_BASE + 'rnnoise_simd.wasm', import.meta.url).href
            });
          }
          await c.audioWorklet.addModule(
            new URL(NS_BASE + 'rnnoise/workletProcessor.js', import.meta.url).href
          );
          this.rnnoise = new RnnoiseWorkletNode(c, { maxChannels: 1, wasmBinary: rnnoiseWasm });
          node.connect(this.rnnoise);
          node = this.rnnoise;
        } catch (err) {
          console.error(err);
          warnings.push('KI-Rauschunterdrückung konnte nicht geladen werden, läuft ohne.');
        }
      }
      node.connect(this.micVolume);
    } catch (err) {
      console.error(err);
      warnings.push('Mikrofon konnte nicht geöffnet werden: ' + err.message);
    }

    this.running = true;
    this.applyLevels(s);
    await Promise.all([this.callCtx.resume(), this.monCtx.resume()]);
    return warnings;
  }

  async stop() {
    if (!this.running) return;
    this.running = false;
    this.stopPreview();
    this.stopAll();
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.rnnoise?.destroy();
    this.rnnoise = null;
    this.micStream = null;
    await Promise.allSettled([this.callCtx?.close(), this.monCtx?.close()]);
  }

  /** Lautstärken ändern, ohne die Kette neu zu starten */
  applyLevels(s) {
    Object.assign(this.settings, s);
    if (!this.running) return;
    const t = this.callCtx.currentTime;
    const st = this.settings;
    this.micVolume.gain.setTargetAtTime(st.micMuted ? 0 : st.micVolume, t, 0.02);
    this.soundsBus.gain.setTargetAtTime(st.soundsVolume, t, 0.02);
    this.monitorBus.gain.setTargetAtTime(
      st.monitorEnabled ? st.monitorVolume : 0, this.monCtx.currentTime, 0.02
    );
    this.updateDuck();
  }

  async decode(arrayBuffer) {
    // Dekodieren in einem eigenen Kontext, damit es auch ohne laufende Engine geht
    const ctx = this.callCtx && this.callCtx.state !== 'closed'
      ? this.callCtx
      : new OfflineAudioContext(2, 1, SAMPLE_RATE);
    return ctx.decodeAudioData(arrayBuffer);
  }

  play(padId, buffer, volume = 1) {
    if (!this.running || !buffer) return;
    const playing = { nodes: [] };

    for (const ctx of [this.callCtx, this.monCtx]) {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = volume;
      src.connect(gain).connect(ctx === this.callCtx ? this.soundsBus : this.monitorBus);
      src.start();
      playing.nodes.push(src);
    }

    // Wenn der Call-Sound endet: Ducking zurücknehmen + Oberfläche informieren
    playing.nodes[0].onended = () => {
      try { playing.nodes[1].stop(); } catch { /* schon gestoppt */ }
      const set = this.active.get(padId);
      if (set?.delete(playing)) {
        this.duckCount--;
        this.updateDuck();
        if (set.size === 0) this.active.delete(padId);
        this.onPadStateChange(padId, this.active.has(padId));
      }
    };

    if (!this.active.has(padId)) this.active.set(padId, new Set());
    this.active.get(padId).add(playing);
    this.duckCount++;
    this.updateDuck();
    this.onPadStateChange(padId, true);
  }

  stopPad(padId) {
    for (const p of [...(this.active.get(padId) ?? [])]) {
      p.nodes.forEach((n) => { try { n.stop(); } catch { /* schon gestoppt */ } });
    }
  }

  stopAll() {
    for (const padId of [...this.active.keys()]) this.stopPad(padId);
  }

  isPlaying(padId) {
    return this.active.has(padId);
  }

  updateDuck() {
    if (!this.running) return;
    const st = this.settings;
    const target = st.duckEnabled && this.duckCount > 0 ? st.duckLevel : 1;
    // schnell runter, etwas langsamer wieder hoch, damit es natürlich klingt
    const tc = target < 1 ? 0.03 : 0.25;
    this.duckGain.gain.setTargetAtTime(target, this.callCtx.currentTime, tc);
  }

  // ── Vorhören im Editor: nur auf den Kopfhörern, nie im Call ──
  playPreview(buffer, offset = 0, duration, onEnded) {
    this.stopPreview();
    if (!this.running) return null;
    const ctx = this.monCtx;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    const handle = { src, startedAt: ctx.currentTime };
    src.onended = () => {
      if (this.preview === handle) this.preview = null;
      onEnded?.();
    };
    src.start(0, offset, duration);
    this.preview = handle;
    return handle;
  }

  stopPreview() {
    if (!this.preview) return;
    const p = this.preview;
    this.preview = null;
    try { p.src.stop(); } catch { /* schon gestoppt */ }
  }

  previewTime() {
    return this.preview ? this.monCtx.currentTime - this.preview.startedAt : 0;
  }

  /** Pegel (0…1) für die Anzeigen */
  levels() {
    if (!this.running) return { mic: 0, out: 0 };
    return { mic: peak(this.micAnalyser), out: peak(this.outAnalyser) };
  }
}

function peak(analyser) {
  const data = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(data);
  let max = 0;
  for (let i = 0; i < data.length; i++) {
    const v = Math.abs(data[i]);
    if (v > max) max = v;
  }
  return Math.min(1, max);
}
