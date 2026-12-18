// الطبقة السحابية: Supabase (الحساب + قاعدة البيانات + تخزين الملفات)
// السحابة هي المصدر الوحيد للبيانات؛ IndexedDB يُستخدم كذاكرة مؤقتة للعرض السريع والملفات فقط
import './vendor/supabase.js'; // نسخة محلية من supabase-js 2.49.4 (UMD)
const { createClient } = self.supabase;
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { db } from './db.js';

const BUCKET = 'recitations';
let sb = null;
let URL_ = '', KEY_ = '';
export let user = null;

export function getConfig() {
  let url = SUPABASE_URL, key = SUPABASE_ANON_KEY;
  try {
    url ||= localStorage.getItem('mihrab.sbUrl') || '';
    key ||= localStorage.getItem('mihrab.sbKey') || '';
  } catch {}
  return { url: url.trim().replace(/\/+$/, ''), key: key.trim() };
}
export function setConfig(url, key) {
  localStorage.setItem('mihrab.sbUrl', url.trim());
  localStorage.setItem('mihrab.sbKey', key.trim());
}
export const isConfigured = () => { const c = getConfig(); return !!(c.url && c.key); };
export const configLocked = () => !!(SUPABASE_URL && SUPABASE_ANON_KEY);

export async function initCloud(onAuthChange) {
  const { url, key } = getConfig();
  if (!url || !key) return null;
  URL_ = url; KEY_ = key;
  sb = createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  const { data } = await sb.auth.getSession();
  user = data.session?.user || null;
  sb.auth.onAuthStateChange((_ev, session) => {
    const prev = user?.id;
    user = session?.user || null;
    if (prev !== user?.id) onAuthChange?.(user);
  });
  return user;
}

// رسائل خطأ واضحة بالعربية
export function errText(err) {
  const m = String(err?.message || err || '');
  if (/Invalid login credentials/i.test(m)) return 'البريد أو كلمة المرور غير صحيحة';
  if (/Email not confirmed/i.test(m)) return 'لم يُؤكَّد البريد بعد — افتح رسالة التأكيد في بريدك';
  if (/already registered/i.test(m)) return 'هذا البريد مسجّل مسبقاً — سجّل الدخول';
  if (/Password should be/i.test(m)) return 'كلمة المرور قصيرة (٦ أحرف على الأقل)';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'تعذّر الاتصال بالخادم — تحقّق من الإنترنت';
  if (/exceeded the maximum allowed size|Payload too large|413/i.test(m)) return 'حجم الملف أكبر من الحد المسموح في التخزين السحابي';
  if (/relation .* does not exist|schema cache/i.test(m)) return 'قاعدة البيانات غير مهيّأة — شغّل ملف supabase/schema.sql في مشروعك';
  if (/Bucket not found/i.test(m)) return 'مخزن الملفات غير موجود — شغّل ملف supabase/schema.sql';
  if (/row-level security|violates/i.test(m)) return 'رُفضت العملية بسبب صلاحيات الوصول (RLS)';
  if (/JWT|token/i.test(m)) return 'انتهت الجلسة — سجّل الدخول من جديد';
  return m || 'خطأ غير معروف';
}
const must = ({ data, error }) => { if (error) throw new Error(errText(error)); return data; };

// ——— الحساب ———
export const signIn = async (email, password) => must(await sb.auth.signInWithPassword({ email, password }));
export async function signUp(email, password) {
  const d = must(await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } }));
  return { needsConfirm: !d.session };
}
export const signOut = async () => { await sb.auth.signOut(); user = null; };

// ——— البيانات ———
const cacheKey = () => 'cache:' + (user?.id || 'anon');
export async function cachedLists() {
  try { return (await db.get('kv', cacheKey())) || null; } catch { return null; }
}
async function writeCache(lists) { try { await db.put('kv', lists, cacheKey()); } catch {} }

const rowToRec = (r) => ({ ...r.data, id: r.id, reciterId: r.reciter_id, createdAt: r.created_at, updatedAt: r.updated_at });
const recToRow = (rec) => {
  const { id, reciterId, createdAt, reciterName, updatedAt, ...data } = rec;
  return { id, reciter_id: reciterId, created_at: createdAt, data, updated_at: new Date().toISOString() };
};

