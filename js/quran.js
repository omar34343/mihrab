// بيانات القرآن الكريم + محرك المطابقة بين النص المفرَّغ والمصحف
// النص العثماني للعرض، و"هيكل" مبسّط للمطابقة يتجاوز فروق الرسم والإملاء

export const SURAH_NAMES = [];
let SURAHS = null;            // [[name, [ayah...]], ...]
let IDX = null;               // فهرس المطابقة

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
export const arNum = (n) => String(n).replace(/\d/g, (d) => AR_DIGITS[d]);

// تبسيط النص: إزالة التشكيل وعلامات الوقف وتوحيد الهمزات وحذف الألف
export function skeleton(text) {
  return text
    .replace(/[\u0670\u06E5\u06E6]/g, '')
    .replace(/[\u064B-\u065F\u06D6-\u06ED\u0640\u2009\u200C\u200D\u200F]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ء/g, '')
    .replace(/ا/g, '')
    .replace(/[^\u0621-\u064A\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

export async function loadQuran(base = './') {
  if (SURAHS) return SURAHS;
  const res = await fetch(base + 'data/quran.json');
  SURAHS = await res.json();
  SURAHS.forEach((s, i) => (SURAH_NAMES[i + 1] = s[0]));
  return SURAHS;
}
export function setQuranData(data) {
  SURAHS = data;
  data.forEach((s, i) => (SURAH_NAMES[i + 1] = s[0]));
}
export const ayahCount = (s) => SURAHS[s - 1][1].length;
export const ayahText = (s, a) => SURAHS[s - 1][1][a - 1];

function trigrams(w) {
  const p = `#${w}#`;
  const out = [];
  if (p.length < 3) return [p];
  for (let i = 0; i < p.length - 2; i++) out.push(p.slice(i, i + 3));
  return out;
}
function dice(a, b) {
  if (a === b) return 1;
  const ta = trigrams(a), tb = trigrams(b);
  const m = new Map();
  ta.forEach((t) => m.set(t, (m.get(t) || 0) + 1));
  let inter = 0;
  tb.forEach((t) => { const c = m.get(t); if (c) { inter++; m.set(t, c - 1); } });
  return (2 * inter) / (ta.length + tb.length);
}

export function buildIndex() {
  if (IDX) return IDX;
  const words = [], wS = [], wA = [];
  const ayahStart = [];
  SURAHS.forEach((s, si) => {
    ayahStart[si + 1] = [];
    s[1].forEach((ay, ai) => {
      ayahStart[si + 1][ai + 1] = words.length;
      for (const w of skeleton(ay)) { words.push(w); wS.push(si + 1); wA.push(ai + 1); }
    });
  });
  const vocab = new Map();
  const occ = [];
  const vocabList = [];
  const wid = new Int32Array(words.length);
  words.forEach((w, i) => {
    let id = vocab.get(w);
    if (id === undefined) { id = vocabList.length; vocab.set(w, id); vocabList.push(w); occ.push([]); }
    occ[id].push(i);
    wid[i] = id;
  });
  const tri = new Map();
  vocabList.forEach((w, id) => {
    for (const t of new Set(trigrams(w))) {
      let a = tri.get(t); if (!a) tri.set(t, (a = [])); a.push(id);
    }
  });
  const N = words.length;
  const idf = occ.map((o) => Math.log(N / o.length));
  IDX = { words, wid, wS: Uint8Array.from(wS), wA: Uint16Array.from(wA), ayahStart, vocab, vocabList, occ, idf, tri, N,
    votes: new Float32Array(N + 256), fuzzyCache: new Map() };
  return IDX;
}

function candidates(tok) {
  const X = IDX;
  const exact = X.vocab.get(tok);
  if (exact !== undefined) return [[exact, 1]];
  if (X.fuzzyCache.has(tok)) return X.fuzzyCache.get(tok);
  const counts = new Map();
  for (const t of new Set(trigrams(tok))) {
    const ids = X.tri.get(t); if (!ids || ids.length > 4000) continue;
    for (const id of ids) counts.set(id, (counts.get(id) || 0) + 1);
  }
  const scored = [];
  const tl = trigrams(tok).length;
  for (const [id, c] of counts) {
    if (c < Math.max(1, tl * 0.3)) continue;
    const s = dice(tok, X.vocabList[id]);
    if (s >= 0.55) scored.push([id, s]);
  }
  scored.sort((a, b) => b[1] - a[1]);
  const res = scored.slice(0, 4);
  X.fuzzyCache.set(tok, res);
  return res;
}

function wordSim(tok, pos) {
  const w = IDX.words[pos];
  if (w === tok) return 1;
  // أدوات ملتصقة شائعة (و، ف) قد تُفصل في التفريغ
  return dice(tok, w);
}

// مطابقة مقطع مفرَّغ مع موضعه في المصحف
// prev: موضع آخر كلمة مطابقة سابقاً (لترجيح القراءة المتتابعة)
export function matchText(text, prev = -1) {
  const X = buildIndex();
  const toks = skeleton(text);
  const n = toks.length;
  if (!n) return null;
  const votes = X.votes;
  const touched = [];
  // نقاط الترجيح: [موضع، وزن]
  const anchors = Array.isArray(prev) ? prev.filter((a) => a && a[0] >= -1) : prev >= 0 ? [[prev, 0.8]] : [];
  const OFF = 128;
  toks.forEach((tok, i) => {
    for (const [id, sim] of candidates(tok)) {
      const o = X.occ[id];
      if (o.length > 3500) continue;
      const w = sim * sim * (X.idf[id] + 0.5);
      for (let k = 0; k < o.length; k++) {
        const off = o[k] - i + OFF;
        if (off < 0 || off >= votes.length) continue;
        if (votes[off] === 0) touched.push(off);
        votes[off] += w;
      }
    }
  });
  if (!touched.length) return null;
  let best = -1, bestScore = 0;
  for (const off of touched) {
    // تسامح مع حذف/زيادة كلمة
    let s = votes[off] + 0.6 * ((votes[off - 1] || 0) + (votes[off + 1] || 0)) + 0.3 * ((votes[off - 2] || 0) + (votes[off + 2] || 0));
    if (anchors.length) {
      let bonus = 0;
      for (const [p, wgt] of anchors) {
        const d = off - OFF - (p + 1);
        const ad = d < 0 ? -d * 1.5 : d;
        bonus = Math.max(bonus, wgt * Math.exp(-ad / 60));
      }
      s *= 1 + bonus;
    }
    if (s > bestScore) { bestScore = s; best = off - OFF; }
  }
  for (const off of touched) votes[off] = 0;

  // محاذاة محلية دقيقة لتحديد بداية ونهاية المقطع
  const lo = Math.max(0, best - 6), hi = Math.min(X.N - 1, best + n + 8);
  const m = hi - lo + 1;
  const H = Array.from({ length: n + 1 }, () => new Float32Array(m + 1));
  const B = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
  let maxV = 0, mi = 0, mj = 0;
  const target = best + n - 1;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const sim = wordSim(toks[i - 1], lo + j - 1);
      const diag = H[i - 1][j - 1] + (sim >= 0.5 ? sim * 2 - 0.4 : -1);
      const up = H[i - 1][j] - 0.7;
      const left = H[i][j - 1] - 0.7;
      let v = 0, b = 0;
      if (diag > v) { v = diag; b = 1; }
      if (up > v) { v = up; b = 2; }
      if (left > v) { v = left; b = 3; }
      H[i][j] = v; B[i][j] = b;
      if (v > maxV + 1e-6 || (v > 0 && Math.abs(v - maxV) <= 1e-6 && Math.abs(lo + j - 1 - target) < Math.abs(lo + mj - 1 - target))) { maxV = v; mi = i; mj = j; }
    }
  }
  if (maxV <= 0) return null;
  let i = mi, j = mj, matched = 0, si = mi, sj = mj;
  while (i > 0 && j > 0 && H[i][j] > 0) {
    const b = B[i][j];
    if (b === 1) { if (wordSim(toks[i - 1], lo + j - 1) >= 0.5) matched++; si = i; sj = j; i--; j--; }
    else if (b === 2) i--;
    else if (b === 3) j--;
    else break;
  }
  const start = lo + sj - 1, end = lo + mj - 1;
  return {
    start, end,
    s: X.wS[start], a1: X.wA[start], s2: X.wS[end], a2: X.wA[end],
    matched, n, quality: matched / n, score: maxV,
  };
}

// تصنيف الأذكار غير القرآنية في الصلاة
export function classifyAdhkar(text) {
  const t = skeleton(text);
  if (!t.length) return null;
  const j = t.join(' ');
  const set = new Set(t);
  const only = (allowed) => t.every((w) => allowed.has(w));
  if (t.length <= 6 && only(new Set(['لله', 'ولله', 'كبر', 'لله كبر'])) && set.has('كبر')) return 'takbeer';
  if (t.length <= 7 && /سمع/.test(j) && /حمد/.test(j)) return 'tasmee';
  if (t.length <= 6 && /ربن/.test(j) && /(ولك|لك) ?لحمد/.test(j)) return 'tasmee';
  if (t.length <= 3 && only(new Set(['مين', 'امين', 'ومين']))) return 'ameen';
  if (/سلم عليكم/.test(j) && t.length <= 8 && !/قيل/.test(j)) return 'tasleem';
  if (/^(عوذ|عود)/.test(j) && /شيطن|شيطان/.test(j) && t.length <= 8) return 'istiadha';
  return null;
}

const BASMALA = 'بسم لله لرحمن لرحيم';
export function isBasmalaText(text) {
  const t = skeleton(text);
  if (!t.length || t.length > 5) return false;
  return dice(t.join(''), BASMALA.replace(/ /g, '')) >= 0.72;
}
export const fatihaEndPos = () => buildIndex().ayahStart[2][1] - 1;

export function isBasmalaMatch(m) {
  if (!m) return false;
  const X = IDX;
  const b0 = X.ayahStart[1][1], b1 = X.ayahStart[1][2] - 1;
  if (m.start >= b0 && m.end <= b1 && m.n <= 6) return true;
  return false;
}

export function rangeLabel(r) {
  const name = SURAH_NAMES[r.s];
  if (r.a1 === r.a2) return `${name} ${arNum(r.a1)}`;
  return `${name} ${arNum(r.a1)}–${arNum(r.a2)}`;
}
