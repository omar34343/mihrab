// أدوات الصوت: فك الترميز، إعادة التشكيل، كشف الكلام، القص والدمج، الموجة

export const WORK_RATE = 24000; // معدل العمل والحفظ
export const ASR_RATE = 16000;  // معدل نموذج التفريغ

export async function decodeToMono(blob, rate = WORK_RATE) {
  const buf = await blob.arrayBuffer();
  const ctx = new OfflineAudioContext(1, 1, rate);
  const ab = await ctx.decodeAudioData(buf);
  const n = ab.length, ch = ab.numberOfChannels;
  if (ch === 1) return ab.getChannelData(0).slice();
  const out = new Float32Array(n);
  for (let c = 0; c < ch; c++) {
    const d = ab.getChannelData(c);
    for (let i = 0; i < n; i++) out[i] += d[i] / ch;
  }
  return out;
}

export async function resample(data, fromRate, toRate) {
  if (fromRate === toRate) return data;
  const len = Math.ceil((data.length * toRate) / fromRate);
  const ctx = new OfflineAudioContext(1, len, toRate);
  const b = ctx.createBuffer(1, data.length, fromRate);
  b.copyToChannel(data, 0);
  const src = ctx.createBufferSource();
  src.buffer = b; src.connect(ctx.destination); src.start();
  const r = await ctx.startRendering();
  return r.getChannelData(0).slice();
}

function percentile(arr, p) {
  const a = Float32Array.from(arr).sort();
  return a[Math.min(a.length - 1, Math.floor(p * a.length))];
}

// كشف مقاطع الكلام اعتماداً على الطاقة (يناسب التلاوة: وقفات بين الآيات)
export function detectSpeech(x, rate = ASR_RATE, { minPause = 0.42, minSpeech = 0.18, maxLen = 26 } = {}) {
  const hop = Math.round(rate * 0.02);
  const nf = Math.floor(x.length / hop);
  const db = new Float32Array(nf);
  for (let f = 0; f < nf; f++) {
    let s = 0;
    for (let i = f * hop, e = i + hop; i < e; i++) s += x[i] * x[i];
    db[f] = 10 * Math.log10(s / hop + 1e-10);
  }
  const floor = percentile(db, 0.1), loud = percentile(db, 0.95);
  const thr = floor + Math.max(6, 0.3 * (loud - floor));
  let sp = new Uint8Array(nf);
  for (let f = 0; f < nf; f++) sp[f] = db[f] > thr ? 1 : 0;
  // ملء الوقفات القصيرة
  const fillP = Math.round(minPause / 0.02);
  let last = -1;
  for (let f = 0; f < nf; f++) {
    if (sp[f]) { if (last >= 0 && f - last - 1 > 0 && f - last - 1 < fillP) for (let k = last + 1; k < f; k++) sp[k] = 1; last = f; }
  }
  const runs = [];
  let st = -1;
  for (let f = 0; f <= nf; f++) {
    const v = f < nf ? sp[f] : 0;
    if (v && st < 0) st = f;
    if (!v && st >= 0) { if ((f - st) * 0.02 >= minSpeech) runs.push([st, f]); st = -1; }
  }
  // تقسيم المقاطع الطويلة عند أهدأ نقطة
  const out = [];
  const maxF = Math.round(maxLen / 0.02), minF = Math.round(10 / 0.02);
  const split = (a, b) => {
    if (b - a <= maxF) { out.push([a, b]); return; }
    let best = a + maxF, bv = Infinity;
    for (let f = a + minF; f < Math.min(b - minF / 2, a + maxF); f++) {
      const v = (db[f - 1] + db[f] + db[f + 1]) / 3;
      if (v < bv) { bv = v; best = f; }
    }
    out.push([a, best]); split(best, b);
  };
  runs.forEach(([a, b]) => split(a, b));
  return { segments: out.map(([a, b]) => ({ t0: a * 0.02, t1: b * 0.02 })), db, floor, thr, hop: 0.02 };
}

// أهدأ لحظة قرب زمن معين (لقص المقطع الخاطئ دون قطع كلمة)
export function quietestNear(db, t, radius = 0.45) {
  const f0 = Math.max(1, Math.round((t - radius) / 0.02)), f1 = Math.min(db.length - 2, Math.round((t + radius) / 0.02));
  let best = Math.round(t / 0.02), bv = Infinity;
  for (let f = f0; f <= f1; f++) { const v = db[f - 1] + db[f] + db[f + 1]; if (v < bv) { bv = v; best = f; } }
  return best * 0.02;
}

export function rms(x, rate, t0, t1) {
  const a = Math.max(0, Math.floor(t0 * rate)), b = Math.min(x.length, Math.floor(t1 * rate));
  let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, b - a));
}

// بناء خطة القص: قائمة مقاطع الإبقاء [بداية، نهاية] على الملف الأصلي
export function buildKeepPlan(segments, keepFn, opts, duration) {
  const pre = 0.09, post = 0.16;
  const maxGap = opts.removeSilence ? opts.maxGap ?? 0.7 : Infinity;
  const segs = segments.map((s) => ({ ...s, end: s.cut ?? s.t1 })).sort((a, b) => a.t0 - b.t0);
  const ranges = [];
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (!keepFn(s)) continue;
    const prev = segs[i - 1], next = segs[i + 1];
    const lowB = prev ? (prev.end + s.t0) / 2 : 0;
    let a = Math.max(lowB, s.t0 - pre);
    if (s.cut != null) { /* قص جزئي للخطأ */ }
    const gapAfter = next ? next.t0 - s.end : duration - s.end;
    const nextKept = next && keepFn(next);
    let b;
    if (nextKept && !opts.removeSilence && s.cut == null) b = next.t0 - pre; // إبقاء الوقفة الطبيعية كاملة
    else b = s.end + Math.min(Math.max(post, Math.min(gapAfter, maxGap)), gapAfter);
    if (s.cut != null) b = s.cut + 0.02;
    ranges.push([Math.max(0, a), Math.min(duration, Math.max(b, a + 0.05)), s]);
  }
  // دمج المتجاور
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] - last[1] < 0.03) { last[1] = Math.max(last[1], r[1]); last.segs.push(r[2]); }
    else merged.push(Object.assign([r[0], r[1]], { segs: [r[2]] }));
  }
  return merged;
}

