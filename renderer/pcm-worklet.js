class PCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.buffer = [];
    this.ratio = sampleRate / this.targetRate;
    this.cursor = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const channel = input[0];

    // Calculate RMS for waveform visualization
    let sum = 0;
    for (let i = 0; i < channel.length; i++) {
      sum += channel[i] * channel[i];
    }
    const rms = Math.sqrt(sum / channel.length);

    // Downsample to 16kHz mono Int16 PCM
    while (this.cursor < channel.length) {
      const idx = Math.floor(this.cursor);
      const sample = Math.max(-1, Math.min(1, channel[idx]));
      this.buffer.push(sample < 0 ? sample * 0x8000 : sample * 0x7fff);
      this.cursor += this.ratio;
    }
    this.cursor -= channel.length;

    // Emit chunks of ~100ms (1600 samples @ 16kHz = 3200 bytes)
    if (this.buffer.length >= 1600) {
      const int16 = new Int16Array(this.buffer.splice(0, 1600));
      this.port.postMessage({ pcm: int16.buffer, rms }, [int16.buffer]);
    } else {
      this.port.postMessage({ rms });
    }
    return true;
  }
}

registerProcessor('pcm-processor', PCMProcessor);
