import { icon, LOGO } from './icons.js';
import { db, uid, getSetting, setSetting, storageInfo, requestPersist } from './db.js';
import * as cloud from './cloud.js';
import { loadQuran, SURAH_NAMES, arNum, ayahCount } from './quran.js';
import { coverSVG, avatarSVG, hashCode } from './cover.js';
import { posterSVG, posterPNG } from './poster.js';
import { mountEditor, remapTimes } from './editor.js';
import { player, drawWave, bindSeek } from './player.js';
import { analyze, renderRecitation, summarize, autoTitle, keepFn, DEFAULT_OPTS, ENGINES, KIND_LABELS, warmup, primaryOf } from './engine.js';
import { decodeToMono, fmtTime, WORK_RATE, encodeMp3 } from './audio.js';

// ——— الحالة ———
const S = {
  reciters: [], recs: [],
  settings: { engine: 'basira', device: 'auto', openaiKey: '', theme: 'dark', defaultOpts: { ...DEFAULT_OPTS } },
  filters: { q: '', reciter: '', surah: '', maqam: new Set(), type: new Set(), sort: 'mushaf' },
};
const MAQAMAT = ['بياتي', 'صبا', 'حجاز', 'نهاوند', 'رست', 'سيكاه', 'عجم', 'كرد'];
const TYPES = ['تراويح', 'قيام الليل', 'صلاة فرض', 'تلاوة خاصة', 'تحقيق', 'حدر', 'مقطع نادر', 'تلاوة خاشعة'];
const KIND_COLORS = { quran: '#3fa37b', fatiha: '#7aa7c7', basmala: '#8fc1a9', takbeer: '#d8b56a', tasmee: '#c99a5a', ameen: '#c99a5a', tasleem: '#c99a5a', istiadha: '#a9b88c', noise: '#5f6e66', unknown: '#9b8fb5', mistake: '#d9775f' };

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const view = $('#view');

function toast(msg, err = false) {
  const t = document.createElement('div');
  t.className = 'toast' + (err ? ' err' : '');
  t.innerHTML = icon(err ? 'alert' : 'check', 18) + `<span>${esc(msg)}</span>`;
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), 3600);
}
const normAr = (s) => String(s || '').replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').toLowerCase();
const fmtBytes = (b) => (b > 1e9 ? (b / 1e9).toFixed(2) + ' غ.ب' : b > 1e6 ? (b / 1e6).toFixed(1) + ' م.ب' : Math.round(b / 1e3) + ' ك.ب');
const reciterName = (id) => S.reciters.find((r) => r.id === id)?.name || 'قارئ غير معروف';

// ——— الأغلفة ———
const coverUrls = new Map();
const coverKey = (rec) => rec.files?.cover ? rec.id + ':' + rec.files.cover.v : null;
async function ensureCoverUrl(rec) {
  const k = coverKey(rec);
  if (!k) return null;
  if (coverUrls.has(k)) return coverUrls.get(k);
  try {
    const b = await cloud.getFile(rec, 'cover');
    if (!b) return null;
    const u = URL.createObjectURL(b);
    coverUrls.set(k, u);
    return u;
  } catch { return null; }
}
// صور القرّاء
const photoUrls = new Map();
const photoKey = (r) => (r?.photo ? r.id + ':' + r.photo.v : null);
async function ensureReciterPhoto(r) {
  const k = photoKey(r);
  if (!k) return null;
  if (photoUrls.has(k)) return photoUrls.get(k);
  try { const b = await cloud.getReciterPhoto(r); if (!b) return null; const u = URL.createObjectURL(b); photoUrls.set(k, u); return u; } catch { return null; }
}
const reciterPhotoUrl = (id) => { const r = S.reciters.find((x) => x.id === id); return r ? photoUrls.get(photoKey(r)) || null : null; };
const coverTitle = (rec) => rec.coverText?.trim() || (rec.primarySurah ? 'سورة ' + SURAH_NAMES[rec.primarySurah] : rec.title);
function avatarHTML(r) {
  const u = photoUrls.get(photoKey(r));
  return u ? `<img src="${u}" alt="" style="width:100%;height:100%;object-fit:cover;display:block">` : avatarSVG(r.name, hashCode(r.id));
}
function coverHTML(rec) {
  const k = coverKey(rec);
  if (k && coverUrls.has(k)) return `<img src="${coverUrls.get(k)}" alt="">`;
  if (rec.coverStyle !== 'pattern') return posterSVG({ title: coverTitle(rec), reciter: reciterName(rec.reciterId), photo: reciterPhotoUrl(rec.reciterId), square: true });
  const name = rec.coverText?.trim() ? rec.coverText.trim().replace(/^سورة\s+/, '') : '';
  const subtitle = rec.coverSub != null && rec.coverSub !== '' ? rec.coverSub : autoSub(rec);
  return coverSVG({ surah: rec.primarySurah, name, subtitle, palette: rec.palette, seed: hashCode(rec.id) });
}
// نطاق الآيات الفعلي للتلاوة: من تحديد المستخدم (كاملة أو من–إلى) وإلا من الاكتشاف التلقائي
function effRange(rec) {
  const s = rec.primarySurah; if (!s) return null;
  const n = ayahCount(s), ar = rec.ayahRange;
  if (ar?.full) return { s, a1: 1, a2: n, full: true };
  if (ar?.a1) return { s, a1: ar.a1, a2: Math.min(n, ar.a2 || ar.a1), full: ar.a1 === 1 && ar.a2 >= n };
  const sub = (rec.ranges || []).filter((r) => r.s === s);
  if (!sub.length) return null;
  const a1 = Math.min(...sub.map((r) => r.a1)), a2 = Math.max(...sub.map((r) => r.a2));
  return { s, a1, a2, full: a1 === 1 && a2 === n };
}
const rangeText = (r) => (!r ? '' : r.full ? 'كاملة' : r.a1 === r.a2 ? `الآية ${arNum(r.a1)}` : `الآيات ${arNum(r.a1)}–${arNum(r.a2)}`);
function autoSub(rec) {
  const r = effRange(rec);
  if (!r) return '';
  return r.full && rec.ayahRange?.full ? '' : rangeText(r);
}
// عنوان تلقائي من السورة والنطاق
const rangeTitle = (rec) => { const r = effRange(rec); return !r ? rec.title : r.full ? `سورة ${SURAH_NAMES[r.s]}` : `${SURAH_NAMES[r.s]} ${r.a1 === r.a2 ? arNum(r.a1) : arNum(r.a1) + '–' + arNum(r.a2)}`; };
async function preloadCovers(list) {
  const rids = new Set(list.map((r) => r.reciterId));
  await Promise.all([...list.filter((r) => r.files?.cover).map(ensureCoverUrl), ...S.reciters.filter((r) => rids.has(r.id)).map(ensureReciterPhoto)]);
}

// ——— البيانات ———
const sortReciters = () => S.reciters.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
// السورة الرئيسية والترتيب: من اختيار المستخدم إن وُجد، وإلا الأكثر آيات
function normRec(r) {
  const p = primaryOf(r.ranges, r.surahOverride); r.primarySurah = p.primary; r.sortKey = p.sortKey;
  const er = effRange(r); if (er) r.sortKey = er.s * 1000 + er.a1;
  return r;
}
function applyLists(l) { S.reciters = l.reciters || []; S.recs = (l.recs || []).map(normRec); sortReciters(); }
// السحابة هي المصدر: نعرض النسخة المؤقتة فوراً ثم نستبدلها بأحدث نسخة من الخادم
S.sync = { state: 'idle', error: null, at: 0 };
async function refreshFromCloud({ rerender = true } = {}) {
  if (!cloud.user) return;
  S.sync = { ...S.sync, state: 'loading', error: null };
  updateSyncBadge();
  try {
    if (!cloud.b2Info()) await cloud.checkB2();
    applyLists(await cloud.fetchAll());
    S.sync = { state: 'ok', error: null, at: Date.now() };
  } catch (err) {
    S.sync = { ...S.sync, state: 'error', error: cloud.errText(err) };
    toast('تعذّر جلب البيانات من السحابة: ' + cloud.errText(err), true);
  }
  updateSyncBadge();
  if (rerender && !modalState && !(job && job.status === 'running' && location.hash.startsWith('#/upload'))) route(false);
}
async function loadSettings() {
  const st = await getSetting('settings');
  if (st) S.settings = { ...S.settings, ...st, defaultOpts: { ...DEFAULT_OPTS, ...(st.defaultOpts || {}) } };
  S.settings.onResolved = () => saveSettings();
}
const saveSettings = () => { const { onResolved, ...st } = S.settings; return setSetting('settings', st); };
async function ensureReciter(name) {
  name = name.trim();
  let r = S.reciters.find((x) => normAr(x.name) === normAr(name));
  if (!r) { r = { id: uid(), name, createdAt: Date.now() }; await cloud.upsertReciter(r); S.reciters.push(r); sortReciters(); }
  return r;
}
const mushafSort = (a, b) => (a.sortKey ?? 1e9) - (b.sortKey ?? 1e9) || a.createdAt - b.createdAt;
const withNames = (list) => list.map((r) => ({ ...r, reciterName: reciterName(r.reciterId) }));

// ——— التنقل ———
const NAV = [
  ['#/', 'archive', 'الأرشيف'],
  ['#/reciters', 'users', 'القرّاء'],
  ['#/upload', 'upload', 'رفع تلاوة', 'cta'],
  ['#/settings', 'settings', 'الإعدادات'],
];
function renderNav() {
  const h = location.hash || '#/';
  const active = (p) => (p === '#/' ? h === '#/' || h === '' : h.startsWith(p) || (p === '#/reciters' && h.startsWith('#/reciter/')));
  $('#nav').innerHTML = NAV.map(([p, ic, t, c]) => `<a href="${p}" class="${active(p) ? 'active' : ''} ${c || ''}">${icon(ic, 18)}<span>${t}</span></a>`).join('');
  $('#bottomnav').innerHTML = NAV.map(([p, ic, t, c]) => `<a href="${p}" class="${active(p) ? 'active' : ''} ${c || ''}">${icon(ic, 22)}<span>${t}</span></a>`).join('');
}
function route(scroll = true) {
  const h = location.hash || '#/';
  renderNav();
  if (scroll !== false) window.scrollTo(0, 0);
  $('.nav').classList.toggle('hidden', !cloud.user);
  $('#bottomnav').classList.toggle('hidden', !cloud.user);
  document.body.classList.toggle('no-nav', !cloud.user);
  if (!cloud.isConfigured()) return viewSetup();
  if (!cloud.user) return viewAuth();
  if (h.startsWith('#/reciters')) return viewReciters();
  if (h.startsWith('#/reciter/')) return viewReciter(decodeURIComponent(h.split('/')[2]));
  if (h.startsWith('#/surah/')) { const [, , rid, sn] = h.split('/'); return viewSurah(decodeURIComponent(rid), +sn); }
  if (h.startsWith('#/upload')) return viewUpload();
  if (h.startsWith('#/settings')) return viewSettings();
  return viewArchive();
}
window.addEventListener('hashchange', () => route());

// ——— حالة المزامنة في الرأس ———
function updateSyncBadge() {
  const b = $('#syncBadge'); if (!b) return;
  if (!cloud.user) { b.innerHTML = ''; return; }
  const st = S.sync.state;
  b.className = 'sync-badge ' + st;
  b.title = st === 'error' ? S.sync.error : st === 'loading' ? 'جارٍ المزامنة…' : 'متزامن مع السحابة';
  b.innerHTML = icon(st === 'error' ? 'alert' : 'cloud', 18) + `<span>${st === 'loading' ? 'مزامنة…' : st === 'error' ? 'خطأ في المزامنة' : 'متزامن'}</span>`;
  b.onclick = () => refreshFromCloud();
}

// ——— إعداد الاتصال السحابي ———
function viewSetup() {
  const c = cloud.getConfig();
  view.innerHTML = `<div class="auth-wrap fade-in"><div class="panel auth-card">
    <div class="auth-logo">${LOGO}</div><h1>ربط محراب بالسحابة</h1>
    <p class="hint">تُحفظ التلاوات في حسابك على Supabase لتظهر على كل أجهزتك. أدخل بيانات مشروعك (من Project Settings ثم API).</p>
    <div class="stack">
      <label class="field"><span>Project URL</span><input class="input" id="sbUrl" dir="ltr" placeholder="https://xxxx.supabase.co" value="${esc(c.url)}"></label>
      <label class="field"><span>Anon public key</span><input class="input" id="sbKey" dir="ltr" placeholder="eyJhbGciOi…" value="${esc(c.key)}"></label>
      <button class="btn primary" id="sbSave" style="height:48px">${icon('cloud', 19)} حفظ والاتصال</button>
      <div class="note">${icon('info', 18)}<div>قبل ذلك شغّل ملف <b dir="ltr">supabase/schema.sql</b> من المستودع في SQL Editor بمشروعك، لإنشاء الجداول ومخزن الملفات وصلاحيات الوصول.</div></div>
    </div></div></div>`;
  $('#sbSave').onclick = async () => {
    const url = $('#sbUrl').value.trim(), key = $('#sbKey').value.trim();
    if (!/^https:\/\/.+/.test(url) || key.length < 20) return toast('تحقّق من الرابط والمفتاح', true);
    cloud.setConfig(url, key);
    location.reload();
  };
}

// ——— تسجيل الدخول ———
function viewAuth() {
  let mode = 'in';
  const render = () => {
    view.innerHTML = `<div class="auth-wrap fade-in"><div class="panel auth-card">
      <div class="auth-logo">${LOGO}</div><h1>${mode === 'in' ? 'تسجيل الدخول' : 'إنشاء حساب'}</h1>
      <p class="hint">سجّل الدخول بنفس الحساب على الكمبيوتر والجوال لتظهر تلاواتك في كل مكان.</p>
      <form class="stack" id="authForm">
        <label class="field"><span>البريد الإلكتروني</span><input class="input" type="email" id="aEmail" dir="ltr" autocomplete="email" required></label>
        <label class="field"><span>كلمة المرور</span><input class="input" type="password" id="aPass" dir="ltr" autocomplete="${mode === 'in' ? 'current-password' : 'new-password'}" minlength="6" required></label>
        <button class="btn primary" id="aBtn" style="height:48px" type="submit">${icon(mode === 'in' ? 'user' : 'plus', 19)} ${mode === 'in' ? 'دخول' : 'إنشاء الحساب'}</button>
        <div class="auth-msg" id="aMsg"></div>
        <button class="btn ghost" type="button" id="aSwitch">${mode === 'in' ? 'ليس لديك حساب؟ أنشئ حساباً' : 'لديك حساب؟ سجّل الدخول'}</button>
      </form></div></div>`;
    $('#aSwitch').onclick = () => { mode = mode === 'in' ? 'up' : 'in'; render(); };
    $('#authForm').onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('#aBtn'), msg = $('#aMsg');
      btn.disabled = true; msg.className = 'auth-msg'; msg.textContent = 'جارٍ الاتصال…';
      try {
        if (mode === 'in') { await cloud.signIn($('#aEmail').value.trim(), $('#aPass').value); msg.textContent = ''; }
        else {
          const r = await cloud.signUp($('#aEmail').value.trim(), $('#aPass').value);
          if (r.needsConfirm) { msg.className = 'auth-msg ok'; msg.textContent = 'أُرسلت رسالة تأكيد إلى بريدك — افتحها ثم عد وسجّل الدخول.'; mode = 'in'; }
        }
      } catch (err) { msg.className = 'auth-msg err'; msg.textContent = cloud.errText(err); }
      btn.disabled = false;
    };
  };
  render();
}

