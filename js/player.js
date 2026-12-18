// المشغّل العام: قائمة تشغيل، سرعة، تقديم/تأخير، موجة صوتية، وتحكم شاشة القفل
import { getFile } from './cloud.js';

class Player extends EventTarget {
  constructor() {
    super();
    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.audio.preservesPitch = true;
    this.queue = [];
    this.index = -1;
    this.rate = 1;
    this.url = null;
    ['timeupdate', 'play', 'pause', 'loadedmetadata', 'ratechange'].forEach((ev) => this.audio.addEventListener(ev, () => this.emit()));
    this.audio.addEventListener('ended', () => this.next(true));
    if ('mediaSession' in navigator) {
      const ms = navigator.mediaSession;
      ms.setActionHandler('play', () => this.play());
      ms.setActionHandler('pause', () => this.pause());
      ms.setActionHandler('nexttrack', () => this.next());
      ms.setActionHandler('previoustrack', () => this.prev());
      ms.setActionHandler('seekforward', () => this.skip(10));
      ms.setActionHandler('seekbackward', () => this.skip(-10));
      try { ms.setActionHandler('seekto', (d) => this.seek(d.seekTime)); } catch {}
    }
  }
  emit() { this.dispatchEvent(new Event('change')); }
  get current() { return this.queue[this.index] || null; }
  get playing() { return !this.audio.paused; }
  async load(rec, autoplay = true) {
    this.dispatchEvent(new CustomEvent('loading', { detail: true }));
    let blob;
    try { blob = await getFile(rec, 'out'); }
    finally { this.dispatchEvent(new CustomEvent('loading', { detail: false })); }
    if (!blob) throw new Error('الملف الصوتي غير موجود في السحابة');
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = URL.createObjectURL(blob);
    this.audio.src = this.url;
    this.audio.playbackRate = this.rate;
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: rec.title, artist: rec.reciterName || '', album: 'محراب — أرشيف التلاوات' });
    }
    this.emit();
    if (autoplay) await this.audio.play().catch(() => {});
  }
  async playQueue(list, start = 0) {
    this.queue = list.slice();
    this.index = start;
    await this.load(this.queue[start]);
  }
  async playOne(rec) {
    const i = this.queue.findIndex((r) => r.id === rec.id);
    if (i >= 0) { this.index = i; this.queue[i] = rec; }
    else { this.queue = [rec]; this.index = 0; }
    if (this.loadedId === rec.id && this.audio.src) { this.audio.play(); return; }
    this.loadedId = rec.id;
    await this.load(rec);
  }
  isCurrent(id) { return this.current?.id === id && !!this.audio.src; }
  toggle() { this.audio.paused ? this.play() : this.pause(); }
  play() { this.audio.play().catch(() => {}); }
  pause() { this.audio.pause(); }
  async next(auto = false) {
    if (this.index < this.queue.length - 1) { this.index++; this.loadedId = this.current.id; await this.load(this.current); }
    else if (auto) { this.pause(); this.seek(0); }
  }
  async prev() {
    if (this.audio.currentTime > 4 || this.index <= 0) { this.seek(0); return; }
    this.index--; this.loadedId = this.current.id; await this.load(this.current);
  }
  skip(s) { this.seek(this.audio.currentTime + s); }
  seek(t) { if (isFinite(this.audio.duration)) this.audio.currentTime = Math.max(0, Math.min(this.audio.duration - 0.05, t)); }
  setRate(r) { this.rate = r; this.audio.playbackRate = r; this.emit(); }
  stopIf(id) {
    if (this.current?.id !== id) return;
    this.pause(); this.audio.removeAttribute('src'); this.audio.load();
    this.queue = this.queue.filter((r) => r.id !== id); this.index = -1; this.loadedId = null; this.emit();
  }
  get time() { return this.audio.currentTime || 0; }
  get duration() { return isFinite(this.audio.duration) ? this.audio.duration : this.current?.duration || 0; }
}

export const player = new Player();

// رسم الموجة الصوتية مع التقدّم، وتمكين النقر/السحب للتنقل
export function drawWave(canvas, peaks, progress = 0, { gold = '#d9b76a', dim = 'rgba(233,228,216,.22)', bar = 2, gap = 1.4 } = {}) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const c = canvas.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);
  const n = Math.max(1, Math.floor(w / (bar + gap)));
  const mid = h / 2;
  // من اليمين إلى اليسار؟ الصوت زمني فنرسمه من اليسار لليمين كالمعتاد في المشغلات
  for (let i = 0; i < n; i++) {
    const p = peaks?.length ? peaks[Math.floor((i / n) * peaks.length)] : 0.15;
    const bh = Math.max(2, Math.pow(p, 0.8) * (h - 4));
    c.fillStyle = i / n <= progress ? gold : dim;
    const x = i * (bar + gap);
    roundRect(c, x, mid - bh / 2, bar, bh, bar / 2);
  }
}
function roundRect(c, x, y, w, h, r) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.fill();
}

export function bindSeek(canvas, onSeek) {
  let down = false;
  const pos = (e) => {
    const r = canvas.getBoundingClientRect();
    const x = (e.touches?.[0]?.clientX ?? e.clientX) - r.left;
    return Math.max(0, Math.min(1, x / r.width));
  };
  canvas.addEventListener('pointerdown', (e) => { down = true; canvas.setPointerCapture(e.pointerId); onSeek(pos(e)); });
  canvas.addEventListener('pointermove', (e) => { if (down) onSeek(pos(e)); });
  canvas.addEventListener('pointerup', () => (down = false));
}
