// محرك المعالجة: تحليل التسجيل، التعرّف على الآيات، التصنيف، كشف الأخطاء، والقص
import { decodeToMono, resample, detectSpeech, quietestNear, rms, buildKeepPlan, renderPlan, computePeaks, encodeMp3, encodeWav, WORK_RATE, ASR_RATE } from './audio.js';
import { loadQuran, buildIndex, matchText, classifyAdhkar, isBasmalaText, fatihaEndPos, SURAH_NAMES, ayahCount, arNum } from './quran.js';

export const DEFAULT_OPTS = {
  removeTakbeer: true,
  removeAdhkar: true,
  removeFatiha: false,
  removeSilence: true,
  maxGap: 0.7,
  reduceNoise: true,
  fixMistakes: true,
};

export const ENGINES = {
  basira: { label: 'ترتيل — نموذج مدرَّب على القرآن (تلقائي)', model: 'auto', note: 'يختار تلقائياً أفضل نسخة تعمل على جهازك ويحفظها — يُحمَّل مرة واحدة' },
  small: { label: 'Whisper Small (عام متعدد اللغات)', model: 'small', note: 'نموذج عام أكبر — أبطأ وأقل دقة في القرآن' },
  openai: { label: 'خدمة سحابية (OpenAI Whisper)', model: 'whisper-1', note: 'أسرع على الجوال — يتطلب مفتاح API خاصاً بك، ويُرسل الصوت للخدمة' },
};

export const KIND_LABELS = {
  quran: 'تلاوة', fatiha: 'الفاتحة', basmala: 'البسملة', takbeer: 'تكبير', tasmee: 'تسميع / تحميد',
  ameen: 'تأمين', tasleem: 'تسليم', istiadha: 'استعاذة', noise: 'ضجيج / صمت', unknown: 'غير محدد',
};

// ——— التفريغ المحلي ———
class LocalASR {
  constructor(engine, device, prefer) { this.engine = engine; this.device = device; this.prefer = prefer; this.w = null; this.pending = new Map(); this.n = 0; }
  init(onProgress) {
    this.w = new Worker(new URL('./asr-worker.js', import.meta.url), { type: 'module' });
    const files = {};
    return new Promise((resolve, reject) => {
      this.w.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'trying') { for (const k in files) delete files[k]; onProgress?.(0, 0, m); }
        else if (m.type === 'progress') {
          files[m.file] = [m.loaded, m.total];
          let l = 0, t = 0; for (const [a, b] of Object.values(files)) { l += a; t += b; }
          onProgress?.(l / t, t);
        } else if (m.type === 'ready') { this.info = m.info; this.w.onmessage = (ev) => this.onMsg(ev); resolve(m.info); }
        else if (m.type === 'error') reject(new Error(m.message));
      };
      this.w.onerror = (e) => reject(new Error(e.message || 'تعذّر تشغيل عامل التفريغ'));
      this.w.postMessage({ type: 'load', engine: this.engine, device: this.device, prefer: this.prefer });
    });
  }
  onMsg(e) {
    const m = e.data, p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    m.type === 'result' ? p.resolve(m.text) : p.reject(new Error(m.message));
  }
  transcribe(audio) {
    const id = ++this.n;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.w.postMessage({ type: 'run', id, audio }, [audio.buffer]);
    });
  }
  dispose() { this.w?.terminate(); }
}

// ——— التفريغ السحابي ———
class CloudASR {
  constructor(key) { this.key = key; }
  async init() { if (!this.key) throw new Error('أدخل مفتاح OpenAI في الإعدادات أولاً'); return { device: 'cloud' }; }
  async transcribe(audio) {
    const fd = new FormData();
    fd.append('file', encodeWav(audio, ASR_RATE), 'seg.wav');
    fd.append('model', 'whisper-1');
    fd.append('language', 'ar');
    fd.append('prompt', 'تلاوة من القرآن الكريم');
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = await fetch('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: 'Bearer ' + this.key }, body: fd });
      if (r.ok) return (await r.json()).text || '';
      if (r.status === 401) throw new Error('مفتاح OpenAI غير صالح');
      await new Promise((res) => setTimeout(res, 1200 * (attempt + 1)));
    }
    throw new Error('فشل الاتصال بخدمة التفريغ');
  }
  dispose() {}
}

