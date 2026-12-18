// تصدير ختمة القارئ مرتّبة حسب السور:
// يقص كل تلاوة عند حدود السور، ويجمع أجزاء السورة من عدة تلاوات بالترتيب، ثم يصدّر ZIP (ملف لكل سورة) أو ملفاً واحداً
import { buildKeepPlan, encodeMp3, WORK_RATE } from './audio.js';
import { keepFn, prepared, DEFAULT_OPTS } from './engine.js';
import { buildIndex, ayahCount, SURAH_NAMES } from './quran.js';
import { getFile } from './cloud.js';

const XF = Math.round(WORK_RATE * 0.03); // نفس انتقال الدمج في renderPlan
const MP3_BYTES_PER_SEC = 8000;           // 64kbps ثابت
const FRAME = 192;                         // حجم إطار MP3 عند 24kHz و64kbps

// موضع كل مقطع داخل الملف المعالج (يحاكي حسابات القص والدمج بدقة)
export function outMap(rec) {
  // التسجيل المدمج: أزمنة المقاطع محفوظة مباشرة على الملف الناتج
  if (rec.merged || rec.edited) return new Map(rec.segments.map((s) => [s.i, [s.t0, s.t1]]));
  const opts = { ...DEFAULT_OPTS, ...rec.opts };
  const segs = prepared(rec.segments, opts);
  const plan = buildKeepPlan(segs, keepFn(opts), opts, rec.origDuration);
  const srcLen = Math.floor(rec.origDuration * WORK_RATE);
  const map = new Map();
  let w = 0;
  plan.forEach(([a, b], k) => {
    const i0 = Math.floor(a * WORK_RATE), i1 = Math.min(srcLen, Math.floor(b * WORK_RATE));
    const startW = w - (k > 0 ? XF : 0);
    for (const s of plan[k].segs) {
      const end = s.cut ?? s.t1;
      const o0 = (startW + Math.max(0, Math.floor(s.t0 * WORK_RATE) - i0)) / WORK_RATE;
      const o1 = (startW + Math.min(i1 - i0, Math.floor(end * WORK_RATE) - i0)) / WORK_RATE;
      map.set(s.i, [Math.max(0, o0), Math.max(o0, o1)]);
    }
    w = startW + (i1 - i0);
  });
  return map;
}

// قطع السور من كل التلاوات
function pieces(recs) {
  const X = buildIndex();
  const out = [];
  recs.forEach((rec, ri) => {
    const map = outMap(rec);
    for (const s of rec.segments) {
      if (!(s.kind === 'quran' || s.kind === 'fatiha') || !s.s) continue;
      const pos = map.get(s.i);
      if (!pos) continue; // مقطع محذوف (خطأ مصحَّح، فاتحة محذوفة…)
      const [o0, o1] = pos;
      const base = { rec, ri, segI: s.i };
      if (s.a1 === 0) { out.push({ ...base, s: s.s, a1: 0, a2: 0, o0, o1 }); continue; } // بسملة السورة
      if (s.s2 && s.s2 !== s.s && s.start != null) {
        // مقطع يعبر حدود سورتين: يُقص عند بداية السورة التالية
        const boundary = X.ayahStart[s.s2][1];
        const f = Math.min(0.95, Math.max(0.05, (boundary - s.start) / (s.end - s.start + 1)));
        const cut = o0 + f * (o1 - o0);
        out.push({ ...base, s: s.s, a1: s.a1, a2: ayahCount(s.s), o0, o1: cut });
        out.push({ ...base, s: s.s2, a1: 1, a2: s.a2, o0: cut, o1 });
      } else out.push({ ...base, s: s.s, a1: s.a1, a2: s.a2, o0, o1 });
    }
  });
  return out;
}

// تحليل التغطية: لكل سورة القطع المختارة (بلا تكرار) والآيات الناقصة
export function coverage(recs) {
  const all = pieces(recs);
  const bySurah = new Map();
  for (const p of all) { if (!bySurah.has(p.s)) bySurah.set(p.s, []); bySurah.get(p.s).push(p); }
  const result = [];
  for (let s = 1; s <= 114; s++) {
    const cands = (bySurah.get(s) || []).slice();
    const picked = [];
    let covered = -1, last = null;
    while (cands.length) {
      let el = cands.filter((c) => c.a2 > covered && c.a1 <= covered + 1);
      if (!el.length) {
        const rest = cands.filter((c) => c.a2 > covered);
        if (!rest.length) break;
        const minA = Math.min(...rest.map((c) => c.a1));
        el = rest.filter((c) => c.a1 === minA);
      }
      // الأولوية للاستمرار المتصل من نفس التلاوة، ثم الأقدم ترتيباً
      const cont = last ? el.filter((c) => c.ri === last.ri && c.o0 >= last.o1 - 0.05).sort((x, y) => x.o0 - y.o0)[0] : null;
      const pick = cont || el.sort((x, y) => x.ri - y.ri || x.o0 - y.o0)[0];
      picked.push(pick); covered = Math.max(covered, pick.a2); last = pick;
      cands.splice(cands.indexOf(pick), 1);
    }
    const have = new Uint8Array(ayahCount(s) + 1);
    for (const p of picked) for (let a = Math.max(1, p.a1); a <= Math.min(ayahCount(s), p.a2); a++) have[a] = 1;
    const missing = [];
    for (let a = 1; a <= ayahCount(s); a++) if (!have[a]) missing.push(a);
    // دمج القطع المتتالية من نفس التلاوة في مقطع متصل (للحفاظ على الوقفات الطبيعية)
    const chunks = [];
    for (const p of picked) {
      const last = chunks[chunks.length - 1];
      if (last && last.ri === p.ri && p.o0 >= last.o1 - 0.05 && p.o0 - last.o1 < 4) { last.o1 = Math.max(last.o1, p.o1); last.a2 = Math.max(last.a2, p.a2); }
      else chunks.push({ rec: p.rec, ri: p.ri, o0: p.o0, o1: p.o1, a1: p.a1, a2: p.a2 });
    }
    result.push({ s, name: SURAH_NAMES[s], total: ayahCount(s), missing, chunks, status: !chunks.length ? 'none' : missing.length ? 'partial' : 'full' });
  }
  return result;
}

