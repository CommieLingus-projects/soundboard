// Läuft im Audio-Thread: sammelt Samples und schickt sie in Paketen an die Oberfläche
class RecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 4096;
    this.reset();
  }

  reset() {
    this.L = new Float32Array(this.size);
    this.R = new Float32Array(this.size);
    this.pos = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (input && input.length) {
      const l = input[0];
      const r = input[1] || input[0];
      for (let i = 0; i < l.length; i++) {
        this.L[this.pos] = l[i];
        this.R[this.pos] = r[i];
        if (++this.pos === this.size) {
          this.port.postMessage([this.L, this.R], [this.L.buffer, this.R.buffer]);
          this.reset();
        }
      }
    }
    return true;
  }
}

registerProcessor('recorder', RecorderProcessor);
