// تخزين واجهة التطبيق للعمل دون اتصال
const CACHE = 'mihrab-v12';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/audio.js', 'js/engine.js', 'js/quran.js', 'js/db.js', 'js/player.js',
  'js/icons.js', 'js/cover.js', 'js/asr-worker.js', 'js/mp3-worker.js', 'js/vendor/lamejs.js', 'js/vendor/supabase.js', 'js/cloud.js', 'js/config.js', 'js/export.js', 'js/poster.js', 'js/editor.js', 'data/quran.json', 'assets/icon.svg', 'manifest.webmanifest'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // الشبكة أولاً ثم النسخة المخزنة، ليبقى التطبيق محدَّثاً
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