// تنفيذ القص والدمج بانتقال متساوي القدرة لمنع الطقطقة
export async function renderPlan(src, rate, plan, opts) {
  const xf = Math.round(rate * 0.03);
  let total = 0;
  for (const [a, b] of plan) total += Math.round((b - a) * rate);
  total -= xf * Math.max(0, plan.length - 1);
  if (total <= 0) return new Float32Array(0);
  const out = new Float32Array(total);
  const speechMask = opts.reduceNoise ? new Uint8Array(total) : null;
  let w = 0;
  plan.forEach(([a, b], k) => {
    const i0 = Math.floor(a * rate), i1 = Math.min(src.length, Math.floor(b * rate));
    const len = i1 - i0;
    const fadeIn = k > 0 ? xf : 0;
    const startW = w - fadeIn;
    for (let i = 0; i < len; i++) {
      let v = src[i0 + i];
      if (i < fadeIn) {
        const t = i / fadeIn;
        out[startW + i] = out[startW + i] * Math.cos(t * Math.PI / 2) + v * Math.sin(t * Math.PI / 2);
      } else if (startW + i < total) out[startW + i] = v;
    }
    if (speechMask) {
      for (const s of plan[k].segs) {
        const s0 = Math.max(i0, Math.floor((s.t0 - 0.05) * rate)), s1 = Math.min(i1, Math.floor(((s.cut ?? s.t1) + 0.12) * rate));
        for (let i = s0; i < s1; i++) { const p = startW + (i - i0); if (p >= 0 && p < total) speechMask[p] = 1; }
      }
    }
    w = startW + len;
  });

  // تخفيف الضوضاء: خفض صوت الفواصل غير الكلامية بتدرّج ناعم
  if (speechMask) {
    const g = 0.28, ramp = Math.round(rate * 0.06);
    let gain = 1;
    for (let i = 0; i < total; i++) {
      const target = speechMask[i] ? 1 : g;
      gain += (target - gain) / ramp;
      out[i] *= gain;
    }
  }
  // تنقية: مرشح تمرير عالٍ + ضاغط لطيف
  const ctx = new OfflineAudioContext(1, total, rate);
  const buf = ctx.createBuffer(1, total, rate);
  buf.copyToChannel(out, 0);
  const srcN = ctx.createBufferSource(); srcN.buffer = buf;
  let node = srcN;
  if (opts.reduceNoise) {
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 85; hp.Q.value = 0.7;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 9500;
    const hum = ctx.createBiquadFilter(); hum.type = 'notch'; hum.frequency.value = 50; hum.Q.value = 8;
    node.connect(hum); hum.connect(hp); hp.connect(lp); node = lp;
  }
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -20; comp.ratio.value = 2.5; comp.knee.value = 12; comp.attack.value = 0.01; comp.release.value = 0.25;
  node.connect(comp); comp.connect(ctx.destination);
  srcN.start();
  const r = (await ctx.startRendering()).getChannelData(0).slice();
  // تطبيع الذروة إلى -1dB
  let peak = 0; for (let i = 0; i < r.length; i++) { const v = Math.abs(r[i]); if (v > peak) peak = v; }
  const gain = Math.min(4, 0.89 / (peak || 1));
  for (let i = 0; i < r.length; i++) r[i] *= gain;
  return r;
}

export function computePeaks(x, bins = 720) {
  const out = new Array(bins).fill(0);
  const step = x.length / bins;
  for (let b = 0; b < bins; b++) {
    let m = 0;
    const a = Math.floor(b * step), e = Math.floor((b + 1) * step);
    for (let i = a; i < e; i += 4) { const v = Math.abs(x[i]); if (v > m) m = v; }
    out[b] = m;
  }
  const mx = Math.max(...out) || 1;
  return out.map((v) => Math.round((v / mx) * 100) / 100);
}

export function encodeWav(x, rate) {
  const buf = new ArrayBuffer(44 + x.length * 2);
  const v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + x.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, x.length * 2, true);
  for (let i = 0; i < x.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x[i])) * 0x7fff, true);
  return new Blob([buf], { type: 'audio/wav' });
}

export function encodeMp3(x, rate, onProgress, kbps = 64) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./mp3-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      if (e.data.type === 'progress') onProgress?.(e.data.p);
      else if (e.data.type === 'done') { worker.terminate(); resolve(new Blob(e.data.chunks, { type: 'audio/mpeg' })); }
      else if (e.data.type === 'error') { worker.terminate(); reject(new Error(e.data.message)); }
    };
    worker.onerror = (e) => { worker.terminate(); reject(e); };
    const copy = x.slice();
    worker.postMessage({ samples: copy, rate, kbps }, [copy.buffer]);
  });
}

export const fmtTime = (t) => {
  if (!isFinite(t)) t = 0;
  t = Math.max(0, Math.round(t));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
};