export async function fetchAll() {
  const [rs, recs] = await Promise.all([
    sb.from('reciters').select('id,name,created_at,photo').order('name'),
    sb.from('recitations').select('id,reciter_id,data,created_at,updated_at'),
  ]);
  const lists = {
    reciters: must(rs).map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at, photo: r.photo || null })),
    recs: must(recs).map(rowToRec),
  };
  writeCache(lists);
  return lists;
}
export async function upsertReciter(r) {
  must(await sb.from('reciters').upsert({ id: r.id, name: r.name, created_at: r.createdAt, photo: r.photo || null }));
}
export async function deleteReciter(id) { must(await sb.from('reciters').delete().eq('id', id)); }
export async function saveRecMeta(rec) {
  must(await sb.from('recitations').upsert(recToRow(rec)));
}

// ——— Backblaze B2 عبر دالة التوقيع (Edge Function) ———
let B2 = null;
async function fn(body) {
  const tk = await token();
  let r;
  try {
    r = await fetch(`${URL_}/functions/v1/b2`, { method: 'POST', headers: { Authorization: 'Bearer ' + tk, apikey: KEY_, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw new Error('تعذّر الاتصال بدالة التخزين — تحقّق من الإنترنت'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || (j.detail ? `B2: ${j.detail}` : `خطأ في دالة التخزين (HTTP ${r.status})`));
  return j;
}
export async function checkB2() { try { B2 = await fn({ op: 'status' }); } catch { B2 = null; } return B2; }
export const b2Info = () => B2;
export const storageMode = () => (B2?.configured ? 'b2' : 'supabase');
export const b2Setup = () => fn({ op: 'setup' });

function xhrUpload(method, url, blob, headers, onProgress, corsHint) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(method, url);
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) return resolve();
      let msg = x.responseText;
      try { const j = JSON.parse(x.responseText); msg = j.message || j.error || msg; } catch {}
      const code = msg.match?.(/<Code>([^<]+)<\/Code>/)?.[1];
      const m2 = msg.match?.(/<Message>([^<]+)<\/Message>/)?.[1];
      if (code) msg = `${code}${m2 ? ': ' + m2 : ''}`;
      if (x.status === 413) msg = 'Payload too large';
      reject(new Error(errText(msg) + ` (HTTP ${x.status})`));
    };
    x.onerror = () => {
      const e = new Error(corsHint && navigator.onLine ? 'رفض خادم التخزين الرفع من المتصفح (إعدادات CORS)' : 'تعذّر الاتصال بالخادم أثناء رفع الملف — تحقّق من الإنترنت');
      e.cors = !!(corsHint && navigator.onLine);
      reject(e);
    };
    x.send(blob);
  });
}

// ——— الملفات (رفع مع نسبة تقدّم) ———
const extOf = (name = '', type = '') => (name.match(/\.([a-z0-9]{2,5})$/i)?.[1] || type.split('/')[1] || 'bin').toLowerCase();
export const filePath = (recId, kind, ext) => `${user.id}/${recId}/${kind}.${ext}`;

async function token() {
  const { data } = await sb.auth.getSession();
  if (!data.session) throw new Error('انتهت الجلسة — سجّل الدخول من جديد');
  return data.session.access_token;
}

export async function uploadFile(path, blob, onProgress, store = storageMode()) {
  if (store === 'b2') {
    const { url } = await fn({ op: 'put', path });
    try {
      return await xhrUpload('PUT', url, blob, { 'Content-Type': blob.type || 'application/octet-stream' }, onProgress, true);
    } catch (err) {
      if (!err.cors) throw err;
      // تفعيل CORS تلقائياً ثم إعادة المحاولة مرة واحدة
      try { await fn({ op: 'setup' }); }
      catch (e2) { throw new Error('تعذّر تفعيل الرفع المباشر على Backblaze: ' + e2.message); }
      await new Promise((r) => setTimeout(r, 1500));
      const { url: u2 } = await fn({ op: 'put', path });
      return xhrUpload('PUT', u2, blob, { 'Content-Type': blob.type || 'application/octet-stream' }, onProgress, true);
    }
  }
  const tk = await token();
  await new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', `${URL_}/storage/v1/object/${BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`);
    x.setRequestHeader('Authorization', 'Bearer ' + tk);
    x.setRequestHeader('apikey', KEY_);
    x.setRequestHeader('x-upsert', 'true');
    x.setRequestHeader('Content-Type', blob.type || 'application/octet-stream');
    x.setRequestHeader('cache-control', '3600');
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) return resolve();
      let msg = x.responseText;
      try { const j = JSON.parse(x.responseText); msg = j.message || j.error || msg; } catch {}
      if (x.status === 413) msg = 'Payload too large';
      reject(new Error(errText(msg) + ` (HTTP ${x.status})`));
    };
    x.onerror = () => reject(new Error('تعذّر الاتصال بالخادم أثناء رفع الملف — تحقّق من الإنترنت'));
    x.send(blob);
  });
}