// ——— البطاقة ———
function cardHTML(rec) {
  const playing = player.isCurrent(rec.id) && player.playing;
  const tags = [...(rec.maqamat || []).map((m) => `<span class="tag maqam">${esc(m)}</span>`), ...(rec.tags || []).slice(0, 2).map((t) => `<span class="tag">${esc(t)}</span>`)].join('');
  return `<article class="card ${player.isCurrent(rec.id) ? 'playing' : ''}" data-id="${rec.id}">
    <button class="cover" data-act="open" aria-label="فتح التلاوة">${coverHTML(rec)}<span class="dur">${fmtTime(rec.duration)}</span></button>
    <button class="play-fab" data-act="play" aria-label="تشغيل">${icon(playing ? 'pause' : 'play', 20)}</button>
    <div class="card-body">
      ${rec.nickname ? `<div class="card-nick">${esc(rec.nickname)}</div>` : ''}
      <div class="card-title">${esc(rec.title)}</div>
      <div class="card-meta">${icon('user', 14)}<span>${esc(reciterName(rec.reciterId))}</span></div>
      ${tags ? `<div class="tags">${tags}</div>` : ''}
    </div>
  </article>`;
}
function bindCards(root, list) {
  root.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    const card = e.target.closest('.card');
    if (!btn || !card) return;
    const rec = S.recs.find((r) => r.id === card.dataset.id);
    if (!rec) return;
    if (btn.dataset.act === 'open') openModal(rec.id);
    if (btn.dataset.act === 'play') playFrom(list(), rec.id);
  });
}
async function playFrom(list, id) {
  if (player.isCurrent(id)) { player.toggle(); return; }
  const l = withNames(list);
  const i = l.findIndex((r) => r.id === id);
  try { await player.playQueue(l, Math.max(0, i)); } catch (err) { toast(err.message, true); }
}

// ——— الأرشيف ———
function filtered() {
  const f = S.filters;
  const q = normAr(f.q.trim());
  let list = S.recs.filter((r) => {
    if (f.reciter && r.reciterId !== f.reciter) return false;
    if (f.surah && !(r.ranges || []).some((x) => x.s === +f.surah)) return false;
    if (f.maqam.size && !(r.maqamat || []).some((m) => f.maqam.has(m))) return false;
    if (f.type.size && !(r.tags || []).some((m) => f.type.has(m))) return false;
    if (q) {
      const hay = normAr([r.title, r.nickname, reciterName(r.reciterId), ...(r.maqamat || []), ...(r.tags || []), ...(r.ranges || []).map((x) => SURAH_NAMES[x.s])].join(' '));
      if (!q.split(/\s+/).every((w) => hay.includes(w))) return false;
    }
    return true;
  });
  if (f.sort === 'mushaf') list.sort(mushafSort);
  else if (f.sort === 'new') list.sort((a, b) => b.createdAt - a.createdAt);
  else if (f.sort === 'long') list.sort((a, b) => b.duration - a.duration);
  return list;
}

function emptyArt() {
  return `<div class="art">${coverSVG({ surah: 1, subtitle: '', palette: 0 })}</div>`;
}

