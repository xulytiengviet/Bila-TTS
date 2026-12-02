class Capture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.samples = new Float32Array(Math.round(options.processorOptions.seconds * sampleRate));
    this.used = 0;
    this.last = 0;
    this.done = false;
    this.port.onmessage = () => this.finish();
  }
  finish() {
    if (this.done) return;
    this.done = true;
    const pcm = this.samples.slice(0, this.used);
    this.port.postMessage({ pcm }, [pcm.buffer]);
  }
  process(inputs) {
    if (this.done) return false;
    const input = inputs[0]?.[0];
    if (input) {
      const len = Math.min(input.length, this.samples.length - this.used);
      this.samples.set(input.subarray(0, len), this.used);
      this.used += len;
      if (this.used - this.last >= sampleRate / 5) {
        this.port.postMessage({ seconds: this.used / sampleRate });
        this.last = this.used;
      }
      if (this.used === this.samples.length) this.finish();
    }
    return !this.done;
  }
}
registerProcessor('bila-capture', Capture);