// حفظ تلاوة كاملة: رفع الملفات أولاً ثم السجل — لا يُعدّ محفوظاً إلا بعد نجاح الكل
export async function saveRecitationCloud(rec, files = {}, onProgress) {
  const jobs = Object.entries(files).filter(([, b]) => b);
  const total = jobs.reduce((a, [, b]) => a + b.size, 0) || 1;
  let done = 0;
  rec.files ||= {};
  for (const [kind, blob] of jobs) {
    const ext = kind === 'out' ? 'mp3' : kind === 'cover' ? 'jpg' : extOf(blob.name, blob.type);
    const path = filePath(rec.id, kind, ext);
    const store = storageMode();
    const old = rec.files[kind];
    await uploadFile(path, blob, (p) => onProgress?.((done + p * blob.size) / total, kind), store);
    done += blob.size;
    const v = Date.now();
    rec.files[kind] = { path, v, size: blob.size, type: blob.type || '', store };
    // إن تغيّر مكان التخزين نحذف النسخة القديمة لاحقاً
    if (old && (old.store || 'supabase') !== store) removeFile(old).catch(() => {});
    await cachePut(path, v, blob);
  }
  await saveRecMeta(rec);
  return rec;
}

export async function removeFile(f) {
  if (!f?.path) return;
  if (f.store === 'b2') await fn({ op: 'delete', paths: [f.path] });
  else must(await sb.storage.from(BUCKET).remove([f.path]));
}
export async function deleteRecitationCloud(rec) {
  const files = Object.values(rec.files || {}).filter(Boolean);
  const paths = files.map((f) => f.path);
  const b2 = files.filter((f) => f.store === 'b2').map((f) => f.path);
  const sbp = files.filter((f) => f.store !== 'b2').map((f) => f.path);
  if (b2.length) await fn({ op: 'delete', paths: b2 });
  if (sbp.length) must(await sb.storage.from(BUCKET).remove(sbp));
  must(await sb.from('recitations').delete().eq('id', rec.id));
  for (const p of paths) try { await db.del('blobs', 'c:' + p); } catch {}
}

// تنزيل ملف مع ذاكرة مؤقتة مرتبطة بالإصدار (تتجدد تلقائياً عند تغيّر الملف)
async function cachePut(path, v, blob) { try { await db.put('blobs', { v, blob }, 'c:' + path); } catch {} }
export async function getFile(rec, kind) {
  const f = rec.files?.[kind];
  if (!f) return null;
  try {
    const c = await db.get('blobs', 'c:' + f.path);
    if (c && c.v === f.v) return c.blob;
  } catch {}
  let r;
  try {
    if (f.store === 'b2') {
      const { url } = await fn({ op: 'get', path: f.path });
      r = await fetch(url);
    } else {
      const tk = await token();
      r = await fetch(`${URL_}/storage/v1/object/authenticated/${BUCKET}/${f.path.split('/').map(encodeURIComponent).join('/')}`, {
        headers: { Authorization: 'Bearer ' + tk, apikey: KEY_ },
      });
    }
  } catch (err) {
    if (err.message?.startsWith('تعذّر') || err.message?.includes('B2')) throw err;
    throw new Error(f.store === 'b2' ? 'رفض خادم التخزين التنزيل — من الإعدادات اضغط «تفعيل الرفع المباشر»' : 'تعذّر الاتصال بالخادم — تحقّق من الإنترنت');
  }
  if (!r.ok) throw new Error(`تعذّر تنزيل الملف من السحابة (HTTP ${r.status})`);
  const blob = await r.blob();
  // لا نخزّن الأصل مؤقتاً لتوفير المساحة، فقط التلاوة المعالجة والغلاف
  if (kind !== 'orig') await cachePut(f.path, f.v, blob);
  return blob;
}

// صورة القارئ: تُرفع إلى مجلد المستخدم ويُحفظ مسارها في سجل القارئ
export async function saveReciterPhoto(r, blob) {
  const path = `${user.id}/reciters/${r.id}/photo.jpg`;
  const store = storageMode();
  await uploadFile(path, blob, null, store);
  const photo = { path, v: Date.now(), store, type: 'image/jpeg', size: blob.size };
  await upsertReciter({ ...r, photo });
  await cachePut(path, photo.v, blob);
  return photo;
}
export const getReciterPhoto = (r) => (r.photo ? getFile({ files: { photo: r.photo } }, 'photo') : null);

// ——— نقل البيانات المحلية القديمة إلى السحابة ———
export async function localLegacy() {
  try {
    const recs = await db.all('recitations');
    const reciters = await db.all('reciters');
    return { recs, reciters };
  } catch { return { recs: [], reciters: [] }; }
}
