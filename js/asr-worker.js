// عامل التفريغ الصوتي: نموذج Whisper يعمل داخل المتصفح عبر Transformers.js
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';

env.allowLocalModels = false;
env.useBrowserCache = true;

let asr = null;
let current = null;

async function pickDevice(pref) {
  if (pref === 'wasm') return { device: 'wasm', dtype: 'q8' };
  try {
    if (self.navigator?.gpu) {
      const adapter = await navigator.gpu.requestAdapter();
      if (adapter) return { device: 'webgpu', dtype: adapter.features.has('shader-f16') ? 'fp16' : 'q4' };
    }
  } catch {}
  return { device: 'wasm', dtype: 'q8' };
}

async function load(model, pref) {
  const key = model + '|' + pref;
  if (asr && current === key) return current;
  const progress_callback = (p) => {
    if (p.status === 'progress' && p.total) self.postMessage({ type: 'progress', file: p.file, loaded: p.loaded, total: p.total });
  };
  let { device, dtype } = await pickDevice(pref);
  try {
    asr = await pipeline('automatic-speech-recognition', model, { device, dtype, progress_callback });
  } catch (err) {
    if (device === 'wasm') throw err;
    // تراجع إلى المعالج المركزي عند فشل WebGPU
    device = 'wasm'; dtype = 'q8';
    asr = await pipeline('automatic-speech-recognition', model, { device, dtype, progress_callback });
  }
  current = key;
  return { device, dtype };
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'load') {
      const info = await load(m.model, m.device || 'auto');
      self.postMessage({ type: 'ready', info });
    } else if (m.type === 'run') {
      let out;
      if (!self.noLang) {
        try { out = await asr(m.audio, { language: 'arabic', task: 'transcribe', max_new_tokens: 220, num_beams: 1 }); }
        catch (err) { self.noLang = true; } // بعض النماذج المدرَّبة لا تقبل تحديد اللغة
      }
      if (self.noLang) out = await asr(m.audio, { max_new_tokens: 220, num_beams: 1 });
      self.postMessage({ type: 'result', id: m.id, text: (out?.text || '').trim() });
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: m.id, message: String(err?.message || err) });
  }
};
