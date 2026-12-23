// ─────────────────────────────────────────────────────────────
//  system-capture.js – nimmt den Windows-Sound auf ("was gerade läuft")
//  Wird für "⏺ Aufnehmen" und den Replay-Puffer benutzt.
// ─────────────────────────────────────────────────────────────
const SR = 48000;
const MAX_RECORD_SECONDS = 300;

export class SystemCapture {
  constructor() {
    this.running = false;
    this.ring = [];          // Replay-Puffer: Liste von [L, R]-Paketen
    this.ringFrames = 0;
    this.ringMaxFrames = 0;  // 0 = Replay aus
    this.recording = null;   // laufende Aufnahme: Liste von [L, R]-Paketen
    this.onStopped = () => {};
  }

  async start() {
    if (this.running) return;
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    stream.getVideoTracks().forEach((t) => t.stop()); // Bild brauchen wir nicht
    const track = stream.getAudioTracks()[0];
    if (!track) {
      throw new Error('Windows liefert keinen Systemsound.');
    }
    this.stream = stream;
    this.ctx = new AudioContext({ sampleRate: SR });
    await this.ctx.setSinkId({ type: 'none' });
    await this.ctx.audioWorklet.addModule(new URL('./recorder-worklet.js', import.meta.url).href);
    const src = this.ctx.createMediaStreamSource(stream);
    this.node = new AudioWorkletNode(this.ctx, 'recorder', {
      channelCount: 2, channelCountMode: 'explicit', outputChannelCount: [1]
    });
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    src.connect(this.node).connect(mute).connect(this.ctx.destination);
    this.node.port.onmessage = (e) => this.onChunk(e.data);
    track.addEventListener('ended', () => this.stop());
    this.running = true;
  }

  async stop() {
    if (!this.running) return;
    this.running = false;
    this.stream.getTracks().forEach((t) => t.stop());
    await this.ctx.close().catch(() => {});
    this.ring = [];
    this.ringFrames = 0;
    this.onStopped();
  }

  onChunk(chunk) {
    if (this.ringMaxFrames > 0) {
      this.ring.push(chunk);
      this.ringFrames += chunk[0].length;
      while (this.ringFrames - this.ring[0][0].length >= this.ringMaxFrames) {
        this.ringFrames -= this.ring.shift()[0].length;
      }
    }
    if (this.recording) {
      this.recording.push(chunk);
      if (this.recording.length * chunk[0].length > MAX_RECORD_SECONDS * SR) {
        this.onMaxLength?.();
      }
    }
  }

  setReplaySeconds(seconds) {
    this.ringMaxFrames = Math.round(seconds * SR);
    if (!seconds) { this.ring = []; this.ringFrames = 0; }
  }

  startRecording() { this.recording = []; }

  stopRecording() {
    const chunks = this.recording || [];
    this.recording = null;
    return toBuffer(chunks);
  }

  getReplay() {
    const buffer = toBuffer(this.ring);
    if (!buffer) return null;
    // genau die gewünschte Länge (das älteste Paket kann etwas länger sein)
    const excess = buffer.length - this.ringMaxFrames;
    if (excess <= 0) return buffer;
    const out = new AudioBuffer({ numberOfChannels: 2, length: this.ringMaxFrames, sampleRate: SR });
    for (let c = 0; c < 2; c++) out.copyToChannel(buffer.getChannelData(c).subarray(excess), c);
    return out;
  }
}

function toBuffer(chunks) {
  const total = chunks.reduce((n, c) => n + c[0].length, 0);
  if (!total) return null;
  const buffer = new AudioBuffer({ numberOfChannels: 2, length: total, sampleRate: SR });
  const L = buffer.getChannelData(0), R = buffer.getChannelData(1);
  let o = 0;
  for (const [l, r] of chunks) {
    L.set(l, o);
    R.set(r, o);
    o += l.length;
  }
  return buffer;
}