let cachedASR = null;
async function getASR(settings, onProgress) {
  const key = settings.engine + '|' + settings.device + '|' + (settings.engine === 'openai' ? settings.openaiKey : '');
  if (cachedASR && cachedASR.key === key && cachedASR.failed) cachedASR = null;
  if (cachedASR && cachedASR.key === key) return cachedASR.asr;
  cachedASR?.asr.dispose();
  const asr = settings.engine === 'openai' ? new CloudASR(settings.openaiKey) : new LocalASR(settings.engine === 'small' ? 'small' : 'auto', settings.device || 'auto', settings.resolvedModel?.[settings.engine + '|' + (settings.device || 'auto')]);
  let info;
  try { info = await asr.init(onProgress); }
  catch (err) { asr.dispose(); cachedASR = null; throw err; }
  if (info?.key && settings.engine !== 'openai') {
    settings.resolvedModel = { ...(settings.resolvedModel || {}), [settings.engine + '|' + (settings.device || 'auto')]: info.key };
    settings.onResolved?.();
  }
  asr.info = info;
  cachedASR = { key, asr };
  return asr;
}

// ——— التحليل الكامل ———
export async function analyze(file, settings, report, signal) {
  const step = (stage, p, extra) => report?.({ stage, p, ...extra });
  step('decode', 0);
  const src = await decodeToMono(file, WORK_RATE);
  const duration = src.length / WORK_RATE;
  step('prepare', 0);
  const x16 = await resample(src, WORK_RATE, ASR_RATE);
  const vad = detectSpeech(x16, ASR_RATE);
  await loadQuran();
  buildIndex();
  step('model', 0);
  const asr = await getASR(settings, (p, total, trying) => step('model', p, { total, trying }));
  step('asr', 0, { device: asr.info?.device });

  const segs = vad.segments.map((s, i) => ({ i, t0: +s.t0.toFixed(2), t1: +s.t1.toFixed(2) }));
  const t0 = performance.now();
  let doneDur = 0;
  const totalDur = segs.reduce((a, s) => a + s.t1 - s.t0, 0) || 1;
  const runOne = async (s) => {
    const a = Math.max(0, Math.floor((s.t0 - 0.15) * ASR_RATE)), b = Math.min(x16.length, Math.floor((s.t1 + 0.2) * ASR_RATE));
    const c = cleanText(await asr.transcribe(x16.slice(a, b)));
    s.text = c.text; if (c.halluc) s.halluc = true;
    s.energy = rms(x16, ASR_RATE, s.t0, s.t1);
    doneDur += s.t1 - s.t0;
    const el = (performance.now() - t0) / 1000;
    step('asr', doneDur / totalDur, { eta: (el / doneDur) * (totalDur - doneDur), last: s.text, idx: s.i, count: segs.length });
  };
  const conc = settings.engine === 'openai' ? 4 : 1;
  for (let i = 0; i < segs.length; i += conc) {
    if (signal?.aborted) throw new DOMException('أُلغيت المعالجة', 'AbortError');
    await Promise.all(segs.slice(i, i + conc).map(runOne));
  }
  step('match', 0);
  const peakEnergy = Math.max(...segs.map((s) => s.energy || 0), 1e-6);
  labelSegments(segs, vad.db, peakEnergy);
  return { src, duration, segments: segs, device: asr.info?.device };
}

const CHAIN_BREAK = new Set(['takbeer', 'tasmee', 'tasleem', 'ameen']);

