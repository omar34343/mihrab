// عامل التفريغ الصوتي: نموذج Whisper يعمل داخل المتصفح عبر Transformers.js
// يجرّب عدة نماذج/صيغ بالترتيب حتى يجد ما يعمل فعلاً على جهاز المستخدم
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';

env.allowLocalModels = false;
env.useBrowserCache = true;

const QURAN_BASE = 'iqbalaesthetic/Basira';                       // Tarteel whisper-base (قرآن)
const QURAN_TINY = 'omartariq612/whisper-tiny-ar-quran-onnx';      // Tarteel whisper-tiny (قرآن)
const GENERAL_BASE = 'onnx-community/whisper-base';               // عام متعدد اللغات

// كل مرشح: [مفتاح، نموذج، جهاز، نوع البيانات، يحتاج shader-f16؟]
const CANDIDATES = {
  auto: [
    ['basira-gpu-fp16', QURAN_BASE, 'webgpu', 'fp16', true],
    ['basira-gpu-q4', QURAN_BASE, 'webgpu', 'q4', false],
    ['tiny-gpu-fp32', QURAN_TINY, 'webgpu', 'fp32', false],
    ['tiny-wasm-q8', QURAN_TINY, 'wasm', 'q8', false],
    ['tiny-wasm-fp32', QURAN_TINY, 'wasm', 'fp32', false],
    ['general-wasm-q8', GENERAL_BASE, 'wasm', 'q8', false],
  ],
  wasm: [
    ['tiny-wasm-q8', QURAN_TINY, 'wasm', 'q8', false],
    ['tiny-wasm-fp32', QURAN_TINY, 'wasm', 'fp32', false],
    ['general-wasm-q8', GENERAL_BASE, 'wasm', 'q8', false],
  ],
  small: [
    ['small-gpu-fp32', 'onnx-community/whisper-small', 'webgpu', 'fp32', false],
    ['small-wasm-q8', 'onnx-community/whisper-small', 'wasm', 'q8', false],
  ],
};

let asr = null;
let current = null;
let useLang = true;

async function gpuInfo() {
  try {
    if (!self.navigator?.gpu) return null;
    const adapter = await navigator.gpu.requestAdapter();
    return adapter ? { f16: adapter.features.has('shader-f16') } : null;
  } catch { return null; }
}

async function transcribe(audio) {
  // حدّ للنص حسب طول المقطع: يمنع "الهلوسة" المتكررة (نحن نحن نحن…) على الضجيج
  const sec = audio.length / 16000;
  const max_new_tokens = Math.max(16, Math.min(220, Math.ceil(sec * 9) + 12));
  if (useLang) {
    try { return await asr(audio, { language: 'arabic', task: 'transcribe', max_new_tokens, num_beams: 1 }); }
    catch (err) { useLang = false; } // بعض النماذج المدرَّبة لا تقبل تحديد اللغة
  }
  return asr(audio, { max_new_tokens, num_beams: 1 });
}

async function load(engine, pref, preferKey) {
  const listKey = engine === 'small' ? 'small' : pref === 'wasm' ? 'wasm' : 'auto';
  if (asr && current?.list === listKey) return current;
  const gpu = await gpuInfo();
  let list = CANDIDATES[listKey].filter(([, , dev, , f16]) => dev === 'wasm' || (gpu && (!f16 || gpu.f16)));
  if (preferKey) list = [...list.filter((c) => c[0] === preferKey), ...list.filter((c) => c[0] !== preferKey)];
  const errors = [];
  for (const [key, model, device, dtype] of list) {
    self.postMessage({ type: 'trying', key, model, device, dtype });
    const progress_callback = (p) => {
      if (p.status === 'progress' && p.total) self.postMessage({ type: 'progress', file: key + '/' + p.file, loaded: p.loaded, total: p.total });
    };
    try {
      const pipe = await pipeline('automatic-speech-recognition', model, { device, dtype, progress_callback });
      asr = pipe; useLang = true;
      // اختبار فعلي على ثانية من صوت هادئ للتأكد أن النموذج يعمل
      const probe = new Float32Array(16000);
      for (let i = 0; i < probe.length; i++) probe[i] = (Math.random() - 0.5) * 0.002;
      await transcribe(probe);
      current = { list: listKey, key, model, device, dtype, quran: model !== GENERAL_BASE && !model.includes('whisper-small') };
      return current;
    } catch (err) {
      errors.push(`${key}: ${String(err?.message || err).slice(0, 160)}`);
      try { await asr?.dispose?.(); } catch {}
      asr = null;
    }
  }
  throw new Error('لم يعمل أي نموذج على هذا الجهاز. ' + errors.join(' | '));
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'load') {
      const info = await load(m.engine, m.device || 'auto', m.prefer);
      self.postMessage({ type: 'ready', info });
    } else if (m.type === 'run') {
      const out = await transcribe(m.audio);
      self.postMessage({ type: 'result', id: m.id, text: (out?.text || '').trim() });
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: m.id, message: String(err?.message || err) });
  }
};