// قراءة جزء من ملف MP3 المعالج دون فك ترميز الملف كاملاً (توفير للذاكرة)
async function decodeRange(blob, o0, o1) {
  const pad = 0.4;
  const b0 = Math.max(0, Math.floor(((o0 - pad) * MP3_BYTES_PER_SEC) / FRAME) * FRAME);
  const b1 = Math.min(blob.size, Math.ceil(((o1 + pad) * MP3_BYTES_PER_SEC) / FRAME) * FRAME);
  const buf = await blob.slice(b0, b1).arrayBuffer();
  const ctx = new OfflineAudioContext(1, 1, WORK_RATE);
  const ab = await ctx.decodeAudioData(buf);
  const d = ab.getChannelData(0);
  const t0 = b0 / MP3_BYTES_PER_SEC;
  const s0 = Math.max(0, Math.round((o0 - t0) * WORK_RATE)), s1 = Math.min(d.length, Math.round((o1 - t0) * WORK_RATE));
  return d.slice(s0, Math.max(s0, s1));
}

function joinChunks(parts) {
  const gap = Math.round(WORK_RATE * 0.6), fade = Math.round(WORK_RATE * 0.02);
  const total = parts.reduce((a, p) => a + p.length, 0) + gap * Math.max(0, parts.length - 1);
  const out = new Float32Array(total);
  let w = 0;
  parts.forEach((p, k) => {
    for (let i = 0; i < p.length; i++) {
      let g = 1;
      if (i < fade) g = i / fade; else if (i > p.length - fade) g = (p.length - i) / fade;
      out[w + i] = p[i] * g;
    }
    w += p.length + (k < parts.length - 1 ? gap : 0);
  });
  return out;
}

// ——— كاتب ZIP بسيط (تخزين دون ضغط — MP3 مضغوط أصلاً) ———
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
export class ZipWriter {
  constructor() { this.parts = []; this.central = []; this.offset = 0; }
  add(name, u8) {
    const nameB = new TextEncoder().encode(name);
    const crc = crc32(u8);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint32(14, crc, true); h.setUint32(18, u8.length, true); h.setUint32(22, u8.length, true); h.setUint16(26, nameB.length, true);
    this.parts.push(h.buffer, nameB, u8);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint32(16, crc, true); c.setUint32(20, u8.length, true); c.setUint32(24, u8.length, true); c.setUint16(28, nameB.length, true);
    c.setUint32(42, this.offset, true);
    this.central.push(c.buffer, nameB);
    this.offset += 30 + nameB.length + u8.length;
    this.count = (this.count || 0) + 1;
  }
  blob() {
    const size = this.central.reduce((a, p) => a + p.byteLength, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, this.count, true); e.setUint16(10, this.count, true);
    e.setUint32(12, size, true); e.setUint32(16, this.offset, true);
    return new Blob([...this.parts, ...this.central, e.buffer], { type: 'application/zip' });
  }
}

// التصدير الكامل
export async function exportMushaf(recs, { mode = 'zip', includePartial = true, reciterName = '' }, report) {
  const cov = coverage(recs).filter((c) => c.chunks.length && (includePartial || c.status === 'full'));
  if (!cov.length) throw new Error('لا توجد سور قابلة للتصدير');
  const blobs = new Map();
  const getOut = async (rec) => {
    if (!blobs.has(rec.id)) {
      const b = await getFile(rec, 'out');
      if (!b) throw new Error(`ملف التلاوة «${rec.title}» غير موجود`);
      blobs.set(rec.id, b);
      if (blobs.size > 6) blobs.delete(blobs.keys().next().value);
    }
    return blobs.get(rec.id);
  };
  const zip = mode === 'zip' ? new ZipWriter() : null;
  const singles = [];
  for (const [k, c] of cov.entries()) {
    report?.({ p: k / cov.length, label: `${String(c.s).padStart(3, '0')} ${c.name}`, k, n: cov.length });
    const parts = [];
    for (const ch of c.chunks) parts.push(await decodeRange(await getOut(ch.rec), Math.max(0, ch.o0 - 0.08), ch.o1 + 0.25));
    const pcm = joinChunks(parts);
    const mp3 = await encodeMp3(pcm, WORK_RATE, null, 64);
    const name = `${String(c.s).padStart(3, '0')} ${c.name}${c.status === 'partial' ? ' (ناقصة)' : ''}.mp3`;
    if (zip) zip.add(name, new Uint8Array(await mp3.arrayBuffer()));
    else singles.push(mp3);
  }
  report?.({ p: 1, label: 'جارٍ تجهيز الملف…' });
  const base = (reciterName || 'محراب').replace(/[\\/:*?"<>|]/g, '');
  return mode === 'zip'
    ? { blob: zip.blob(), name: `${base} - المصحف مرتب بالسور.zip`, count: cov.length }
    : { blob: new Blob(singles, { type: 'audio/mpeg' }), name: `${base} - المصحف كاملاً.mp3`, count: cov.length };
}