export function labelSegments(segs, db, peakEnergy = 1) {
  let lastAny = -1, lastOther = -1, afterBreak = true;
  const FATIHA_END = fatihaEndPos();
  for (const s of segs) {
    const text = s.text || '';
    const dur = s.t1 - s.t0;
    s.kind = null;
    const ad = classifyAdhkar(text);
    if (ad) { s.kind = ad; if (CHAIN_BREAK.has(ad)) afterBreak = true; continue; }
    if (isBasmalaText(text)) { s.kind = 'basmala'; continue; }
    const anchors = [];
    if (lastAny >= 0) anchors.push([lastAny, 0.8]);
    if (lastOther >= 0 && lastOther !== lastAny) anchors.push([lastOther, 0.6]);
    if (afterBreak) anchors.push([-1, 0.7]);
    const m = text.trim() ? matchText(text, anchors) : null;
    const accept = m && m.quality >= (s.halluc ? 0.7 : 0.5) && (m.matched >= 2 || (m.matched >= 1 && m.score >= 2.5 && m.n <= 2));
    if (accept) {
      Object.assign(s, { s: m.s, a1: m.a1, s2: m.s2, a2: m.a2, start: m.start, end: m.end, q: +m.quality.toFixed(2) });
      s.kind = m.s === 1 && m.s2 === 1 ? 'fatiha' : 'quran';
      lastAny = m.end;
      if (s.kind === 'quran') lastOther = m.end;
      if (m.end <= FATIHA_END) afterBreak = false; else afterBreak = false;
    } else {
      const quiet = (s.energy || 0) / peakEnergy < 0.12;
      s.kind = !text.trim() || dur < 1.2 || quiet || s.halluc ? 'noise' : 'unknown';
    }
  }
  // البسملة: تُلحق بالفاتحة أو بالسورة التالية
  segs.forEach((s, i) => {
    if (s.kind !== 'basmala') return;
    const next = segs.slice(i + 1).find((x) => x.kind === 'quran' || x.kind === 'fatiha' || CHAIN_BREAK.has(x.kind));
    if (next && next.kind === 'fatiha' && next.t0 - s.t1 < 15) Object.assign(s, { kind: 'fatiha', s: 1, a1: 1, s2: 1, a2: 1, basmala: true });
    else if (next && next.kind === 'quran') Object.assign(s, { s: next.s, a1: 0, s2: next.s, a2: 0 });
  });
  // كشف الأخطاء المصحَّحة: رجوع القارئ لإعادة موضع سبق قراءته
  for (let i = 0; i < segs.length; i++) {
    const a = segs[i];
    if (a.kind !== 'quran' && a.kind !== 'fatiha') continue;
    let j = i + 1;
    while (j < segs.length && (segs[j].kind === 'noise' || segs[j].kind === 'unknown')) j++;
    const b = segs[j];
    if (!b || (b.kind !== 'quran' && b.kind !== 'fatiha') || b.t0 - a.t1 > 12) continue;
    if (b.start <= a.end && b.start >= a.start - 2) {
      if (b.start <= a.start + 1) a.mistake = 'full';
      else {
        const frac = (b.start - a.start) / (a.end - a.start + 1);
        const cut = quietestNear(db, a.t0 + frac * (a.t1 - a.t0));
        if (cut - a.t0 > 0.4 && a.t1 - cut > 0.25) { a.mistake = 'partial'; a.cutAt = +cut.toFixed(2); }
        else a.mistake = 'full';
      }
      // ما بين الخطأ والتصحيح (تردد/فتح من المأموم) يُعدّ جزءاً من الخطأ
      for (let k = i + 1; k < j; k++) segs[k].mistakeGap = true;
    }
  }
  return segs;
}

export function keepFn(opts) {
  return (s) => {
    if (s.keep === true || s.keep === false) return s.keep;
    switch (s.kind) {
      case 'takbeer': return !opts.removeTakbeer;
      case 'tasmee': case 'ameen': case 'tasleem': return !opts.removeAdhkar;
      case 'fatiha': if (opts.removeFatiha) return false; break;
      case 'noise': if (opts.reduceNoise) return false; break;
    }
    if (opts.fixMistakes && (s.mistake === 'full' || s.mistakeGap)) return false;
    return true;
  };
}

// تنظيف النص من التكرار الآلي الذي ينتجه النموذج على الضجيج أو الموسيقى
export function cleanText(text) {
  let w = String(text || '').replace(/[.،,؟?!…]+/g, ' ').split(/\s+/).filter(Boolean);
  const before = w.length;
  for (let n = 1; n <= 4; n++) {
    const out = [];
    for (let i = 0; i < w.length; ) {
      const g = w.slice(i, i + n).join(' ');
      let r = 1;
      while (i + (r + 1) * n <= w.length && w.slice(i + r * n, i + (r + 1) * n).join(' ') === g) r++;
      if (r >= 3) { out.push(...w.slice(i, i + n)); i += r * n; }
      else { out.push(w[i]); i++; }
    }
    w = out;
  }
  const uniq = new Set(w).size;
  const halluc = before >= 6 && (w.length / before < 0.6 || uniq / Math.max(1, w.length) < 0.35);
  return { text: w.join(' '), halluc };
}

export function prepared(segments, opts) {
  return segments.map((s) => ({ ...s, cut: opts.fixMistakes && s.mistake === 'partial' && s.keep !== true ? s.cutAt : null }));
}