async function viewArchive() {
  await preloadCovers(S.recs);
  const f = S.filters;
  const allTags = [...new Set(S.recs.flatMap((r) => r.tags || []))];
  const types = [...new Set([...TYPES.filter((t) => allTags.includes(t)), ...allTags])];
  const usedMaqam = [...new Set([...MAQAMAT, ...S.recs.flatMap((r) => r.maqamat || [])])];
  const usedSurahs = [...new Set(S.recs.flatMap((r) => (r.ranges || []).map((x) => x.s)))].sort((a, b) => a - b);
  view.innerHTML = `
  <div class="page-head fade-in">
    <div><div class="eyebrow">${icon('book', 15)} مرتبة حسب ترتيب المصحف الشريف</div><h1>أرشيف التلاوات</h1>
    <p>${arNum(S.recs.length)} تلاوة لـ ${arNum(S.reciters.length)} قارئ · ${fmtTime(S.recs.reduce((a, r) => a + (r.duration || 0), 0))} من الاستماع</p></div>
    <div class="spacer"></div>
    <a class="btn primary" href="#/upload">${icon('upload', 18)} رفع تلاوة</a>
  </div>
  ${S.recs.length ? `
  <div class="toolbar">
    <label class="searchbox">${icon('search', 19)}<input class="input" id="q" placeholder="ابحث باسم القارئ أو السورة أو اللقب أو المقام…" value="${esc(f.q)}"></label>
    <select class="input" id="fReciter"><option value="">كل القرّاء</option>${S.reciters.map((r) => `<option value="${r.id}" ${f.reciter === r.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>
    <select class="input" id="fSurah"><option value="">كل السور</option>${usedSurahs.map((s) => `<option value="${s}" ${+f.surah === s ? 'selected' : ''}>${arNum(s)}. ${SURAH_NAMES[s]}</option>`).join('')}</select>
    <select class="input" id="fSort">
      <option value="mushaf" ${f.sort === 'mushaf' ? 'selected' : ''}>ترتيب المصحف</option>
      <option value="new" ${f.sort === 'new' ? 'selected' : ''}>الأحدث</option>
      <option value="long" ${f.sort === 'long' ? 'selected' : ''}>الأطول</option>
    </select>
  </div>
  <div class="chips scroll" id="fChips">
    <span class="chip-label">المقام</span>
    ${usedMaqam.map((m) => `<button class="chip ${f.maqam.has(m) ? 'on' : ''}" data-maqam="${esc(m)}">${esc(m)}</button>`).join('')}
    ${types.length ? `<span class="chip-label" style="margin-inline-start:10px">النوع</span>` + types.map((t) => `<button class="chip ${f.type.has(t) ? 'on' : ''}" data-type="${esc(t)}">${esc(t)}</button>`).join('') : ''}
  </div>
  <div id="results"></div>` : `
  <div class="empty fade-in">${emptyArt()}<h3>ابدأ أرشيفك الأول</h3>
    <p>ارفع تسجيل صلاة أو جلسة تلاوة، وسيتعرّف محراب على السورة والآيات، ويقص التكبيرات والأخطاء، ويحفظها مرتّبة حسب المصحف تحت اسم القارئ.</p>
    <a class="btn primary" href="#/upload">${icon('upload', 18)} رفع أول تلاوة</a></div>`}`;
  if (!S.recs.length) return;
  const renderResults = () => {
    const list = filtered();
    const box = $('#results');
    if (!list.length) { box.innerHTML = `<div class="empty"><h3>لا نتائج مطابقة</h3><p>جرّب كلمات أخرى أو أزل بعض عوامل التصفية.</p></div>`; return; }
    if (f.sort === 'mushaf') {
      const groups = new Map();
      list.forEach((r) => { const k = r.primarySurah || 0; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
      box.innerHTML = [...groups].map(([s, rs]) => `
        <div class="section-title"><h2>${s ? `${arNum(s)}. سورة ${SURAH_NAMES[s]}` : 'غير مصنّفة'}</h2><small>${arNum(rs.length)} تلاوة</small></div>
        <div class="grid">${rs.map(cardHTML).join('')}</div>`).join('');
    } else box.innerHTML = `<div class="grid" style="margin-top:8px">${list.map(cardHTML).join('')}</div>`;
  };
  renderResults();
  bindCards($('#results'), filtered);
  let tmr;
  $('#q').addEventListener('input', (e) => { f.q = e.target.value; clearTimeout(tmr); tmr = setTimeout(renderResults, 120); });
  $('#fReciter').addEventListener('change', (e) => { f.reciter = e.target.value; renderResults(); });
  $('#fSurah').addEventListener('change', (e) => { f.surah = e.target.value; renderResults(); });
  $('#fSort').addEventListener('change', (e) => { f.sort = e.target.value; renderResults(); });
  $('#fChips').addEventListener('click', (e) => {
    const c = e.target.closest('.chip'); if (!c) return;
    const set = c.dataset.maqam ? f.maqam : f.type, v = c.dataset.maqam || c.dataset.type;
    set.has(v) ? set.delete(v) : set.add(v);
    c.classList.toggle('on');
    renderResults();
  });
}

// ——— القرّاء ———
async function viewReciters() {
  await Promise.all(S.reciters.map(ensureReciterPhoto));
  const stats = (id) => { const l = S.recs.filter((r) => r.reciterId === id); return [l.length, l.reduce((a, r) => a + r.duration, 0)]; };
  view.innerHTML = `
  <div class="page-head fade-in"><div><div class="eyebrow">${icon('users', 15)} صفحة وقائمة تشغيل لكل قارئ</div><h1>القرّاء</h1></div>
  <div class="spacer"></div><button class="btn" id="addR">${icon('plus', 18)} إضافة قارئ</button></div>
  ${S.reciters.length ? `<div class="reciter-grid fade-in">${S.reciters.map((r) => { const [n, d] = stats(r.id); return `
    <a class="reciter-card" href="#/reciter/${r.id}"><div class="avatar">${avatarHTML(r)}</div>
    <h3>${esc(r.name)}</h3><p>${arNum(n)} تلاوة · ${fmtTime(d)}</p></a>`; }).join('')}</div>`
    : `<div class="empty"><h3>لا يوجد قرّاء بعد</h3><p>يُضاف القارئ تلقائياً عند رفع أول تلاوة له، أو أضفه الآن.</p></div>`}`;
  $('#addR').onclick = async () => {
    const name = prompt('اسم القارئ');
    if (name?.trim()) { await ensureReciter(name); viewReciters(); toast('أُضيف القارئ'); }
  };
}

async function viewReciter(id) {
  const r = S.reciters.find((x) => x.id === id);
  if (!r) { location.hash = '#/reciters'; return; }
  const list = S.recs.filter((x) => x.reciterId === id).sort(mushafSort);
  await preloadCovers(list);
  const total = list.reduce((a, x) => a + x.duration, 0);
  const surahs = new Set(list.flatMap((x) => (x.ranges || []).filter((y) => y.s !== 1).map((y) => y.s)));
  view.innerHTML = `
  <div class="reciter-hero fade-in">
    <button class="avatar avatar-edit" id="rPhoto" title="تغيير صورة القارئ">${avatarHTML(r)}<span>${icon('image', 20)}</span></button>
    <div><div class="eyebrow">القارئ</div><h1>${esc(r.name)}</h1>
      <div class="stats"><span>${arNum(list.length)} تلاوة</span><span>${arNum(surahs.size)} سورة</span><span>${fmtTime(total)}</span></div></div>
    <div class="actions">
      <button class="btn primary" id="playAll" ${list.length ? '' : 'disabled'}>${icon('play', 18)} تشغيل الكل</button>
      <button class="btn" id="exportR" ${list.length ? '' : 'disabled'}>${icon('download', 18)} تصدير المصحف</button>
      <button class="btn" id="renameR">${icon('edit', 18)} تعديل الاسم</button>
      <button class="btn danger" id="delR" title="حذف القارئ وكل تلاواته">${icon('trash', 18)} حذف القارئ</button>
    </div>
  </div>
  <div class="section-title"><h2>قائمة التشغيل</h2><small>بترتيب المصحف — اضغط اسم السورة لعرض تسجيلاتها ودمجها</small></div>
  ${list.length ? `<div class="playlist" id="pl">${list.map((x, i) => `
    ${x.primarySurah && x.primarySurah !== list[i - 1]?.primarySurah ? `<a class="pl-group" href="#/surah/${r.id}/${x.primarySurah}">${icon('book', 16)}<b>${arNum(x.primarySurah)}. سورة ${SURAH_NAMES[x.primarySurah]}</b><span>${arNum(list.filter((y) => y.primarySurah === x.primarySurah).length)} تسجيل</span>${icon('chevron', 16)}</a>` : ''}
    <div class="pl-row ${player.isCurrent(x.id) ? 'playing' : ''}" data-id="${x.id}">
      <div class="pl-num">${arNum(i + 1)}</div>
      <button class="pl-cover" data-act="open" aria-label="فتح">${coverHTML(x)}</button>
      <div style="min-width:0"><div class="pl-title">${esc(x.title)}${effRange(x) ? ` <span class="range-badge">${rangeText(effRange(x))}</span>` : ''}</div>
        <div class="pl-sub">${x.nickname ? `<span style="color:var(--gold2);font-family:var(--display);font-size:14px">${esc(x.nickname)}</span>` : ''}${(x.maqamat || []).map((m) => `<span class="tag maqam">${esc(m)}</span>`).join('')}</div></div>
      <div class="pl-dur">${fmtTime(x.duration)}</div>
      <div class="row" style="gap:6px;flex-wrap:nowrap"><button class="icon-btn row-del" data-act="del" title="حذف التسجيل">${icon('trash', 17)}</button>
      <button class="round-btn ${player.isCurrent(x.id) && player.playing ? 'on' : ''}" data-act="play" aria-label="تشغيل">${icon(player.isCurrent(x.id) && player.playing ? 'pause' : 'play', 18)}</button></div>
    </div>`).join('')}</div>` : `<div class="empty"><h3>لا توجد تلاوات لهذا القارئ</h3><p><a class="btn primary" href="#/upload">${icon('upload', 18)} رفع تلاوة</a></p></div>`}`;
  $('#playAll').onclick = () => playFrom(list, list[0].id);
  $('#exportR').onclick = () => openExport(r, list);
  $('#rPhoto').onclick = () => {
    const inp = $('#coverInput'); inp.value = '';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      toast('جارٍ رفع صورة القارئ…');
      try {
        const blob = await shrinkImage(f, 900);
        r.photo = await cloud.saveReciterPhoto(r, blob);
        await ensureReciterPhoto(r);
        toast('حُدّثت صورة القارئ — تظهر الآن في أغلفة تلاواته');
        viewReciter(id);
      } catch (err) { toast('لم تُرفع الصورة: ' + cloud.errText(err), true); }
    };
    inp.click();
  };
  $('#renameR').onclick = async () => {
    const n = prompt('الاسم الجديد', r.name);
    if (!n?.trim()) return;
    try { await cloud.upsertReciter({ ...r, name: n.trim() }); r.name = n.trim(); sortReciters(); viewReciter(id); toast('حُدّث الاسم'); }
    catch (err) { toast('تعذّر حفظ الاسم: ' + cloud.errText(err), true); }
  };
  $('#delR').onclick = async () => {
    if (!confirm(list.length ? `حذف القارئ «${r.name}» مع ${list.length} تلاوة؟ لا يمكن التراجع.` : `حذف القارئ «${r.name}»؟`)) return;
    try {
      for (const x of list) { player.stopIf(x.id); await cloud.deleteRecitationCloud(x); S.recs = S.recs.filter((y) => y.id !== x.id); }
      await cloud.deleteReciter(id);
      S.reciters = S.reciters.filter((y) => y.id !== id);
      toast('حُذف القارئ'); location.hash = '#/reciters';
    } catch (err) { toast('تعذّر الحذف: ' + cloud.errText(err), true); refreshFromCloud(); }
  };
  $('#pl')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]'), row = e.target.closest('.pl-row');
    if (!row) return;
    if (b?.dataset.act === 'open') return openModal(row.dataset.id);
    if (b?.dataset.act === 'del') { const x = S.recs.find((y) => y.id === row.dataset.id); if (x) confirmDelete(x); return; }
    playFrom(list, row.dataset.id);
  });
}

// ——— خيارات المعالجة ———
const OPT_DEFS = [
  ['removeTakbeer', 'sparkle', 'إزالة التكبيرات', 'تكبيرة الإحرام وتكبيرات الانتقال'],
  ['removeAdhkar', 'list', 'إزالة أذكار الانتقال', 'آمين، سمع الله لمن حمده، ربنا ولك الحمد، التسليم'],
  ['removeFatiha', 'book', 'إزالة سورة الفاتحة', 'حذف الفاتحة وبسملتها من بداية كل ركعة'],
  ['removeSilence', 'clock', 'إزالة السكتات الطويلة', 'تقصير فترات الصمت (الركوع والسجود والوقفات)'],
  ['reduceNoise', 'wave', 'تخفيف الضوضاء والتشويش', 'تنقية الطنين والأصوات المنخفضة وحذف المقاطع غير الكلامية'],
  ['fixMistakes', 'scissors', 'تصحيح الأخطاء التلقائي', 'إذا أخطأ القارئ ثم أعاد الآية، يُقص الخطأ وتُدمج القراءة الصحيحة بسلاسة'],
];
function optsHTML(opts) {
  return `<div class="toggle-list">${OPT_DEFS.map(([k, ic, t, d]) => `
    <label class="toggle"><span class="tic">${icon(ic, 19)}</span><span class="tx"><b>${t}</b><small>${d}</small></span>
      <span class="switch"><input type="checkbox" data-opt="${k}" ${opts[k] ? 'checked' : ''}><i></i></span></label>
    ${k === 'removeSilence' ? `<div class="slider-row ${opts.removeSilence ? '' : 'hidden'}" id="gapRow"><span>أقصى سكتة</span><input type="range" min="0.3" max="2" step="0.1" value="${opts.maxGap}" data-opt="maxGap"><span class="mono" id="gapVal">${opts.maxGap.toFixed(1)} ث</span></div>` : ''}`).join('')}</div>`;
}
function bindOpts(root, opts, onChange) {
  root.addEventListener('input', (e) => {
    const k = e.target.dataset.opt; if (!k) return;
    if (k === 'maxGap') { opts.maxGap = +e.target.value; $('#gapVal', root).textContent = opts.maxGap.toFixed(1) + ' ث'; }
    else opts[k] = e.target.checked;
    if (k === 'removeSilence') $('#gapRow', root)?.classList.toggle('hidden', !opts.removeSilence);
    onChange?.(k);
  });
}

// ——— محرر المقاطع (بعد المعالجة) ———
function segColor(s) { return s.mistake || s.mistakeGap ? KIND_COLORS.mistake : KIND_COLORS[s.kind] || '#888'; }
function segLabel(s) {
  if (s.mistakeGap) return 'تردد قبل التصحيح';
  if (s.mistake === 'full') return 'خطأ مُعاد';
  if (s.mistake === 'partial') return 'خطأ (قص جزئي)';
  return KIND_LABELS[s.kind] || s.kind;
}
function segRef(s) {
  if (!s.s || s.a1 < 1) return '';
  const a = s.s2 && s.s2 !== s.s ? `${SURAH_NAMES[s.s]} ${arNum(s.a1)} ← ${SURAH_NAMES[s.s2]} ${arNum(s.a2)}` : `${SURAH_NAMES[s.s]} ${arNum(s.a1)}${s.a2 !== s.a1 ? '–' + arNum(s.a2) : ''}`;
  return a;
}
function timelineHTML(segs, opts, duration) {
  const k = keepFn(opts);
  return `<div class="timeline">${segs.map((s) => `<i style="left:${(s.t0 / duration) * 100}%;width:${Math.max(0.15, ((s.t1 - s.t0) / duration) * 100)}%;background:${segColor(s)};opacity:${k(s) ? 1 : 0.22}"></i>`).join('')}</div>
  <div class="legend">${[['quran', 'تلاوة'], ['fatiha', 'الفاتحة'], ['takbeer', 'تكبير'], ['tasmee', 'أذكار'], ['mistake', 'خطأ مصحَّح'], ['unknown', 'غير محدد'], ['noise', 'ضجيج']].map(([c, t]) => `<span style="--c:${KIND_COLORS[c]}">${t}</span>`).join('')}</div>`;
}
function segListHTML(segs, opts) {
  const k = keepFn(opts);
  return segs.map((s, i) => `
    <div class="seg ${k(s) ? '' : 'off'}" data-i="${i}">
      <input type="checkbox" ${k(s) ? 'checked' : ''} data-seg="${i}" aria-label="إبقاء المقطع">
      <button class="seg-play" data-prev="${i}" aria-label="استماع">${icon('play', 14)}</button>
      <div style="min-width:0">
        <div class="seg-info"><span class="kind" style="--c:${segColor(s)}">${segLabel(s)}</span>${segRef(s) ? `<span>${segRef(s)}</span>` : ''}</div>
        <div class="seg-text">${esc(s.text || '—')}</div>
      </div>
      <div class="seg-time">${fmtTime(s.t0)}</div>
    </div>`).join('');
}
// معاينة مقطع من الصوت الأصلي
let previewCtx = null, previewSrc = null;
function previewSegment(src, s) {
  previewCtx ||= new AudioContext();
  previewSrc?.stop();
  const a = Math.floor(Math.max(0, s.t0 - 0.1) * WORK_RATE), b = Math.floor(Math.min(src.length / WORK_RATE, s.t1 + 0.2) * WORK_RATE);
  const buf = previewCtx.createBuffer(1, b - a, WORK_RATE);
  buf.copyToChannel(src.subarray(a, b), 0);
  const n = previewCtx.createBufferSource(); n.buffer = buf; n.connect(previewCtx.destination); n.start();
  previewSrc = n;
  player.pause();
}
function bindSegEditor(root, segs, opts, getSrc, onChange) {
  root.addEventListener('change', (e) => {
    const i = e.target.dataset.seg; if (i === undefined) return;
    const s = segs[+i];
    const auto = keepFn({ ...opts })({ ...s, keep: null });
    s.keep = e.target.checked === auto ? null : e.target.checked;
    e.target.closest('.seg').classList.toggle('off', !e.target.checked);
    onChange?.();
  });
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-prev]'); if (!b) return;
    try { const src = await getSrc(); previewSegment(src, segs[+b.dataset.prev]); } catch (err) { toast(err.message, true); }
  });
}

// ——— الرفع والمعالجة ———
let job = null;
function newJob() {
  job = { status: 'idle', file: null, reciter: '', opts: { ...S.settings.defaultOpts }, stage: null, p: 0, feed: [], result: null, maqamat: new Set(), tags: new Set(), title: '', nickname: '' };
}
const STAGES = [['decode', 'فك ترميز الملف الصوتي'], ['prepare', 'كشف مقاطع الكلام والوقفات'], ['model', 'تجهيز نموذج الذكاء الاصطناعي'], ['asr', 'التفريغ والتعرّف على الآيات'], ['match', 'التصنيف وكشف الأخطاء']];

function viewUpload() {
  if (!job) newJob();
  if (job.status === 'running') return renderProgress();
  if (job.status === 'review' || job.status === 'saving') return renderReview();
  const eng = ENGINES[S.settings.engine];
  view.innerHTML = `
  <div class="page-head fade-in"><div><div class="eyebrow">${icon('sparkle', 15)} معالجة ذكية داخل متصفحك</div><h1>رفع تلاوة جديدة</h1>
    <p>تسجيل صلاة كاملة أو جلسة قراءة — يتعرّف محراب على السور والآيات ويقص ما تختاره.</p></div></div>
  <div class="cols fade-in">
    <div class="stack">
      <div class="panel">
        <h3>${icon('file', 18)} الملف الصوتي</h3><p class="hint">MP3، M4A، WAV، OGG، أو مقطع فيديو — يُفضّل ألا يتجاوز ٤٠ دقيقة على الجوال.</p>
        <div id="fileBox"></div>
      </div>
      <div class="panel">
        <h3>${icon('user', 18)} القارئ</h3><p class="hint">اختر قارئاً موجوداً أو اكتب اسماً جديداً.</p>
        <input class="input" id="reciterIn" list="reciterList" placeholder="مثال: الشيخ ناصر القطامي" value="${esc(job.reciter)}">
        <datalist id="reciterList">${S.reciters.map((r) => `<option value="${esc(r.name)}">`).join('')}</datalist>
        ${S.reciters.length ? `<div class="chips" id="rChips" style="margin-top:10px">${S.reciters.slice(0, 8).map((r) => `<button class="chip ${job.reciter === r.name ? 'on' : ''}" data-rname="${esc(r.name)}">${esc(r.name)}</button>`).join('')}</div>` : ''}
      </div>
      <div class="note">${icon(S.settings.engine === 'openai' ? 'cloud' : 'cpu', 18)}<div><b>محرك التفريغ: ${eng.label}</b><br><span class="muted">${eng.note}. يمكنك تغييره من <a href="#/settings" style="color:var(--gold2)">الإعدادات</a>.</span></div></div>
    </div>
    <div class="panel">
      <h3>${icon('scissors', 18)} خيارات القص والمعالجة</h3><p class="hint">يمكنك تعديلها بعد المعالجة أيضاً دون إعادة التحليل.</p>
      <div id="optsBox">${optsHTML(job.opts)}</div>
      <button class="btn primary" id="startBtn" style="width:100%;margin-top:16px;height:50px" disabled>${icon('sparkle', 19)} ابدأ المعالجة الذكية</button>
    </div>
  </div>`;
  const fileBox = $('#fileBox');
  const renderFile = () => {
    fileBox.innerHTML = job.file ? `<div class="file-pill"><span class="tic" style="color:var(--gold)">${icon('wave', 24)}</span><div class="meta"><div class="name">${esc(job.file.name)}</div><small>${fmtBytes(job.file.size)}</small></div><button class="icon-btn" id="rmFile" aria-label="إزالة">${icon('close', 18)}</button></div>`
      : `<label class="dropzone" id="drop"><div class="big">${icon('upload', 30)}</div><b>اسحب الملف هنا أو اضغط للاختيار</b><small>يبقى الملف على جهازك ولا يُرفع لأي خادم</small><input type="file" accept="audio/*,video/*" hidden id="fileIn"></label>`;
    $('#startBtn').disabled = !job.file || !job.reciter.trim();
    $('#rmFile')?.addEventListener('click', () => { job.file = null; renderFile(); });
    const drop = $('#drop');
    if (drop) {
      $('#fileIn').addEventListener('change', (e) => { job.file = e.target.files[0] || null; renderFile(); });
      drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
      drop.addEventListener('dragleave', () => drop.classList.remove('over'));
      drop.addEventListener('drop', (e) => { e.preventDefault(); job.file = e.dataTransfer.files[0] || null; renderFile(); });
    }
  };
  renderFile();
  $('#reciterIn').addEventListener('input', (e) => { job.reciter = e.target.value; $('#startBtn').disabled = !job.file || !job.reciter.trim(); });
  $('#rChips')?.addEventListener('click', (e) => {
    const c = e.target.closest('[data-rname]'); if (!c) return;
    job.reciter = c.dataset.rname; $('#reciterIn').value = job.reciter;
    $$('[data-rname]').forEach((x) => x.classList.toggle('on', x === c));
    $('#startBtn').disabled = !job.file || !job.reciter.trim();
  });
  bindOpts($('#optsBox'), job.opts);
  $('#startBtn').onclick = startJob;
}

async function startJob() {
  job.status = 'running'; job.stage = 'decode'; job.p = 0; job.feed = []; job.error = null;
  job.abort = new AbortController();
  renderProgress();
  requestPersist();
  try {
    const res = await analyze(job.file, S.settings, (u) => {
      if (u.stage !== job.stage) { job.stage = u.stage; }
      job.p = u.p || 0; job.eta = u.eta; job.device = u.device || job.device; job.total = u.total;
      if (u.trying) job.trying = u.trying;
      if (u.last !== undefined && u.last) job.feed.push(u.last);
      if (u.count) job.count = u.count;
      if (location.hash.startsWith('#/upload')) updateProgress();
    }, job.abort.signal);
    job.result = res;
    const sum = summarize(res.segments, job.opts);
    job.title = autoTitle(sum.ranges);
    job.status = 'review';
    if (location.hash.startsWith('#/upload')) renderReview(); else toast('اكتمل تحليل التلاوة — راجعها واحفظها');
  } catch (err) {
    console.error(err);
    job.status = 'idle';
    if (err.name === 'AbortError') { toast('أُلغيت المعالجة'); }
    else toast('تعذّرت المعالجة: ' + (err.message || err), true);
    if (location.hash.startsWith('#/upload')) viewUpload();
  }
}

function renderProgress() {
  view.innerHTML = `
  <div class="page-head fade-in"><div><div class="eyebrow">${icon('sparkle', 15)} جارٍ العمل — يمكنك التنقل في الموقع وستستمر المعالجة</div><h1>معالجة التلاوة</h1><p>${esc(job.file?.name || '')} · ${esc(job.reciter)}</p></div>
  <div class="spacer"></div><button class="btn danger" id="cancelBtn">${icon('close', 18)} إلغاء</button></div>
  <div class="cols">
    <div class="panel"><div class="stages" id="stages"></div><div class="bar" style="margin-top:14px"><i id="pbar"></i></div><div class="row" style="justify-content:space-between;margin-top:8px"><small class="muted" id="pinfo"></small><small class="muted mono" id="peta"></small></div></div>
    <div class="panel"><h3>${icon('mic', 18)} ما يسمعه الذكاء الاصطناعي</h3><p class="hint">نص كل مقطع فور التعرّف عليه.</p><div class="feed" id="feed"></div></div>
  </div>`;
  $('#cancelBtn').onclick = () => job.abort?.abort();
  updateProgress();
}
function updateProgress() {
  const st = $('#stages'); if (!st) return;
  const idx = STAGES.findIndex(([k]) => k === job.stage);
  st.innerHTML = STAGES.map(([k, t], i) => `<div class="stage ${i < idx ? 'done' : i === idx ? 'active' : ''}"><span class="dot">${i < idx ? icon('check', 16) : ''}</span><span>${t}</span>${i === idx && (k === 'asr' || k === 'model') ? `<span class="pct">${Math.round(job.p * 100)}٪</span>` : ''}</div>`).join('');
  const overall = (idx + (job.stage === 'asr' || job.stage === 'model' ? job.p : 0)) / STAGES.length;
  $('#pbar').style.width = overall * 100 + '%';
  const tryLabel = job.trying ? ` · ${job.trying.model.split('/')[1]} (${job.trying.device === 'webgpu' ? 'GPU' : 'CPU'} ${job.trying.dtype})` : '';
  $('#pinfo').textContent = job.stage === 'model' ? (job.total ? `تحميل النموذج (${fmtBytes(job.total)}) — يُحفظ لاحقاً على جهازك${tryLabel}` : 'تجهيز النموذج…' + tryLabel)
    : job.stage === 'asr' ? `المقطع ${arNum(job.feed.length)} من ${arNum(job.count || 0)}${job.device ? ' · ' + ({ webgpu: 'معالج الرسوميات', wasm: 'المعالج المركزي', cloud: 'سحابي' }[job.device] || job.device) : ''}` : '';
  $('#peta').textContent = job.stage === 'asr' && job.eta > 0 ? `متبقٍّ تقريباً ${fmtTime(job.eta)}` : '';
  const feed = $('#feed');
  if (feed && feed.childElementCount !== job.feed.length) {
    feed.innerHTML = job.feed.slice(-40).reverse().map((t) => `<div class="feed-item"><span class="q">${esc(t)}</span></div>`).join('');
  }
}

function reviewStats(segs, opts) {
  const k = keepFn(opts);
  const removed = (f) => segs.filter((s) => f(s) && !k(s)).length;
  return [
    [segs.filter((s) => s.kind === 'quran' || s.kind === 'fatiha').length, 'مقطع قرآني'],
    [removed((s) => s.kind === 'takbeer'), 'تكبيرة محذوفة'],
    [removed((s) => ['tasmee', 'ameen', 'tasleem'].includes(s.kind)), 'ذكر انتقال محذوف'],
    [segs.filter((s) => s.mistake).length, 'خطأ مكتشف'],
    [removed((s) => s.kind === 'noise'), 'مقطع ضجيج'],
  ];
}

function renderReview() {
  const { segments, duration } = job.result;
  const sum = summarize(segments, job.opts);
  view.innerHTML = `
  <div class="page-head fade-in"><div><div class="eyebrow">${icon('check', 15)} اكتمل التحليل</div><h1>مراجعة قبل الحفظ</h1><p>راجع ما تعرّف عليه الذكاء الاصطناعي، وعدّل الخيارات أو المقاطع يدوياً، ثم احفظ.</p></div>
  <div class="spacer"></div><button class="btn ghost" id="discard">${icon('trash', 18)} تجاهل</button></div>
  <div class="cols fade-in">
    <div class="stack">
      <div class="panel"><h3>${icon('book', 18)} السور والآيات المكتشفة</h3><p class="hint">يُرتَّب الحفظ في الأرشيف حسب ترتيب المصحف.</p>
        <div class="summary-ranges" id="ranges">${rangesHTML(sum.ranges)}</div>
        <div class="stat-row" id="stats" style="margin-top:14px">${statsHTML(segments)}</div></div>
      <div class="panel"><h3>${icon('list', 18)} المقاطع</h3><p class="hint">ألغِ تحديد أي مقطع لحذفه، أو حدّده لإبقائه. اضغط زر التشغيل للاستماع للأصل.</p>
        <div id="tl">${timelineHTML(segments, job.opts, duration)}</div>
        <div class="seg-list" id="segs">${segListHTML(segments, job.opts)}</div></div>
    </div>
    <div class="stack">
      <div class="panel"><h3>${icon('tag', 18)} التسمية والتصنيف</h3>
        <div class="stack" style="margin-top:12px">
          <label class="field"><span>العنوان</span><input class="input" id="tTitle" value="${esc(job.title)}"></label>
          <label class="field"><span>لقب خاص (اختياري)</span><input class="input" id="tNick" placeholder="مثال: تلاوة خاشعة، مقطع نادر" value="${esc(job.nickname)}"></label>
          <div class="field"><span>المقام</span><div class="chips" id="mChips">${MAQAMAT.map((m) => `<button class="chip ${job.maqamat.has(m) ? 'on' : ''}" data-m="${m}">${m}</button>`).join('')}</div></div>
          <div class="field"><span>النوع</span><div class="chips" id="tChips">${TYPES.map((m) => `<button class="chip ${job.tags.has(m) ? 'on' : ''}" data-t="${m}">${m}</button>`).join('')}</div></div>
        </div></div>
      <div class="panel"><h3>${icon('scissors', 18)} خيارات القص</h3><div id="optsBox">${optsHTML(job.opts)}</div>
        <button class="btn primary" id="saveBtn" style="width:100%;margin-top:16px;height:50px">${icon('archive', 19)} حفظ في الأرشيف</button>
        <div class="bar hidden" id="saveBar" style="margin-top:10px"><i></i></div></div>
    </div>
  </div>`;
  const refresh = () => {
    const s2 = summarize(segments, job.opts);
    $('#ranges').innerHTML = rangesHTML(s2.ranges);
    $('#stats').innerHTML = statsHTML(segments);
    $('#tl').innerHTML = timelineHTML(segments, job.opts, duration);
    if (job.autoTitle !== false) { job.title = autoTitle(s2.ranges); $('#tTitle').value = job.title; }
  };
  function statsHTML(segs) { return reviewStats(segs, job.opts).map(([n, t]) => `<div class="stat"><b>${arNum(n)}</b><span>${t}</span></div>`).join(''); }
  bindOpts($('#optsBox'), job.opts, () => { $('#segs').innerHTML = segListHTML(segments, job.opts); refresh(); });
  bindSegEditor($('#segs'), segments, job.opts, async () => job.result.src, refresh);
  $('#tTitle').addEventListener('input', (e) => { job.title = e.target.value; job.autoTitle = false; });
  $('#tNick').addEventListener('input', (e) => (job.nickname = e.target.value));
  chipToggle($('#mChips'), 'm', job.maqamat);
  chipToggle($('#tChips'), 't', job.tags);
  $('#discard').onclick = () => { if (confirm('تجاهل نتيجة المعالجة؟')) { newJob(); viewUpload(); } };
  $('#saveBtn').onclick = saveJob;
}
function rangesHTML(ranges) {
  if (!ranges.length) return '<span class="muted">لم يُتعرّف على آيات — ستُحفظ كتلاوة غير مصنّفة.</span>';
  return ranges.map((r) => `<span class="range-chip" style="${r.kept ? '' : 'opacity:.45'}">${SURAH_NAMES[r.s]}<small>${r.a1 === 1 && r.a2 === ayahCount(r.s) ? 'كاملة' : `${arNum(r.a1)}–${arNum(r.a2)}`}</small></span>`).join('');
}
function chipToggle(root, key, set) {
  root.addEventListener('click', (e) => {
    const c = e.target.closest('.chip'); if (!c) return;
    const v = c.dataset[key];
    set.has(v) ? set.delete(v) : set.add(v);
    c.classList.toggle('on');
  });
}

async function saveJob() {
  const btn = $('#saveBtn'), bar = $('#saveBar');
  let status = $('#saveStatus');
  if (!status) { btn.insertAdjacentHTML('afterend', '<div class="upload-status" id="saveStatus"></div>'); status = $('#saveStatus'); }
  status.className = 'upload-status'; status.textContent = '';
  btn.disabled = true; bar.classList.remove('hidden');
  job.status = 'saving';
  const setP = (p, label) => { bar.firstElementChild.style.width = Math.round(p * 100) + '%'; btn.innerHTML = `${icon('cloud', 19)} ${label}`; };
  try {
    const { src, duration, segments } = job.result;
    // لا نعيد القص إذا فشل الرفع فقط ولم تتغير الخيارات
    const sig = JSON.stringify([job.opts, segments.map((x) => x.keep)]);
    if (!job.rendered || job.rendered.sig !== sig) {
      const out = await renderRecitation(src, duration, segments, job.opts, (u) => setP(u.stage === 'render' ? 0.05 : 0.05 + u.p * 0.25, u.stage === 'render' ? 'جارٍ القص والدمج…' : 'جارٍ ضغط الصوت…'));
      job.rendered = { sig, out };
    }
    const out = job.rendered.out;
    setP(0.3, 'جارٍ حفظ القارئ…');
    const reciter = await ensureReciter(job.reciter);
    const sum = summarize(segments, job.opts);
    const rec = {
      id: uid(), reciterId: reciter.id, title: job.title.trim() || autoTitle(sum.ranges), autoTitle: job.autoTitle !== false,
      nickname: job.nickname.trim(), maqamat: [...job.maqamat], tags: [...job.tags],
      ranges: sum.ranges.filter((r) => r.kept), sortKey: sum.sortKey, primarySurah: sum.primarySurah,
      segments: stripSegs(segments), opts: { ...job.opts }, duration: out.duration, origDuration: duration, peaks: out.peaks,
      fileName: job.file.name, fileSize: job.file.size, createdAt: Date.now(), engine: S.settings.engine,
    };
    if (job.recId) rec.id = job.recId; else job.recId = rec.id; // نفس المعرّف عند إعادة المحاولة
    // نسخة مضغوطة من التسجيل الأصلي (MP3 أحادي 48kbps) — تكفي لإعادة المعالجة وتوفّر المساحة كثيراً
    let orig = null;
    if (S.settings.keepOriginal !== false) {
      if (!job.origCompressed) {
        const b = await encodeMp3(src, WORK_RATE, (p) => setP(0.3 + p * 0.1, `جارٍ ضغط الملف الأصلي ${Math.round(p * 100)}٪`), 48);
        job.origCompressed = new File([b], job.file.name.replace(/\.[^.]+$/, '') + '.mp3', { type: 'audio/mpeg' });
      }
      orig = job.origCompressed;
      rec.origCompressed = true;
    }
    await cloud.saveRecitationCloud(rec, { orig, out: out.blob }, (p, kind) =>
      setP(0.4 + p * 0.58, `جارٍ الرفع إلى السحابة ${Math.round(p * 100)}٪ (${kind === 'orig' ? 'الملف الأصلي' : 'التلاوة المعالجة'})`));
    S.recs = S.recs.filter((r) => r.id !== rec.id);
    S.recs.push(normRec(rec));
    newJob();
    toast('حُفظت التلاوة في الأرشيف');
    location.hash = '#/';
    setTimeout(() => openModal(rec.id), 250);
  } catch (err) {
    console.error(err);
    job.status = 'review';
    btn.disabled = false; btn.innerHTML = `${icon('restore', 19)} إعادة محاولة الحفظ`;
    bar.classList.add('hidden');
    status.className = 'upload-status err';
    status.innerHTML = `<b>لم تُحفظ التلاوة.</b> ${esc(cloud.errText(err))}<br>نتيجة التحليل ما زالت هنا — اضغط «إعادة محاولة الحفظ».`;
    toast('فشل الحفظ في السحابة', true);
  }
}
const stripSegs = (segs) => segs.map(({ i, t0, t1, text, kind, s, a1, s2, a2, start, end, q, mistake, mistakeGap, cutAt, keep, basmala, energy }) =>
  ({ i, t0, t1, text, kind, s, a1, s2, a2, start, end, q, mistake, mistakeGap, cutAt, keep: keep ?? null, basmala, energy }));

// ——— النافذة المنبثقة ———
let modalState = null;
async function openModal(id) {
  const rec = S.recs.find((r) => r.id === id);
  if (!rec) return;
  await ensureCoverUrl(rec);
  closeModal();
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal" role="dialog" aria-modal="true">
    <div class="modal-head">
      <div class="modal-cover" id="mCover">${coverHTML(rec)}<div class="ovl"><div>${icon('image', 26)}<span>تغيير الصورة</span></div></div></div>
      <div class="modal-info">
        <input class="modal-title-input" id="mTitle" value="${esc(rec.title)}" aria-label="العنوان">
        <input class="modal-nick-input" id="mNick" value="${esc(rec.nickname || '')}" placeholder="أضف لقباً خاصاً… (تلاوة خاشعة، مقطع نادر)" aria-label="اللقب">
        <div class="modal-sub">${icon('user', 15)}<select id="mReciter">${S.reciters.map((r) => `<option value="${r.id}" ${r.id === rec.reciterId ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}<option value="__new">+ قارئ جديد…</option></select>
          <span>·</span><span>${(rec.ranges || []).map((r) => `${SURAH_NAMES[r.s]} ${arNum(r.a1)}–${arNum(r.a2)}`).join('، ') || 'غير مصنّفة'}</span>
          <span class="save-state" id="mSaved"></span></div>
        <div class="big-player">
          <canvas class="wave" id="mWave"></canvas>
          <div class="times"><span id="mCur">0:00</span><span id="mDur">${fmtTime(rec.duration)}</span></div>
          <div class="controls">
            <button class="icon-btn" id="mBack" aria-label="رجوع ١٠ ثوانٍ">${icon('back10', 24)}</button>
            <button class="main" id="mPlay" aria-label="تشغيل">${icon('play', 24)}</button>
            <button class="icon-btn" id="mFwd" aria-label="تقديم ١٠ ثوانٍ">${icon('fwd10', 24)}</button>
            <div class="speed" id="mSpeed">${[0.75, 1, 1.25, 1.5, 2].map((r) => `<button data-r="${r}" class="${player.rate === r ? 'on' : ''}">${r}×</button>`).join('')}</div>
          </div>
        </div>
      </div>
      <div class="modal-actions"><button class="icon-btn" id="mDel" title="حذف التسجيل" aria-label="حذف التسجيل">${icon('trash', 20)}</button>
      <button class="icon-btn" id="mClose" aria-label="إغلاق">${icon('close', 22)}</button></div>
    </div>
    <div class="tabs" id="mTabs">
      <button data-tab="meta" class="on">${icon('tag', 17)} التصنيف</button>
      <button data-tab="manual">${icon('wave', 17)} قص يدوي</button>
      <button data-tab="trim">${icon('scissors', 17)} القص التلقائي</button>
      <button data-tab="info">${icon('info', 17)} الملف</button>
    </div>
    <div class="tab-body" id="mBody"></div>
  </div>`;
  document.body.appendChild(back);
  document.body.style.overflow = 'hidden';
  modalState = { rec, back, tab: 'meta', src: null };
  back.addEventListener('click', (e) => { if (e.target === back) closeModal(); });
  $('#mClose').onclick = closeModal;
  document.addEventListener('keydown', escClose);

  let saveT;
  const persist = () => {
    clearTimeout(saveT);
    const n = $('#mSaved');
    if (n) { n.className = 'save-state saving'; n.innerHTML = icon('cloud', 14) + ' جارٍ الحفظ…'; }
    saveT = setTimeout(async () => {
      try {
        await cloud.saveRecMeta(rec);
        if (n) { n.className = 'save-state ok'; n.innerHTML = icon('check', 14) + ' حُفظ في السحابة'; }
      } catch (err) {
        if (n) { n.className = 'save-state err'; n.innerHTML = icon('alert', 14) + ' لم يُحفظ: ' + esc(cloud.errText(err)); n.title = 'اضغط لإعادة المحاولة'; n.onclick = persist; }
        toast('لم تُحفظ التعديلات: ' + cloud.errText(err), true);
      }
    }, 600);
  };
  modalState.persist = persist;
  $('#mTitle').addEventListener('input', (e) => { rec.title = e.target.value; rec.autoTitle = false; persist(); });
  $('#mNick').addEventListener('input', (e) => { rec.nickname = e.target.value; persist(); });
  $('#mReciter').addEventListener('change', async (e) => {
    if (e.target.value === '__new') {
      const n = prompt('اسم القارئ');
      if (!n?.trim()) { e.target.value = rec.reciterId; return; }
      let r;
      try { r = await ensureReciter(n); } catch (err) { toast('تعذّر إضافة القارئ: ' + cloud.errText(err), true); e.target.value = rec.reciterId; return; }
      rec.reciterId = r.id;
      e.target.insertAdjacentHTML('afterbegin', `<option value="${r.id}">${esc(r.name)}</option>`);
      e.target.value = r.id;
    } else rec.reciterId = e.target.value;
    persist();
  });
  $('#mCover').onclick = () => pickCover(rec);

  // المشغّل
  const wave = $('#mWave');
  const sync = () => {
    const cur = player.isCurrent(rec.id);
    $('#mPlay').innerHTML = icon(cur && player.playing ? 'pause' : 'play', 24);
    const t = cur ? player.time : 0, d = cur ? player.duration : rec.duration;
    $('#mCur').textContent = fmtTime(t);
    $('#mDur').textContent = fmtTime(d);
    drawWave(wave, rec.peaks, d ? t / d : 0, waveColors());
    $$('#mSpeed button').forEach((b) => b.classList.toggle('on', +b.dataset.r === player.rate));
  };
  modalState.sync = sync;
  requestAnimationFrame(sync);
  bindSeek(wave, async (p) => {
    if (!player.isCurrent(rec.id)) { await player.playOne({ ...rec, reciterName: reciterName(rec.reciterId) }); await waitMeta(); }
    player.seek(p * player.duration);
  });
  $('#mPlay').onclick = () => modalPlay().catch((err) => toast(cloud.errText(err), true));
  const modalPlay = async () => {
    if (player.isCurrent(rec.id)) player.toggle();
    else {
      const sameList = player.queue.findIndex((r) => r.id === rec.id);
      if (sameList >= 0) { player.index = sameList; player.loadedId = rec.id; await player.load(player.queue[sameList]); }
      else await player.playOne({ ...rec, reciterName: reciterName(rec.reciterId) });
    }
  };
  $('#mBack').onclick = () => player.isCurrent(rec.id) && player.skip(-10);
  $('#mFwd').onclick = () => player.isCurrent(rec.id) && player.skip(10);
  $('#mSpeed').onclick = (e) => { const b = e.target.closest('[data-r]'); if (b) player.setRate(+b.dataset.r); };

  $('#mDel').onclick = () => confirmDelete(rec);
  $('#mTabs').onclick = (e) => {
    const b = e.target.closest('[data-tab]'); if (!b) return;
    modalState.editor?.destroy(); modalState.editor = null;
    modalState.tab = b.dataset.tab;
    $$('#mTabs button').forEach((x) => x.classList.toggle('on', x === b));
    renderTab();
  };
  renderTab();
}
const waitMeta = () => new Promise((r) => (isFinite(player.audio.duration) ? r() : player.audio.addEventListener('loadedmetadata', r, { once: true })));
const waveColors = () => (document.documentElement.dataset.theme === 'light' ? { gold: '#a77b2c', dim: 'rgba(40,32,18,.16)' } : { gold: '#d9b76a', dim: 'rgba(233,228,216,.2)' });
function escClose(e) { if (e.key === 'Escape') closeModal(); }
function closeModal() {
  if (!modalState) return;
  modalState.editor?.destroy();
  modalState.back.remove();
  document.body.style.overflow = '';
  document.removeEventListener('keydown', escClose);
  previewSrc?.stop();
  modalState = null;
  route();
}

// حذف تسجيل مع تأكيد (من النافذة أو القوائم)
async function confirmDelete(rec) {
  if (!confirm(`حذف «${rec.title}» نهائياً؟\nسيُحذف التسجيل وملفاته من السحابة، ولا يمكن التراجع.`)) return false;
  try { await cloud.deleteRecitationCloud(rec); }
  catch (err) { toast('تعذّر الحذف: ' + cloud.errText(err), true); return false; }
  player.stopIf(rec.id);
  S.recs = S.recs.filter((r) => r.id !== rec.id);
  toast('حُذف التسجيل');
  if (modalState?.rec.id === rec.id) closeModal(); else route(false);
  return true;
}

// القص اليدوي على التلاوة المعالجة
async function renderManual(body, rec) {
  body.innerHTML = `<div class="loading-screen" style="min-height:200px">${icon('wave', 26)}<span>جارٍ تحميل الموجة…</span></div>`;
  let src;
  try {
    const b = await cloud.getFile(rec, 'out');
    if (!b) throw new Error('ملف التلاوة غير موجود');
    src = await decodeToMono(b, WORK_RATE);
  } catch (err) { body.innerHTML = `<div class="note warn">${icon('alert', 18)}<div>تعذّر تحميل التلاوة: ${esc(cloud.errText(err))}</div></div>`; return; }
  if (!modalState || modalState.rec !== rec || modalState.tab !== 'manual') return;
  body.innerHTML = `<div class="editor"></div>`;
  modalState.editor = mountEditor(body.firstElementChild, {
    src,
    onSave: async (pcm, kept, progress) => {
      if (pcm.length < WORK_RATE * 0.5) throw new Error('التلاوة بعد القص قصيرة جداً');
      progress(0.05, 'جارٍ ضغط الصوت…');
      const { computePeaks } = await import('./audio.js');
      const { outMap } = await import('./export.js');
      const mp3 = await encodeMp3(pcm, WORK_RATE, (p) => progress(0.05 + p * 0.45, 'جارٍ ضغط الصوت…'), 64);
      // نقل أزمنة المقاطع إلى الخط الزمني الجديد (لتبقى صفحة السورة والتصدير صحيحة)
      const map = rec.merged || rec.edited ? new Map(rec.segments.map((x) => [x.i, [x.t0, x.t1]])) : outMap(rec);
      const segments = [];
      for (const x of rec.segments) {
        const pos = map.get(x.i); if (!pos) continue;
        let a = remapTimes(kept, pos[0]), b = remapTimes(kept, pos[1]);
        if (a == null && b == null) continue; // المقطع حُذف بالكامل
        if (a == null) a = remapTimes(kept, kept.find(([k0]) => k0 >= pos[0])?.[0] ?? pos[1]) ?? b;
        if (b == null) b = remapTimes(kept, [...kept].reverse().find(([, k1]) => k1 <= pos[1])?.[1] ?? pos[0]) ?? a;
        if (b - a < 0.05) continue;
        segments.push({ ...x, t0: +a.toFixed(3), t1: +b.toFixed(3), keep: true, cutAt: null });
      }
      const next = { ...rec, files: { ...(rec.files || {}) }, segments, edited: true,
        baseSegments: rec.baseSegments || (rec.merged ? null : rec.segments),
        duration: pcm.length / WORK_RATE, peaks: computePeaks(pcm), manualEditedAt: Date.now() };
      if (!rec.merged && !rec.edited) next.origDurationBase = rec.origDuration;
      next.origDuration = rec.merged || rec.edited ? rec.origDuration : rec.origDuration; // الأصل لا يتغير
      await cloud.saveRecitationCloud(next, { out: mp3 }, (p) => progress(0.5 + p * 0.5, `جارٍ الرفع ${Math.round(p * 100)}٪`));
      player.stopIf(rec.id);
      Object.assign(rec, next); normRec(rec);
      modalState?.sync?.();
      toast('حُفظ القص اليدوي');
    },
  });
}

function renderTab() {
  const { rec, tab } = modalState;
  const body = $('#mBody');
  if (tab === 'meta') {
    const customTags = (rec.tags || []).filter((t) => !TYPES.includes(t));
    const customMaq = (rec.maqamat || []).filter((t) => !MAQAMAT.includes(t));
    const auto = primaryOf(rec.ranges).primary;
    body.innerHTML = `<div class="stack">
      <div class="field"><span>السورة (تحدد الغلاف والترتيب في المصحف)</span>
        <select class="input" id="mSurah"><option value="">تلقائي — ${auto ? arNum(auto) + '. ' + SURAH_NAMES[auto] : 'غير محددة'}</option>
        ${SURAH_NAMES.slice(1).map((n, i) => `<option value="${i + 1}" ${rec.surahOverride === i + 1 ? 'selected' : ''}>${arNum(i + 1)}. ${n}</option>`).join('')}</select></div>
      <div class="field"><span>الآيات في هذا التسجيل</span>
        <div class="chips" id="mRangeMode">
          <button class="chip ${!rec.ayahRange ? 'on' : ''}" data-rm="auto">تلقائي</button>
          <button class="chip ${rec.ayahRange?.full ? 'on' : ''}" data-rm="full">السورة كاملة</button>
          <button class="chip ${rec.ayahRange?.a1 ? 'on' : ''}" data-rm="custom">تحديد من–إلى</button>
        </div>
        <div class="row ${rec.ayahRange?.a1 ? '' : 'hidden'}" id="mRangeBox" style="margin-top:8px">
          <span class="muted">من الآية</span><input class="input" type="number" min="1" id="mA1" style="width:96px" value="${rec.ayahRange?.a1 || effRange(rec)?.a1 || 1}">
          <span class="muted">إلى</span><input class="input" type="number" min="1" id="mA2" style="width:96px" value="${rec.ayahRange?.a2 || effRange(rec)?.a2 || 1}">
          <span class="muted" id="mAN">من ${arNum(rec.primarySurah ? ayahCount(rec.primarySurah) : 0)} آية</span>
        </div></div>
      <div class="field"><span>المقام</span><div class="chips" id="mM">${[...MAQAMAT, ...customMaq].map((m) => `<button class="chip ${(rec.maqamat || []).includes(m) ? 'on' : ''}" data-v="${esc(m)}">${esc(m)}</button>`).join('')}
        <button class="chip" id="addMaq">${icon('plus', 14)} مقام آخر</button></div></div>
      <div class="field"><span>نوع التلاوة والتصنيفات</span><div class="chips" id="mT">${[...TYPES, ...customTags].map((m) => `<button class="chip ${(rec.tags || []).includes(m) ? 'on' : ''}" data-v="${esc(m)}">${esc(m)}</button>`).join('')}
        <button class="chip" id="addTag">${icon('plus', 14)} تصنيف جديد</button></div></div>
      <div class="field"><span>ملاحظات</span><textarea class="input" id="mNotes" rows="3" placeholder="مكان التسجيل، التاريخ، مناسبة…">${esc(rec.notes || '')}</textarea></div>
      <div class="field"><span>نمط الغلاف</span><div class="chips" id="mStyle">
        <button class="chip ${rec.coverStyle !== 'pattern' ? 'on' : ''}" data-st="poster">${icon('image', 15)} ملصق فاخر بصورة القارئ</button>
        <button class="chip ${rec.coverStyle === 'pattern' ? 'on' : ''}" data-st="pattern">${icon('grid', 15)} زخرفة هندسية</button></div></div>
      <div class="field" id="mCoverTextF"><span>النص الرئيسي على الغلاف (اتركه فارغاً لاسم السورة تلقائياً)</span>
        <input class="input" id="mCoverText" placeholder="${esc(coverTitle({ ...rec, coverText: '' }))}" value="${esc(rec.coverText || '')}"></div>
      <div class="field ${rec.coverStyle === 'pattern' ? '' : 'hidden'}" id="mCoverSubF"><span>النص الصغير أسفل الغلاف (اتركه فارغاً لرقم الآيات تلقائياً)</span>
        <input class="input" id="mCoverSub" placeholder="${esc(autoSub(rec))}" value="${esc(rec.coverSub || '')}"></div>
      <div class="row"><button class="btn sm" id="mPoster">${icon('download', 16)} تنزيل الملصق (PNG عالي الدقة)</button>
        ${S.reciters.find((x) => x.id === rec.reciterId)?.photo ? '' : `<span class="muted" style="font-size:12.5px">لإضافة صورة القارئ: افتح صفحة القارئ واضغط على صورته.</span>`}</div>
      <div class="field ${rec.coverStyle === 'pattern' ? '' : 'hidden'}" id="mPalF"><span>لون الغلاف المولَّد</span><div class="chips" id="mPal">${[0, 1, 2, 3, 4, 5, 6, 7].map((p) => `<button class="chip ${rec.palette === p ? 'on' : ''}" data-p="${p}" style="width:34px;padding:0;justify-content:center"><span style="width:16px;height:16px;border-radius:50%;background:${['#1c6049', '#5f4320', '#1f4d6b', '#523462', '#3b5729', '#6a3232', '#22585a', '#3a3a46'][p]}"></span></button>`).join('')}</div></div>
    </div>`;
    const toggleIn = (key) => (e) => {
      const c = e.target.closest('[data-v]'); if (!c) return;
      const arr = new Set(rec[key] || []); const v = c.dataset.v;
      arr.has(v) ? arr.delete(v) : arr.add(v); rec[key] = [...arr]; c.classList.toggle('on'); modalState.persist();
    };
    $('#mM').addEventListener('click', toggleIn('maqamat'));
    $('#mT').addEventListener('click', toggleIn('tags'));
    $('#addMaq').onclick = () => { const v = prompt('اسم المقام'); if (v?.trim()) { rec.maqamat = [...new Set([...(rec.maqamat || []), v.trim()])]; modalState.persist(); renderTab(); } };
    $('#addTag').onclick = () => { const v = prompt('التصنيف'); if (v?.trim()) { rec.tags = [...new Set([...(rec.tags || []), v.trim()])]; modalState.persist(); renderTab(); } };
    $('#mNotes').addEventListener('input', (e) => { rec.notes = e.target.value; modalState.persist(); });
    const refreshCover = () => { if (!rec.files?.cover) $('#mCover').firstElementChild.outerHTML = coverHTML(rec); };
    const afterRange = () => {
      normRec(rec);
      if (rec.autoTitle !== false) { rec.title = rangeTitle(rec); $('#mTitle').value = rec.title; }
      $('#mCoverText').placeholder = coverTitle({ ...rec, coverText: '' });
      $('#mCoverSub').placeholder = autoSub(rec);
      $('#mAN').textContent = `من ${arNum(rec.primarySurah ? ayahCount(rec.primarySurah) : 0)} آية`;
      modalState.persist(); refreshCover();
    };
    $('#mSurah').addEventListener('change', (e) => {
      rec.surahOverride = e.target.value ? +e.target.value : null;
      if (rec.ayahRange?.a1) rec.ayahRange = null, $$('#mRangeMode .chip').forEach((x) => x.classList.toggle('on', x.dataset.rm === 'auto')), $('#mRangeBox').classList.add('hidden');
      afterRange();
    });
    $('#mRangeMode').onclick = (e) => {
      const c = e.target.closest('[data-rm]'); if (!c) return;
      $$('#mRangeMode .chip').forEach((x) => x.classList.toggle('on', x === c));
      $('#mRangeBox').classList.toggle('hidden', c.dataset.rm !== 'custom');
      if (c.dataset.rm === 'auto') rec.ayahRange = null;
      else if (c.dataset.rm === 'full') rec.ayahRange = { full: true };
      else rec.ayahRange = { a1: Math.max(1, +$('#mA1').value || 1), a2: Math.max(1, +$('#mA2').value || 1) };
      afterRange();
    };
    const onNum = () => {
      const n = rec.primarySurah ? ayahCount(rec.primarySurah) : 999;
      let a1 = Math.min(n, Math.max(1, +$('#mA1').value || 1)), a2 = Math.min(n, Math.max(a1, +$('#mA2').value || a1));
      rec.ayahRange = { a1, a2 }; afterRange();
    };
    $('#mA1').addEventListener('change', onNum); $('#mA2').addEventListener('change', onNum);
    $('#mStyle').onclick = (e) => {
      const c = e.target.closest('[data-st]'); if (!c) return;
      rec.coverStyle = c.dataset.st; modalState.persist(); refreshCover();
      $$('#mStyle .chip').forEach((x) => x.classList.toggle('on', x === c));
      $('#mPalF').classList.toggle('hidden', rec.coverStyle !== 'pattern');
      $('#mCoverSubF').classList.toggle('hidden', rec.coverStyle !== 'pattern');
    };
    $('#mCoverText').addEventListener('input', (e) => { rec.coverText = e.target.value; modalState.persist(); refreshCover(); });
    $('#mCoverSub').addEventListener('input', (e) => { rec.coverSub = e.target.value; modalState.persist(); refreshCover(); });
    $('#mPoster').onclick = async () => {
      const b = $('#mPoster'); b.disabled = true;
      try {
        const r = S.reciters.find((x) => x.id === rec.reciterId);
        const photoBlob = r?.photo ? await cloud.getReciterPhoto(r) : null;
        const png = await posterPNG({ title: coverTitle(rec), reciter: reciterName(rec.reciterId), photoBlob });
        const a = document.createElement('a'); a.href = URL.createObjectURL(png); a.download = `${coverTitle(rec)} - ${reciterName(rec.reciterId)}.png`.replace(/[\\/:*?"<>|]/g, ''); a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      } catch (err) { toast('تعذّر إنشاء الملصق: ' + err.message, true); }
      b.disabled = false;
    };
    $('#mPal').onclick = (e) => {
      const c = e.target.closest('[data-p]'); if (!c) return;
      rec.palette = +c.dataset.p; modalState.persist();
      if (!rec.files?.cover) $('#mCover').firstElementChild.outerHTML = coverHTML(rec);
      $$('#mPal .chip').forEach((x) => x.classList.toggle('on', x === c));
    };
  } else if (tab === 'manual') {
    renderManual(body, rec);
  } else if (tab === 'trim') {
    const opts = { ...DEFAULT_OPTS, ...rec.opts };
    // بعد القص اليدوي نعيد المعالجة من المقاطع الأصلية
    const segs = (rec.edited && rec.baseSegments ? rec.baseSegments : rec.segments).map((s) => ({ ...s }));
    modalState.draft = { opts, segs };
    body.innerHTML = `<div class="cols">
      <div class="stack">
        ${rec.edited ? `<div class="note warn">${icon('alert', 18)}<div>عدّلت هذه التلاوة بالقص اليدوي. «إعادة المعالجة» هنا تبدأ من الملف الأصلي وتلغي القص اليدوي.</div></div>` : ''}
        <div><h3 style="margin:0 0 6px;display:flex;gap:8px;align-items:center">${icon('list', 18)} المقاطع</h3>
        <p class="hint muted" style="margin:0 0 6px;font-size:13px">أعد تحديد أي مقطع لاسترجاعه (الفاتحة، التكبيرة…) أو ألغِ تحديده لحذفه.</p>
        <div id="tl2">${timelineHTML(segs, opts, rec.origDuration)}</div></div>
        <div class="seg-list" id="segs2">${segListHTML(segs, opts)}</div>
      </div>
      <div><div id="opts2">${optsHTML(opts)}</div>
        <button class="btn primary" id="reproc" style="width:100%;margin-top:14px;height:48px" ${rec.files?.orig ? '' : 'disabled'}>${icon('restore', 19)} إعادة المعالجة والحفظ</button>
        ${rec.files?.orig ? '' : `<div class="note warn" style="margin-top:10px">${icon('alert', 18)}<div>لم يُحفظ الملف الأصلي لهذه التلاوة، لذا لا يمكن إعادة معالجتها.</div></div>`}
        <div class="bar hidden" id="rpBar" style="margin-top:10px"><i></i></div>
        <p class="muted" style="font-size:12.5px;margin-top:10px">تُعاد المعالجة من الملف الأصلي المحفوظ، دون إعادة التفريغ.</p></div>
    </div>`;
    const getSrc = async () => {
      if (modalState.src) return modalState.src;
      toast('جارٍ تحميل الملف الأصلي…');
      const b = await cloud.getFile(rec, 'orig');
      if (!b) throw new Error('الملف الأصلي غير متوفر في السحابة');
      modalState.src = await decodeToMono(b, WORK_RATE);
      return modalState.src;
    };
    const refresh = () => { $('#tl2').innerHTML = timelineHTML(segs, opts, rec.origDuration); };
    bindOpts($('#opts2'), opts, () => { $('#segs2').innerHTML = segListHTML(segs, opts); refresh(); });
    bindSegEditor($('#segs2'), segs, opts, getSrc, refresh);
    $('#reproc').onclick = async () => {
      const btn = $('#reproc'), bar = $('#rpBar');
      btn.disabled = true; bar.classList.remove('hidden');
      try {
        const src = await getSrc();
        const out = await renderRecitation(src, rec.origDuration, segs, opts, (u) => {
          bar.firstElementChild.style.width = (u.stage === 'render' ? 5 : 5 + u.p * 35) + '%';
          btn.innerHTML = `${icon('wave', 19)} ${u.stage === 'render' ? 'جارٍ القص والدمج…' : 'جارٍ الضغط…'}`;
        });
        const sum = summarize(segs, opts);
        const next = { ...rec, files: { ...(rec.files || {}) }, segments: stripSegs(segs), opts: { ...opts }, duration: out.duration, peaks: out.peaks, edited: false, baseSegments: null,
          ranges: sum.ranges.filter((r) => r.kept), sortKey: sum.sortKey, primarySurah: sum.primarySurah };
        if (next.autoTitle) next.title = autoTitle(sum.ranges);
        await cloud.saveRecitationCloud(next, { out: out.blob }, (p) => {
          bar.firstElementChild.style.width = 40 + p * 60 + '%';
          btn.innerHTML = `${icon('cloud', 19)} جارٍ الرفع ${Math.round(p * 100)}٪`;
        });
        player.stopIf(rec.id);
        Object.assign(rec, next); normRec(rec);
        $('#mTitle').value = rec.title;
        toast('أُعيدت المعالجة وحُفظت في السحابة');
        modalState.sync();
      } catch (err) { console.error(err); toast('لم تُحفظ إعادة المعالجة: ' + cloud.errText(err), true); }
      btn.disabled = false; bar.classList.add('hidden');
      btn.innerHTML = `${icon('restore', 19)} إعادة المعالجة والحفظ`;
    };
  } else {
    const k = keepFn(rec.opts);
    const ms = rec.segments.filter((s) => s.mistake).length;
    body.innerHTML = `<div class="stack">
      <div class="stat-row">
        <div class="stat"><b>${fmtTime(rec.origDuration)}</b><span>مدة التسجيل الأصلي</span></div>
        <div class="stat"><b>${fmtTime(rec.duration)}</b><span>بعد المعالجة</span></div>
        <div class="stat"><b>${arNum(rec.segments.filter((s) => !k(s)).length)}</b><span>مقطع محذوف</span></div>
        <div class="stat"><b>${arNum(ms)}</b><span>خطأ مكتشف</span></div>
      </div>
      <div class="file-pill"><span style="color:var(--gold)">${icon('file', 22)}</span><div class="meta"><div class="name">${esc(rec.fileName)}</div><small>${fmtBytes(rec.fileSize || 0)} · أُضيفت ${new Date(rec.createdAt).toLocaleDateString('ar-SA-u-ca-gregory', { dateStyle: 'medium' })}</small></div></div>
      <div class="row">
        <button class="btn" id="dlOut">${icon('download', 18)} تنزيل التلاوة المعالَجة (MP3)</button>
        <button class="btn" id="dlOrig">${icon('download', 18)} تنزيل الأصل</button>
        ${rec.files?.cover ? `<button class="btn" id="rmCover">${icon('image', 18)} إزالة الصورة المخصصة</button>` : ''}
        <span style="flex:1"></span>
        <button class="btn danger" id="delRec">${icon('trash', 18)} حذف التلاوة</button>
      </div></div>`;
    const dl = async (kind, name) => {
      toast('جارٍ التنزيل…');
      let b;
      try { b = await cloud.getFile(rec, kind); } catch (err) { return toast(cloud.errText(err), true); }
      if (!b) return toast('الملف غير موجود', true);
      const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    };
    const safe = `${reciterName(rec.reciterId)} - ${rec.title}`.replace(/[\\/:*?"<>|]/g, '');
    $('#dlOut').onclick = () => dl('out', safe + '.mp3');
    $('#dlOrig').onclick = () => dl('orig', rec.fileName);
    $('#rmCover') && ($('#rmCover').onclick = async () => {
      try {
        const old = rec.files.cover;
        const next = { ...rec, files: { ...rec.files, cover: null } };
        await cloud.saveRecMeta(next);
        cloud.removeFile(old).catch(() => {});
        rec.files = next.files;
        $('#mCover').firstElementChild.outerHTML = coverHTML(rec); renderTab();
      } catch (err) { toast('تعذّرت إزالة الصورة: ' + cloud.errText(err), true); }
    });
    $('#delRec').onclick = () => confirmDelete(rec);
  }
}

// ——— صفحة السورة: كل تسجيلات القارئ لهذه السورة، مرتبة بالآيات، مع الدمج ———
async function viewSurah(rid, sn) {
  const r = S.reciters.find((x) => x.id === rid);
  if (!r || !SURAH_NAMES[sn]) { location.hash = '#/reciters'; return; }
  const list = S.recs.filter((x) => x.reciterId === rid && x.primarySurah === sn)
    .sort((a, b) => (effRange(a)?.a1 ?? 1e9) - (effRange(b)?.a1 ?? 1e9) || a.createdAt - b.createdAt);
  await preloadCovers(list);
  const n = ayahCount(sn);
  const have = new Uint8Array(n + 1);
  list.forEach((x) => { const er = effRange(x); if (er) for (let a = er.a1; a <= er.a2; a++) have[a] = 1; });
  const covered = have.reduce((a, v) => a + v, 0);
  const total = list.reduce((a, x) => a + x.duration, 0);
  // شريط التغطية: مقاطع متصلة
  const bars = list.map((x, i) => { const er = effRange(x); if (!er) return ''; return `<i style="right:${((er.a1 - 1) / n) * 100}%;width:${Math.max(0.6, ((er.a2 - er.a1 + 1) / n) * 100)}%" title="التسجيل ${arNum(i + 1)}: ${rangeText(er)}"></i>`; }).join('');
  view.innerHTML = `
  <div class="page-head fade-in"><div><div class="eyebrow"><a href="#/reciter/${r.id}">${icon('back', 15)} ${esc(r.name)}</a></div>
    <h1>${arNum(sn)}. سورة ${SURAH_NAMES[sn]}</h1>
    <p>${arNum(list.length)} تسجيل · ${fmtTime(total)} · مسجَّل ${arNum(covered)} من ${arNum(n)} آية${covered === n ? ' — السورة كاملة' : ''}</p></div>
    <div class="spacer"></div>
    <button class="btn primary" id="sPlay" ${list.length ? '' : 'disabled'}>${icon('play', 18)} تشغيل بالترتيب</button>
    <button class="btn" id="sMerge" ${list.length > 1 ? '' : 'disabled'}>${icon('wave', 18)} دمج في تسجيل واحد</button></div>
  <div class="panel fade-in" style="margin-bottom:16px"><div class="row" style="justify-content:space-between"><b>تغطية الآيات</b><small class="muted">${arNum(1)} ← ${arNum(n)}</small></div>
    <div class="cov-bar">${bars}</div>
    ${covered < n ? `<p class="muted" style="font-size:13px;margin:8px 0 0">الآيات غير المسجّلة: ${missingText(have, n)}</p>` : ''}</div>
  <div class="playlist" id="pl">${list.map((x, i) => { const er = effRange(x); return `
    <div class="pl-row ${player.isCurrent(x.id) ? 'playing' : ''}" data-id="${x.id}">
      <div class="pl-num">${arNum(i + 1)}</div>
      <button class="pl-cover" data-act="open">${coverHTML(x)}</button>
      <div style="min-width:0"><div class="pl-title">التسجيل ${arNum(i + 1)}: ${er ? rangeText(er) : 'نطاق غير محدد'}${x.merged ? ' <span class="range-badge">مدمج</span>' : ''}</div>
        <div class="pl-sub"><span>${esc(x.title)}</span>${x.nickname ? `<span style="color:var(--gold2)">${esc(x.nickname)}</span>` : ''}${(x.maqamat || []).map((m) => `<span class="tag maqam">${esc(m)}</span>`).join('')}</div></div>
      <div class="pl-dur">${fmtTime(x.duration)}</div>
      <div class="row" style="gap:6px;flex-wrap:nowrap"><button class="icon-btn row-del" data-act="del" title="حذف التسجيل">${icon('trash', 17)}</button>
      <button class="round-btn" data-act="play">${icon(player.isCurrent(x.id) && player.playing ? 'pause' : 'play', 18)}</button></div>
    </div>`; }).join('')}</div>
  <p class="muted" style="font-size:13px;margin-top:12px">لتغيير نطاق أي تسجيل: افتحه ثم «الآيات في هذا التسجيل» في تبويب التصنيف.</p>`;
  $('#sPlay').onclick = () => playFrom(list, list[0].id);
  $('#pl').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]'), row = e.target.closest('.pl-row'); if (!row) return;
    if (b?.dataset.act === 'open') return openModal(row.dataset.id);
    if (b?.dataset.act === 'del') { const x = S.recs.find((y) => y.id === row.dataset.id); if (x) confirmDelete(x); return; }
    playFrom(list, row.dataset.id);
  });
  $('#sMerge').onclick = () => mergeSurah(r, sn, list);
}
function missingText(have, n) {
  const out = []; let a = 1;
  while (a <= n) { if (have[a]) { a++; continue; } let b = a; while (b + 1 <= n && !have[b + 1]) b++; out.push(a === b ? arNum(a) : `${arNum(a)}–${arNum(b)}`); a = b + 1; }
  return out.slice(0, 12).join('، ') + (out.length > 12 ? '…' : '');
}

async function mergeSurah(reciter, sn, list) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal" style="width:min(560px,100%)"><div class="tab-body stack">
    <h2 style="font-family:var(--display);font-size:26px;margin:0">دمج تسجيلات سورة ${SURAH_NAMES[sn]}</h2>
    <p class="muted" style="margin:0">ستُدمج ${arNum(list.length)} تسجيلات بترتيب الآيات في تسجيل واحد جديد:</p>
    <div class="missing-box">${list.map((x, i) => `<div>${arNum(i + 1)}. ${rangeText(effRange(x)) || esc(x.title)} — ${fmtTime(x.duration)}</div>`).join('')}</div>
    <label class="toggle" style="border:0"><span class="tx"><b>حذف التسجيلات الأصلية بعد الدمج</b><small>يبقى التسجيل المدمج فقط. لا يمكن التراجع.</small></span><span class="switch"><input type="checkbox" id="mgDel"><i></i></span></label>
    <div class="row"><button class="btn primary" id="mgGo" style="flex:1">${icon('wave', 18)} دمج الآن</button><button class="btn" id="mgCancel">إلغاء</button></div>
    <div class="bar hidden" id="mgBar"><i></i></div><div class="upload-status" id="mgSt"></div></div></div>`;
  document.body.appendChild(back);
  let busy = false;
  $('#mgCancel', back).onclick = () => { if (!busy) back.remove(); };
  $('#mgGo', back).onclick = async () => {
    busy = true;
    const bar = $('#mgBar', back), st = $('#mgSt', back), del = $('#mgDel', back).checked;
    $('#mgGo', back).disabled = true; bar.classList.remove('hidden');
    const setP = (p, t) => { bar.firstElementChild.style.width = Math.round(p * 100) + '%'; st.className = 'upload-status'; st.textContent = t; };
    try {
      const { outMap } = await import('./export.js');
      const { computePeaks } = await import('./audio.js');
      const gap = Math.round(WORK_RATE * 0.7), fade = Math.round(WORK_RATE * 0.02);
      const parts = [];
      for (const [i, x] of list.entries()) {
        setP(i / list.length * 0.5, `تحميل التسجيل ${arNum(i + 1)} من ${arNum(list.length)}…`);
        const b = await cloud.getFile(x, 'out');
        if (!b) throw new Error(`ملف «${x.title}» غير موجود`);
        parts.push(await decodeToMono(b, WORK_RATE));
      }
      setP(0.55, 'جارٍ الدمج…');
      const totalLen = parts.reduce((a, p) => a + p.length, 0) + gap * (parts.length - 1);
      const out = new Float32Array(totalLen);
      const segments = [];
      let w = 0, segI = 0;
      parts.forEach((p, k) => {
        for (let i = 0; i < p.length; i++) { let g = 1; if (i < fade) g = i / fade; else if (i > p.length - fade) g = (p.length - i) / fade; out[w + i] = p[i] * g; }
        // نقل المقاطع إلى خط الزمن الجديد (لتعمل خاصية التصدير بالسور)
        const src = list[k], map = src.merged ? new Map(src.segments.map((s) => [s.i, [s.t0, s.t1]])) : outMap(src);
        const off = w / WORK_RATE;
        for (const s of src.segments) { const pos = map.get(s.i); if (!pos) continue; segments.push({ ...s, i: segI++, t0: +(pos[0] + off).toFixed(3), t1: +(pos[1] + off).toFixed(3), keep: true, cutAt: null, mistake: null, mistakeGap: null }); }
        w += p.length + (k < parts.length - 1 ? gap : 0);
      });
      setP(0.65, 'جارٍ ضغط الصوت…');
      const mp3 = await encodeMp3(out, WORK_RATE, (q) => setP(0.65 + q * 0.15, 'جارٍ ضغط الصوت…'), 64);
      const rs = list.map(effRange).filter(Boolean);
      const a1 = Math.min(...rs.map((x) => x.a1)), a2 = Math.max(...rs.map((x) => x.a2));
      const rec = {
        id: uid(), reciterId: reciter.id, merged: true, mergedFrom: list.map((x) => x.id),
        surahOverride: sn, ayahRange: a1 === 1 && a2 === ayahCount(sn) ? { full: true } : { a1, a2 },
        title: '', autoTitle: true, nickname: list.find((x) => x.nickname)?.nickname || '',
        maqamat: [...new Set(list.flatMap((x) => x.maqamat || []))], tags: [...new Set(list.flatMap((x) => x.tags || []))],
        ranges: list.flatMap((x) => (x.ranges || []).filter((y) => y.s === sn)), segments,
        opts: { ...DEFAULT_OPTS, removeTakbeer: false, removeAdhkar: false, removeFatiha: false, removeSilence: false, reduceNoise: false, fixMistakes: false },
        duration: totalLen / WORK_RATE, origDuration: totalLen / WORK_RATE, peaks: computePeaks(out),
        coverStyle: list[0].coverStyle, palette: list[0].palette, coverSub: '',
        fileName: `سورة ${SURAH_NAMES[sn]} (مدمجة).mp3`, fileSize: mp3.size, createdAt: Date.now(),
        notes: 'دمج من: ' + list.map((x) => rangeText(effRange(x)) || x.title).join(' + '),
      };
      normRec(rec); rec.title = rangeTitle(rec) + ' (مدمجة)';
      await cloud.saveRecitationCloud(rec, { out: mp3 }, (q) => setP(0.8 + q * 0.18, `جارٍ الرفع ${Math.round(q * 100)}٪`));
      S.recs.push(rec);
      if (del) {
        setP(0.99, 'حذف التسجيلات الأصلية…');
        for (const x of list) { player.stopIf(x.id); await cloud.deleteRecitationCloud(x); S.recs = S.recs.filter((y) => y.id !== x.id); }
      }
      busy = false; back.remove();
      toast('تم الدمج: ' + rec.title);
      viewSurah(reciter.id, sn);
      openModal(rec.id);
    } catch (err) {
      console.error(err); busy = false;
      st.className = 'upload-status err'; st.textContent = 'تعذّر الدمج: ' + cloud.errText(err);
      $('#mgGo', back).disabled = false;
    }
  };
}

// ——— تصدير المصحف مرتّباً بالسور ———
async function openExport(reciter, list) {
  const { coverage, exportMushaf } = await import('./export.js');
  let cov;
  try { cov = coverage(list); } catch (err) { console.error(err); return toast('تعذّر تحليل التلاوات: ' + err.message, true); }
  const full = cov.filter((c) => c.status === 'full').length, partial = cov.filter((c) => c.status === 'partial').length;
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal" style="width:min(760px,100%)"><div class="tab-body">
    <div class="row" style="justify-content:space-between;align-items:flex-start"><div><div class="eyebrow">${icon('download', 15)} ${esc(reciter.name)}</div>
      <h2 style="font-family:var(--display);font-size:28px;margin:2px 0 4px">تصدير المصحف مرتّباً بالسور</h2>
      <p class="muted" style="margin:0">تُقص كل تلاوة عند حدود السور، وتُجمع أجزاء السورة الواحدة من كل التلاوات بالترتيب.</p></div>
      <button class="icon-btn" id="exClose">${icon('close', 22)}</button></div>
    <div class="stat-row" style="margin:16px 0"><div class="stat"><b>${arNum(full)}</b><span>سورة كاملة</span></div><div class="stat"><b>${arNum(partial)}</b><span>سورة ناقصة</span></div><div class="stat"><b>${arNum(114 - full - partial)}</b><span>لم تُسجَّل</span></div></div>
    <div class="surah-grid">${cov.map((c) => `<span class="sg ${c.status}" title="${esc(c.name)}${c.missing.length && c.status !== 'none' ? ' — ناقص: ' + c.missing.slice(0, 12).map(arNum).join('، ') + (c.missing.length > 12 ? '…' : '') : ''}">${arNum(c.s)}</span>`).join('')}</div>
    <div class="legend" style="margin:8px 0 16px"><span style="--c:var(--green)">كاملة</span><span style="--c:var(--gold)">ناقصة (مرّر المؤشر لرؤية الآيات الناقصة)</span><span style="--c:var(--surface3)">لم تُسجَّل</span></div>
    ${partial ? `<details class="missing-box"><summary>الآيات الناقصة (${arNum(partial)} سورة)</summary>${cov.filter((c) => c.status === 'partial').map((c) => `<div><b>${esc(c.name)}:</b> ${c.missing.length > 25 ? `${arNum(c.missing.length)} آية` : c.missing.map(arNum).join('، ')}</div>`).join('')}</details>` : ''}
    <div class="stack" style="margin-top:14px">
      <label class="engine-opt on"><input type="radio" name="exMode" value="zip" checked><span><b>ملف لكل سورة (ZIP)</b><small>001 الفاتحة.mp3، 002 البقرة.mp3 … مرتبة حسب المصحف</small></span></label>
      <label class="engine-opt"><input type="radio" name="exMode" value="single"><span><b>ملف واحد للمصحف كاملاً</b><small>كل السور متتابعة من الفاتحة إلى الناس في ملف MP3 واحد</small></span></label>
      <label class="toggle" style="border:0"><span class="tx"><b>تضمين السور الناقصة</b><small>تُصدَّر بما سُجّل منها ويُكتب «(ناقصة)» في اسم الملف</small></span><span class="switch"><input type="checkbox" id="exPartial" checked><i></i></span></label>
      <button class="btn primary" id="exGo" style="height:50px" ${full + partial ? '' : 'disabled'}>${icon('download', 19)} بدء التصدير</button>
      <div class="bar hidden" id="exBar"><i></i></div><div class="upload-status" id="exStatus"></div>
      <p class="muted" style="font-size:12.5px;margin:0">يتم التصدير داخل متصفحك. للختمة الكاملة يُفضَّل استخدام الكمبيوتر.</p>
    </div></div></div>`;
  document.body.appendChild(back);
  let busy = false;
  const close = () => { if (!busy || confirm('إيقاف التصدير؟')) { back.remove(); busy = false; } };
  $('#exClose', back).onclick = close;
  back.addEventListener('click', (e) => { if (e.target === back) close(); });
  back.addEventListener('change', (e) => { if (e.target.name === 'exMode') $$('.engine-opt', back).forEach((x) => x.classList.toggle('on', x.contains(e.target))); });
  $('#exGo', back).onclick = async () => {
    const btn = $('#exGo', back), bar = $('#exBar', back), st = $('#exStatus', back);
    btn.disabled = true; bar.classList.remove('hidden'); busy = true; st.className = 'upload-status';
    try {
      const res = await exportMushaf(list, { mode: $('input[name=exMode]:checked', back).value, includePartial: $('#exPartial', back).checked, reciterName: reciter.name }, (u) => {
        if (!back.isConnected) throw new Error('أُلغي التصدير');
        bar.firstElementChild.style.width = Math.round(u.p * 100) + '%';
        st.textContent = u.n ? `(${arNum(u.k + 1)}/${arNum(u.n)}) ${u.label}` : u.label;
      });
      const a = document.createElement('a'); a.href = URL.createObjectURL(res.blob); a.download = res.name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      st.className = 'upload-status'; st.innerHTML = `${icon('check', 16)} تم تصدير ${arNum(res.count)} سورة (${fmtBytes(res.blob.size)}) — بدأ التنزيل.`;
    } catch (err) {
      console.error(err);
      st.className = 'upload-status err'; st.textContent = 'تعذّر التصدير: ' + cloud.errText(err);
    }
    busy = false; btn.disabled = false;
  };
}

function pickCover(rec) {
  const inp = $('#coverInput');
  inp.value = '';
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    const blob = await shrinkImage(f, 900);
    toast('جارٍ رفع الصورة…');
    try {
      const next = { ...rec, files: { ...(rec.files || {}) } };
      await cloud.saveRecitationCloud(next, { cover: blob });
      rec.files = next.files;
      await ensureCoverUrl(rec);
      if (modalState?.rec.id === rec.id) $('#mCover').firstElementChild.outerHTML = coverHTML(rec);
      toast('حُدّثت صورة الغلاف');
    } catch (err) { toast('لم تُرفع الصورة: ' + cloud.errText(err), true); }
  };
  inp.click();
}
async function shrinkImage(file, max) {
  try {
    const bmp = await createImageBitmap(file);
    const sc = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * sc); c.height = Math.round(bmp.height * sc);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
  } catch { return file; }
}

// ——— الإعدادات ———
async function viewSettings() {
  const info = await storageInfo();
  const st = S.settings;
  view.innerHTML = `
  <div class="page-head fade-in"><div><div class="eyebrow">${icon('settings', 15)} التفضيلات</div><h1>الإعدادات</h1></div></div>
  <div class="cols fade-in">
    <div class="stack">
      <div class="panel"><h3>${icon('cpu', 18)} محرك الذكاء الاصطناعي</h3><p class="hint">يُستخدم للتعرّف على كلمات التلاوة ثم مطابقتها مع نص المصحف.</p>
        <div class="stack" id="engines">${Object.entries(ENGINES).map(([k, e]) => `
          <label class="engine-opt ${st.engine === k ? 'on' : ''}"><input type="radio" name="eng" value="${k}" ${st.engine === k ? 'checked' : ''}><span><b>${e.label}</b><small>${e.note}</small></span></label>`).join('')}</div>
        <div id="engExtra" style="margin-top:14px"></div>
      </div>
      <div class="panel"><h3>${icon('scissors', 18)} خيارات القص الافتراضية</h3><p class="hint">تُطبَّق تلقائياً على كل تلاوة جديدة.</p><div id="defOpts">${optsHTML(st.defaultOpts)}</div></div>
    </div>
    <div class="stack">
      <div class="panel"><h3>${icon(st.theme === 'light' ? 'sun' : 'moon', 18)} المظهر</h3>
        <div class="chips" id="themeChips" style="margin-top:10px"><button class="chip ${st.theme !== 'light' ? 'on' : ''}" data-th="dark">${icon('moon', 15)} داكن</button><button class="chip ${st.theme === 'light' ? 'on' : ''}" data-th="light">${icon('sun', 15)} ورقي فاتح</button></div></div>
      <div class="panel"><h3>${icon('user', 18)} الحساب والمزامنة</h3>
        <p class="hint">تلاواتك محفوظة في السحابة ومرتبطة بحسابك، وتظهر على أي جهاز تسجّل الدخول منه.</p>
        <div class="file-pill"><span style="color:var(--gold)">${icon('cloud', 22)}</span><div class="meta"><div class="name">${esc(cloud.user?.email || '')}</div>
          <small>${S.sync.state === 'error' ? 'آخر مزامنة فشلت: ' + esc(S.sync.error) : S.sync.at ? 'آخر مزامنة ' + new Date(S.sync.at).toLocaleTimeString('ar-SA') : ''}</small></div></div>
        <div class="row" style="margin-top:12px">
          <button class="btn sm" id="syncNow">${icon('restore', 16)} مزامنة الآن</button>
          <button class="btn sm danger" id="signOut">${icon('close', 16)} تسجيل الخروج</button></div>
        <div id="legacyBox"></div></div>
      <div class="panel"><h3>${icon('database', 18)} تخزين الملفات الصوتية</h3>
        <div class="file-pill" style="margin-top:8px"><span style="color:var(--gold)">${icon(cloud.storageMode() === 'b2' ? 'check' : 'cloud', 22)}</span><div class="meta">
          <div class="name" style="direction:rtl;text-align:right">${cloud.storageMode() === 'b2' ? `Backblaze B2 — ${esc(cloud.b2Info()?.bucket || '')}` : 'Supabase Storage (١ غيغابايت، ٥٠ ميغابايت للملف)'}</div>
          <small>${cloud.storageMode() === 'b2' ? '١٠ غيغابايت مجاناً · منطقة ' + esc(cloud.b2Info()?.region || '') : 'Backblaze غير مُعدّ بعد — تُستخدم مساحة Supabase'}</small></div></div>
        ${cloud.storageMode() === 'b2' ? `<div class="row" style="margin-top:12px"><button class="btn sm" id="b2Setup">${icon('check', 16)} تفعيل الرفع المباشر (CORS)</button><span class="muted" id="b2Msg" style="font-size:12.5px"></span></div>` : ''}
        <label class="toggle" style="margin-top:6px"><span class="tic">${icon('file', 19)}</span><span class="tx"><b>حفظ الملف الأصلي في السحابة</b><small>يُحفظ مضغوطاً (نحو ٢٠ ميغابايت للساعة) ليتيح إعادة القص لاحقاً من أي جهاز. إيقافه يحفظ التلاوة المعالجة فقط.</small></span>
          <span class="switch"><input type="checkbox" id="keepOrig" ${S.settings.keepOriginal === false ? '' : 'checked'}><i></i></span></label></div>
      <div class="panel"><h3>${icon('database', 18)} الذاكرة المؤقتة على هذا الجهاز</h3>
        <p class="hint">نسخة مؤقتة للعرض السريع والتشغيل دون إعادة تنزيل — مسحها لا يحذف شيئاً من السحابة.</p>
        <div class="stat-row"><div class="stat"><b>${fmtBytes(info.used)}</b><span>مستخدم</span></div><div class="stat"><b>${info.quota ? fmtBytes(info.quota) : '—'}</b><span>المتاح</span></div></div>
        <div class="row" style="margin-top:12px"><button class="btn sm" id="wipe">${icon('trash', 16)} مسح الذاكرة المؤقتة</button></div></div>
      ${cloud.configLocked() ? '' : `<div class="panel"><h3>${icon('settings', 18)} خادم Supabase</h3><p class="hint" dir="ltr" style="text-align:right">${esc(cloud.getConfig().url)}</p>
        <button class="btn sm" id="resetCfg">${icon('edit', 16)} تغيير بيانات الاتصال</button></div>`}
      <div class="panel"><h3>${icon('info', 18)} عن محراب</h3><p class="hint" style="margin:0">نص المصحف العثماني من موسوعة القرآن الكريم (quranenc.com). التفريغ عبر نموذج Tarteel Whisper المُشغَّل محلياً بـ Transformers.js. التعرّف آلي وقد يخطئ أحياناً — راجع المقاطع قبل الحفظ.</p></div>
    </div>
  </div>`;
  const renderExtra = () => {
    const box = $('#engExtra');
    if (S.settings.engine === 'openai') {
      box.innerHTML = `<label class="field"><span>مفتاح OpenAI API (يُحفظ على جهازك فقط)</span><input class="input" type="password" id="oaKey" dir="ltr" placeholder="sk-…" value="${esc(S.settings.openaiKey)}"></label>
        <div class="note warn" style="margin-top:10px">${icon('alert', 18)}<div>في هذا الوضع تُرسل مقاطع الصوت إلى OpenAI للتفريغ، وتُحتسب التكلفة على حسابك.</div></div>`;
      $('#oaKey').addEventListener('change', (e) => { S.settings.openaiKey = e.target.value.trim(); saveSettings(); toast('حُفظ المفتاح'); });
    } else {
      box.innerHTML = `<div class="row"><label class="field" style="flex:1"><span>المعالج</span><select class="input" id="dev">
        <option value="auto" ${S.settings.device === 'auto' ? 'selected' : ''}>تلقائي (معالج الرسوميات إن توفر)</option>
        <option value="wasm" ${S.settings.device === 'wasm' ? 'selected' : ''}>المعالج المركزي فقط (أكثر توافقاً)</option></select></label></div>
        <button class="btn sm" id="warm" style="margin-top:12px">${icon('download', 16)} تحميل النموذج مسبقاً</button><span class="muted" id="warmInfo" style="font-size:12.5px;margin-inline-start:10px"></span>`;
      $('#dev').addEventListener('change', (e) => { S.settings.device = e.target.value; saveSettings(); });
      $('#warm').onclick = async () => {
        const b = $('#warm'); b.disabled = true;
        try {
          const inf = await warmup(S.settings, (p, t, tr) => ($('#warmInfo').textContent = tr ? `تجربة ${tr.model.split('/')[1]} (${tr.device === 'webgpu' ? 'GPU' : 'CPU'})…` : `${Math.round(p * 100)}٪ من ${fmtBytes(t)}`));
          $('#warmInfo').textContent = `جاهز: ${inf.model.split('/')[1]} على ${inf.device === 'webgpu' ? 'معالج الرسوميات' : 'المعالج المركزي'}`;
        } catch (err) { $('#warmInfo').textContent = 'فشل: ' + err.message; }
        b.disabled = false;
      };
    }
  };
  renderExtra();
  $('#engines').addEventListener('change', (e) => {
    S.settings.engine = e.target.value; saveSettings();
    $$('.engine-opt').forEach((x) => x.classList.toggle('on', x.contains(e.target)));
    renderExtra();
  });
  bindOpts($('#defOpts'), st.defaultOpts, () => saveSettings());
  $('#themeChips').onclick = (e) => { const c = e.target.closest('[data-th]'); if (c) { setTheme(c.dataset.th); viewSettings(); } };
  $('#syncNow').onclick = async () => { await refreshFromCloud({ rerender: false }); viewSettings(); if (S.sync.state === 'ok') toast('تمت المزامنة'); };
  $('#signOut').onclick = async () => { if (confirm('تسجيل الخروج من هذا الجهاز؟')) { await cloud.signOut(); route(); } };
  $('#resetCfg') && ($('#resetCfg').onclick = () => { localStorage.removeItem('mihrab.sbUrl'); localStorage.removeItem('mihrab.sbKey'); location.reload(); });
  $('#wipe').onclick = async () => {
    if (!confirm('مسح النسخة المؤقتة من هذا الجهاز؟ تبقى تلاواتك في السحابة.')) return;
    player.pause();
    const keep = await cloud.localLegacy();
    // لا نمسح تلاوات قديمة لم تُنقل للسحابة بعد
    if (!keep.recs.length) await db.clear('blobs');
    else return toast('انقل التلاوات المحلية إلى السحابة أولاً قبل مسح الذاكرة المؤقتة', true);
    await db.clear('kv'); await saveSettings(); coverUrls.clear();
    toast('مُسحت الذاكرة المؤقتة'); refreshFromCloud();
  };
  renderLegacy();
  $('#keepOrig').onchange = (e) => { S.settings.keepOriginal = e.target.checked; saveSettings(); };
  $('#b2Setup') && ($('#b2Setup').onclick = async () => {
    const m = $('#b2Msg'); m.textContent = 'جارٍ التفعيل…';
    try { await cloud.b2Setup(); m.style.color = 'var(--green)'; m.textContent = 'تم — الرفع والتنزيل المباشر مفعّلان'; }
    catch (err) { m.style.color = 'var(--red)'; m.textContent = 'فشل: ' + err.message; }
  });
}

// ——— نقل التلاوات المحفوظة محلياً سابقاً إلى السحابة ———
async function renderLegacy() {
  const box = $('#legacyBox'); if (!box) return;
  const { recs, reciters } = await cloud.localLegacy();
  if (!recs.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="note warn" style="margin-top:14px">${icon('alert', 18)}<div><b>${arNum(recs.length)} تلاوة محفوظة على هذا الجهاز فقط</b> (من النسخة السابقة). انقلها إلى حسابك لتظهر على أجهزتك الأخرى.
    <div class="row" style="margin-top:8px"><button class="btn sm primary" id="migrate">${icon('upload', 16)} نقلها إلى السحابة</button></div><div class="upload-status" id="migStatus"></div></div></div>`;
  $('#migrate').onclick = async () => {
    const btn = $('#migrate'), st = $('#migStatus');
    btn.disabled = true;
    let ok = 0;
    for (const [i, old] of recs.entries()) {
      try {
        st.className = 'upload-status'; st.textContent = `(${arNum(i + 1)}/${arNum(recs.length)}) ${old.title}…`;
        const rName = reciters.find((r) => r.id === old.reciterId)?.name || 'قارئ غير معروف';
        const r = await ensureReciter(rName);
        const [orig, out, cover] = await Promise.all(['orig', 'out', 'cover'].map((k) => db.get('blobs', old.id + ':' + k)));
        if (!out) throw new Error('الملف الصوتي غير موجود محلياً');
        const { hasCover, ...rest } = old;
        const rec = { ...rest, reciterId: r.id, files: {} };
        await cloud.saveRecitationCloud(rec, { orig: orig ? new File([orig], old.fileName || 'orig.bin', { type: orig.type }) : null, out, cover: hasCover ? cover : null },
          (p) => (st.textContent = `(${arNum(i + 1)}/${arNum(recs.length)}) ${old.title} — ${Math.round(p * 100)}٪`));
        for (const k of ['orig', 'out', 'cover']) await db.del('blobs', old.id + ':' + k);
        await db.del('recitations', old.id);
        ok++;
      } catch (err) {
        st.className = 'upload-status err'; st.textContent = `توقّف النقل عند «${old.title}»: ${cloud.errText(err)}`;
        btn.disabled = false; await refreshFromCloud({ rerender: false }); return;
      }
    }
    for (const r of reciters) await db.del('reciters', r.id);
    toast(`نُقلت ${arNum(ok)} تلاوة إلى السحابة`);
    await refreshFromCloud({ rerender: false });
    renderLegacy();
  };
}

// ——— المظهر ———
function setTheme(t) {
  S.settings.theme = t; saveSettings();
  document.documentElement.dataset.theme = t;
  $('meta[name=theme-color]').content = t === 'light' ? '#f5f0e4' : '#08110e';
  $('#themeBtn').innerHTML = icon(t === 'light' ? 'moon' : 'sun', 20);
}

// ——— المشغّل المصغّر ———
function renderMini() {
  const mini = $('#mini');
  const rec = player.current;
  document.body.classList.toggle('has-player', !!rec);
  mini.classList.toggle('show', !!rec);
  if (!rec) return;
  if (mini.dataset.id !== rec.id) {
    mini.dataset.id = rec.id;
    const full = S.recs.find((r) => r.id === rec.id) || rec;
    mini.innerHTML = `
      <div class="mini-cover" id="miniCover">${coverHTML(full)}</div>
      <div class="mini-mid"><div class="mini-title">${esc(full.nickname ? full.nickname + ' — ' + full.title : full.title)}</div>
        <div class="mini-sub">${esc(reciterName(full.reciterId))} <span class="mono" id="miniTime"></span></div>
        <canvas class="wave sm" id="miniWave"></canvas></div>
      <div class="mini-ctl">
        <button class="icon-btn hide-sm" id="miniPrev" aria-label="السابق">${icon('next', 20)}</button>
        <button class="icon-btn hide-sm" id="miniBack" aria-label="رجوع">${icon('back10', 22)}</button>
        <button class="main" id="miniPlay" aria-label="تشغيل"></button>
        <button class="icon-btn hide-sm" id="miniFwd" aria-label="تقديم">${icon('fwd10', 22)}</button>
        <button class="icon-btn" id="miniNext" aria-label="التالي">${icon('prev', 20)}</button>
      </div>`;
    $('#miniCover').onclick = () => openModal(rec.id);
    $('#miniPlay').onclick = () => player.toggle();
    $('#miniPrev').onclick = () => player.prev();
    $('#miniNext').onclick = () => player.next();
    $('#miniBack').onclick = () => player.skip(-10);
    $('#miniFwd').onclick = () => player.skip(10);
    bindSeek($('#miniWave'), (p) => player.seek(p * player.duration));
  }
  const full = S.recs.find((r) => r.id === rec.id) || rec;
  $('#miniPlay').innerHTML = icon(player.playing ? 'pause' : 'play', 20);
  $('#miniTime').textContent = `· ${fmtTime(player.time)} / ${fmtTime(player.duration)}`;
  drawWave($('#miniWave'), full.peaks, player.duration ? player.time / player.duration : 0, { ...waveColors(), bar: 1.6, gap: 1.2 });
}
let lastPlaying = null, lastId = null;
player.addEventListener('change', () => {
  renderMini();
  modalState?.sync?.();
  const id = player.current?.id;
  if (player.playing !== lastPlaying || id !== lastId) {
    lastPlaying = player.playing; lastId = id;
    // تحديث حالة البطاقات وقائمة التشغيل
    $$('.card').forEach((c) => { const on = c.dataset.id === id; c.classList.toggle('playing', on); const fab = $('.play-fab', c); if (fab) fab.innerHTML = icon(on && player.playing ? 'pause' : 'play', 20); });
    $$('.pl-row').forEach((r) => { const on = r.dataset.id === id; r.classList.toggle('playing', on); const b = $('.round-btn', r); if (b) { b.classList.toggle('on', on && player.playing); b.innerHTML = icon(on && player.playing ? 'pause' : 'play', 18); } });
  }
});
window.addEventListener('resize', () => { renderMini(); modalState?.sync?.(); });
let loadToast = null;
player.addEventListener('loading', (e) => {
  if (e.detail) loadToast = setTimeout(() => toast('جارٍ تحميل التلاوة من السحابة…'), 500);
  else clearTimeout(loadToast);
});

// ——— البدء ———
(async function init() {
  $('#logo').innerHTML = LOGO;
  await loadSettings();
  setTheme(S.settings.theme || 'dark');
  $('#themeBtn').onclick = () => setTheme(S.settings.theme === 'light' ? 'dark' : 'light');
  view.innerHTML = `<div class="loading-screen">${icon('cloud', 28)}<span>جارٍ التحميل…</span></div>`;
  await loadQuran();
  try {
    await cloud.initCloud(async (u) => {
      player.pause(); S.recs = []; S.reciters = []; coverUrls.clear();
      if (u) { const c = await cloud.cachedLists(); if (c) applyLists(c); route(); await refreshFromCloud(); }
      else route();
    });
  } catch (err) { toast('تعذّر الاتصال بالسحابة: ' + cloud.errText(err), true); }
  if (cloud.user) {
    const c = await cloud.cachedLists();
    if (c) applyLists(c);
    route();
    refreshFromCloud();
  } else route();
  // تحديث تلقائي عند العودة للتبويب أو الاتصال بالإنترنت
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - S.sync.at > 15000) refreshFromCloud(); });
  window.addEventListener('online', () => refreshFromCloud());
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => reg.update()).catch(() => {});
    // عند نزول تحديث جديد: إعادة تحميل الصفحة مرة واحدة تلقائياً (إن لم تكن هناك معالجة جارية)
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloaded || (job && (job.status === 'running' || job.status === 'review' || job.status === 'saving'))) return;
      reloaded = true; location.reload();
    });
  }
})();
