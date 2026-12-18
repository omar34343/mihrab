// التخزين المحلي (IndexedDB): القرّاء، التلاوات، والملفات الصوتية
const DB_NAME = 'mihrab';
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('reciters', { keyPath: 'id' });
      const rec = db.createObjectStore('recitations', { keyPath: 'id' });
      rec.createIndex('reciterId', 'reciterId');
      db.createObjectStore('blobs');
      db.createObjectStore('kv');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbp;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then((r) => (result = r));
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const db = {
  async all(store) { return tx(store, 'readonly', (s) => req(s.getAll())); },
  async get(store, key) { return tx(store, 'readonly', (s) => req(s.get(key))); },
  async put(store, val, key) { return tx(store, 'readwrite', (s) => req(key === undefined ? s.put(val) : s.put(val, key))); },
  async del(store, key) { return tx(store, 'readwrite', (s) => req(s.delete(key))); },
  async clear(store) { return tx(store, 'readwrite', (s) => req(s.clear())); },
};

export async function saveRecitation(rec, { orig, out } = {}) {
  rec.updatedAt = Date.now();
  if (orig) await db.put('blobs', orig, rec.id + ':orig');
  if (out) await db.put('blobs', out, rec.id + ':out');
  await db.put('recitations', rec);
  return rec;
}
export async function deleteRecitation(id) {
  await db.del('blobs', id + ':orig');
  await db.del('blobs', id + ':out');
  await db.del('blobs', id + ':cover');
  await db.del('recitations', id);
}
export const getBlob = (key) => db.get('blobs', key);

export async function getSetting(key, def) {
  const v = await db.get('kv', key);
  return v === undefined ? def : v;
}
export const setSetting = (key, v) => db.put('kv', v, key);

export async function storageInfo() {
  try {
    const e = await navigator.storage.estimate();
    const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    return { used: e.usage || 0, quota: e.quota || 0, persisted };
  } catch { return { used: 0, quota: 0, persisted: false }; }
}
export async function requestPersist() {
  try { return await navigator.storage.persist(); } catch { return false; }
}