export async function renderRecitation(src, duration, segments, opts, report) {
  const keep = keepFn(opts);
  const segs = prepared(segments, opts);
  const plan = buildKeepPlan(segs, keep, opts, duration);
  report?.({ stage: 'render', p: 0 });
  const out = await renderPlan(src, WORK_RATE, plan, opts);
  const peaks = computePeaks(out);
  report?.({ stage: 'encode', p: 0 });
  const mp3 = await encodeMp3(out, WORK_RATE, (p) => report?.({ stage: 'encode', p }));
  return { blob: mp3, peaks, duration: out.length / WORK_RATE };
}

// ملخص السور والآيات المقروءة
export function summarize(segments, opts) {
  const keep = keepFn(opts);
  const parts = [];
  for (const s of segments) {
    if (!(s.kind === 'quran' || s.kind === 'fatiha') || !s.s) continue;
    if (s.mistake === 'full' && opts.fixMistakes) continue;
    if (s.s2 && s.s2 !== s.s) { parts.push([s.s, s.a1, ayahCount(s.s), keep(s)]); parts.push([s.s2, 1, s.a2, keep(s)]); }
    else parts.push([s.s, s.a1, s.a2, keep(s)]);
  }
  const bySurah = new Map();
  const order = [];
  for (const [sr, a1, a2, k] of parts) {
    if (a1 < 1) continue;
    let list = bySurah.get(sr);
    if (!list) { bySurah.set(sr, (list = [])); order.push(sr); }
    const r = list.find((x) => a1 <= x.a2 + 2 && a2 >= x.a1 - 2);
    if (r) { r.a1 = Math.min(r.a1, a1); r.a2 = Math.max(r.a2, a2); r.kept ||= k; }
    else list.push({ s: sr, a1, a2, kept: k });
  }
  const ranges = [];
  order.forEach((sr) => bySurah.get(sr).sort((a, b) => a.a1 - b.a1).forEach((r) => ranges.push(r)));
  const { primary, sortKey } = primaryOf(ranges);
  const key = { s: primary };
  const counts = {};
  for (const s of segments) counts[s.kind] = (counts[s.kind] || 0) + 1;
  counts.mistakes = segments.filter((s) => s.mistake).length;
  return { ranges, sortKey, primarySurah: key?.s || null, counts };
}

// السورة الرئيسية = الأكثر آيات في التلاوة (لا الأصغر رقماً)، لتجنّب أن يغيّرها مقطع شاذ واحد
export function primaryOf(ranges, override) {
  const tally = new Map();
  for (const r of ranges || []) if (r.s !== 1) tally.set(r.s, (tally.get(r.s) || 0) + (r.a2 - r.a1 + 1));
  let primary = override || null;
  if (!primary) {
    let best = -1;
    for (const [s, n] of tally) if (n > best) { best = n; primary = s; }
    if (!primary && ranges?.length) primary = ranges[0].s;
  }
  const first = (ranges || []).filter((r) => r.s === primary).sort((a, b) => a.a1 - b.a1)[0];
  return { primary, sortKey: primary ? primary * 1000 + (first ? first.a1 : 1) : 999999, tally };
}

export function autoTitle(ranges) {
  const { tally } = primaryOf(ranges);
  const max = Math.max(0, ...tally.values());
  // إخفاء المقاطع الشاذة (سورة بآية واحدة بينما الرئيسية أطول بكثير)
  const main = ranges.filter((r) => r.s !== 1 && (tally.get(r.s) || 0) >= Math.max(2, max * 0.15));
  const use = main.length ? main : ranges.filter((r) => r.s !== 1).length ? ranges.filter((r) => r.s !== 1) : ranges;
  if (!use.length) return 'تلاوة غير مصنّفة';
  const label = (r) => {
    const full = r.a1 === 1 && r.a2 === ayahCount(r.s);
    if (full) return `سورة ${SURAH_NAMES[r.s]}`;
    return r.a1 === r.a2 ? `${SURAH_NAMES[r.s]} ${arNum(r.a1)}` : `${SURAH_NAMES[r.s]} ${arNum(r.a1)}–${arNum(r.a2)}`;
  };
  const first = use.slice(0, 2).map(label).join(' · ');
  return use.length > 2 ? `${first} وغيرها` : first;
}

export async function warmup(settings, onProgress) {
  const asr = await getASR(settings, onProgress);
  return asr.info;
}
