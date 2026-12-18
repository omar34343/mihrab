import { Mp3Encoder } from './vendor/lamejs.js';

self.onmessage = (e) => {
  try {
    const { samples, rate, kbps = 64 } = e.data;
    const enc = new Mp3Encoder(1, rate, kbps);
    const block = 1152 * 8;
    const chunks = [];
    const pcm = new Int16Array(block);
    for (let i = 0; i < samples.length; i += block) {
      const n = Math.min(block, samples.length - i);
      const view = n === block ? pcm : new Int16Array(n);
      for (let k = 0; k < n; k++) {
        const v = samples[i + k];
        view[k] = v < -1 ? -32768 : v > 1 ? 32767 : v * 32767;
      }
      const out = enc.encodeBuffer(view);
      if (out.length) chunks.push(new Uint8Array(out));
      if ((i / block) % 40 === 0) self.postMessage({ type: 'progress', p: i / samples.length });
    }
    const end = enc.flush();
    if (end.length) chunks.push(new Uint8Array(end));
    self.postMessage({ type: 'done', chunks });
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err?.message || err) });
  }
};
