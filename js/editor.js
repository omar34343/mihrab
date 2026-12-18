// القص اليدوي على الموجة الصوتية: تحديد بالسحب، حذف المحدد أو إبقاؤه فقط، استماع، تكبير، وتراجع
// التعديل غير متلف حتى الحفظ: نحتفظ بقائمة المقاطع المُبقاة على الملف الأصلي ونعرضها متصلة
import { icon } from './icons.js';
import { fmtTime, WORK_RATE } from './audio.js';

const PPS = 100; // دقة الموجة: قيمة لكل 10 ملّي ثانية

export function mountEditor(root, { src, onSave, onCancel }) {
  // src: Float32Array للتلاوة الحالية (24kHz)
  const dur = src.length / WORK_RATE;
  // ذروات دقيقة للملف كاملاً
  const nP = Math.ceil(dur * PPS), step = WORK_RATE / PPS;
  const fine = new Float32Array(nP);
  let mx = 0;
  for (let i = 0; i < nP; i++) {
    let m = 0; const a = Math.floor(i * step), b = Math.min(src.length, Math.floor((i + 1) * step));
    for (let k = a; k < b; k += 3) { const v = Math.abs(src[k]); if (v > m) m = v; }
    fine[i] = m; if (m > mx) mx = m;
  }
  for (let i = 0; i < nP; i++) fine[i] /= mx || 1;

  let kept = [[0, dur]];
  const history = [];
  let sel = null;            // [بداية، نهاية] على الخط الزمني المعروض
  let head = 0;              // موضع التشغيل على الخط المعروض
  let zoom = 1;
  let ctx = null, playing = null;

  const total = () => kept.reduce((a, [x, y]) => a + (y - x), 0);
  const toSrc = (t) => { let c = 0; for (const [a, b] of kept) { if (t <= c + (b - a)) return a + (t - c); c += b - a; } return kept.length ? kept[kept.length - 1][1] : 0; };
  // حذف نطاق معروض [t0,t1] من قائمة المُبقى
  function cutDisplay(t0, t1) {
    const out = []; let c = 0;
    for (const [a, b] of kept) {
      const len = b - a, s0 = c, s1 = c + len;
      if (t1 <= s0 || t0 >= s1) out.push([a, b]);
      else {
        if (t0 > s0) out.push([a, a + (t0 - s0)]);
        if (t1 < s1) out.push([a + (t1 - s0), b]);
      }
      c += len;
    }
    return out.filter(([a, b]) => b - a > 0.01);
  }

  root.innerHTML = `
    <div class="ed-toolbar">
      <button class="btn sm" data-a="play">${icon('play', 16)} <span>تشغيل</span></button>
      <button class="btn sm" data-a="playSel" disabled>${icon('play', 16)} استماع للمحدد</button>
      <span class="ed-sep"></span>
      <button class="btn sm danger" data-a="cut" disabled>${icon('scissors', 16)} حذف المحدد</button>
      <button class="btn sm" data-a="keep" disabled>${icon('check', 16)} إبقاء المحدد فقط</button>
      <button class="btn sm" data-a="undo" disabled>${icon('restore', 16)} تراجع</button>
      <span class="ed-sep"></span>
      <button class="icon-btn" data-a="zin" title="تكبير">${icon('plus', 18)}</button>
      <button class="icon-btn" data-a="zout" title="تصغير"><svg class="ic" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M5 12h14"/></svg></button>
      <span class="muted mono ed-zoom">١×</span>
    </div>
    <div class="ed-scroll"><canvas class="ed-wave"></canvas></div>
    <div class="ed-info">
      <span>المحدد: <input class="input ed-num" data-f="s0" inputmode="decimal"> ← <input class="input ed-num" data-f="s1" inputmode="decimal"> ث</span>
      <span class="muted mono ed-len"></span>
    </div>
    <p class="muted ed-help">اسحب على الموجة لتحديد جزء، أو اضغط في أي موضع للاستماع منه. يمكنك تعديل بداية ونهاية التحديد بالثواني بدقة. لا يُحفظ شيء حتى تضغط «حفظ القص».</p>
    <div class="row"><button class="btn primary" data-a="save" disabled>${icon('check', 18)} حفظ القص</button>
      <button class="btn" data-a="reset" disabled>إلغاء كل التعديلات</button>
      <div class="bar hidden ed-bar" style="flex:1"><i></i></div></div>
    <div class="upload-status ed-status"></div>`;
  const $ = (s) => root.querySelector(s);
  const canvas = $('.ed-wave'), scroll = $('.ed-scroll');

  function draw() {
    const T = total();
    const w = Math.max(scroll.clientWidth, Math.round(scroll.clientWidth * zoom)), h = 130;
    const dpr = window.devicePixelRatio || 1;
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const c = canvas.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    const light = document.documentElement.dataset.theme === 'light';
    // التحديد
    if (sel) { c.fillStyle = 'rgba(216,181,106,.18)'; c.fillRect((sel[0] / T) * w, 0, ((sel[1] - sel[0]) / T) * w, h); }
    // الموجة
    const mid = h / 2;
    for (let x = 0; x < w; x += 2) {
      const t0 = (x / w) * T, t1 = ((x + 2) / w) * T;
      const a = Math.floor(toSrc(t0) * PPS), b = Math.max(a + 1, Math.ceil(toSrc(t1) * PPS));
      let m = 0; for (let i = a; i < b && i < nP; i++) if (fine[i] > m) m = fine[i];
      const bh = Math.max(1.5, Math.pow(m, 0.75) * (h - 10));
      const inSel = sel && t0 >= sel[0] && t1 <= sel[1] + 1e-6;
      c.fillStyle = inSel ? '#f0d595' : light ? 'rgba(40,32,18,.45)' : 'rgba(233,228,216,.5)';
      c.fillRect(x, mid - bh / 2, 1.4, bh);
    }
    // حدود القص السابقة (نقاط الوصل)
    c.fillStyle = '#d9775f';
    let acc = 0;
    for (let k = 0; k < kept.length - 1; k++) { acc += kept[k][1] - kept[k][0]; c.fillRect((acc / T) * w - 1, 0, 2, h); }
    // رأس التشغيل
    c.fillStyle = '#3fa37b'; c.fillRect((head / T) * w - 1, 0, 2, h);
    // التوقيتات
    $('.ed-len').textContent = `المدة: ${fmtTime(T)}${kept.length > 1 || kept[0][0] > 0 || kept[0][1] < dur ? ` (كانت ${fmtTime(dur)})` : ''}`;
    const has = !!sel && sel[1] - sel[0] > 0.05;
    for (const a of ['cut', 'keep', 'playSel']) $(`[data-a=${a}]`).disabled = !has;
    $('[data-a=undo]').disabled = !history.length;
    const changed = history.length > 0;
    $('[data-a=save]').disabled = !changed; $('[data-a=reset]').disabled = !changed;
    if (document.activeElement?.dataset.f !== 's0') $('[data-f=s0]').value = sel ? sel[0].toFixed(2) : '';
    if (document.activeElement?.dataset.f !== 's1') $('[data-f=s1]').value = sel ? sel[1].toFixed(2) : '';
  }

  // التفاعل: سحب للتحديد، نقرة للتشغيل من الموضع
  let down = null;
  const posT = (e) => { const r = canvas.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * total(); };
  canvas.addEventListener('pointerdown', (e) => { down = { t: posT(e), x: e.clientX }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (!down) return;
    if (Math.abs(e.clientX - down.x) < 4) return;
    const t = posT(e); sel = [Math.min(down.t, t), Math.max(down.t, t)]; draw();
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!down) return;
    if (Math.abs(e.clientX - down.x) < 4) { head = down.t; sel = null; draw(); play(head); }
    down = null;
  });

  function stop() {
    if (playing) { playing.nodes.forEach((n) => { try { n.stop(); } catch {} }); cancelAnimationFrame(playing.raf); playing = null; }
    $('[data-a=play]').innerHTML = `${icon('play', 16)} <span>تشغيل</span>`;
  }
  function play(from, to = total()) {
    stop();
    ctx ||= new AudioContext();
    const start = ctx.currentTime + 0.05;
    const nodes = []; let c = 0, at = start;
    for (const [a, b] of kept) {
      const s0 = c, s1 = c + (b - a); c = s1;
      if (s1 <= from || s0 >= to) continue;
      const ss = a + Math.max(0, from - s0), se = a + Math.min(b - a, to - s0);
      const i0 = Math.floor(ss * WORK_RATE), i1 = Math.floor(se * WORK_RATE);
      if (i1 - i0 < 10) continue;
      const buf = ctx.createBuffer(1, i1 - i0, WORK_RATE);
      buf.copyToChannel(src.subarray(i0, i1), 0);
      const n = ctx.createBufferSource(); n.buffer = buf; n.connect(ctx.destination); n.start(at); at += (i1 - i0) / WORK_RATE;
      nodes.push(n);
    }
    if (!nodes.length) return;
    const t0 = ctx.currentTime, h0 = from, endAt = at;
    const tick = () => {
      if (!playing) return;
      head = Math.min(to, h0 + (ctx.currentTime - t0));
      draw();
      // تمرير تلقائي مع رأس التشغيل
      const x = (head / total()) * canvas.clientWidth;
      if (x < scroll.scrollLeft * -1 || zoom > 1) { /* RTL: نترك التمرير للمستخدم */ }
      if (ctx.currentTime >= endAt) { stop(); return; }
      playing.raf = requestAnimationFrame(tick);
    };
    playing = { nodes, raf: requestAnimationFrame(tick) };
    $('[data-a=play]').innerHTML = `${icon('pause', 16)} <span>إيقاف</span>`;
  }

  const push = () => history.push(kept.map((r) => r.slice()));
  root.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
    if (a === 'play') { playing ? stop() : play(head >= total() - 0.05 ? 0 : head); }
    else if (a === 'playSel' && sel) play(sel[0], sel[1]);
    else if (a === 'cut' && sel) { stop(); push(); kept = cutDisplay(sel[0], sel[1]); head = Math.min(sel[0], total()); sel = null; draw(); }
    else if (a === 'keep' && sel) {
      stop(); push(); const T = total();
      kept = cutDisplay(sel[1], T); kept = cutDisplay(0, sel[0]); // الترتيب مهم: نهاية ثم بداية
      head = 0; sel = null; draw();
    }
    else if (a === 'undo' && history.length) { stop(); kept = history.pop(); sel = null; head = Math.min(head, total()); draw(); }
    else if (a === 'reset') { stop(); kept = [[0, dur]]; history.length = 0; sel = null; head = 0; draw(); }
    else if (a === 'zin') { zoom = Math.min(32, zoom * 2); $('.ed-zoom').textContent = zoom.toLocaleString('ar-SA') + '×'; draw(); }
    else if (a === 'zout') { zoom = Math.max(1, zoom / 2); $('.ed-zoom').textContent = zoom.toLocaleString('ar-SA') + '×'; draw(); }
    else if (a === 'save') {
      stop();
      const btn = $('[data-a=save]'), bar = $('.ed-bar'), st = $('.ed-status');
      btn.disabled = true; bar.classList.remove('hidden'); st.className = 'upload-status ed-status'; st.textContent = '';
      try {
        await onSave(buildOutput(), kept.map((r) => r.slice()), (p, t) => { bar.firstElementChild.style.width = Math.round(p * 100) + '%'; st.textContent = t; });
        st.innerHTML = `${icon('check', 16)} حُفظ القص في السحابة`;
        history.length = 0; draw();
      } catch (err) {
        console.error(err);
        st.className = 'upload-status err ed-status'; st.textContent = 'لم يُحفظ القص: ' + (err.message || err);
        btn.disabled = false;
      }
      bar.classList.add('hidden');
    }
  });
  root.addEventListener('change', (e) => {
    const f = e.target.dataset.f; if (!f) return;
    const T = total();
    let s0 = parseFloat($('[data-f=s0]').value.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    let s1 = parseFloat($('[data-f=s1]').value.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    if (!isFinite(s0)) s0 = 0; if (!isFinite(s1)) s1 = T;
    s0 = Math.max(0, Math.min(T, s0)); s1 = Math.max(s0, Math.min(T, s1));
    sel = [s0, s1]; draw();
  });

  // بناء الصوت النهائي مع انتقال ناعم عند كل وصل
  function buildOutput() {
    const xf = Math.round(WORK_RATE * 0.015);
    const parts = kept.map(([a, b]) => [Math.floor(a * WORK_RATE), Math.min(src.length, Math.floor(b * WORK_RATE))]);
    const len = parts.reduce((s, [a, b]) => s + (b - a), 0) - xf * Math.max(0, parts.length - 1);
    const out = new Float32Array(Math.max(0, len));
    let w = 0;
    parts.forEach(([a, b], k) => {
      const fi = k > 0 ? xf : 0, st = w - fi;
      for (let i = 0; i < b - a; i++) {
        const v = src[a + i];
        if (i < fi) { const t = i / fi; out[st + i] = out[st + i] * Math.cos(t * Math.PI / 2) + v * Math.sin(t * Math.PI / 2); }
        else if (st + i < out.length) out[st + i] = v;
      }
      w = st + (b - a);
    });
    return out;
  }

  const ro = new ResizeObserver(() => draw()); ro.observe(scroll);
  draw();
  return { destroy() { stop(); ro.disconnect(); ctx?.close(); } };
}

// تحويل أزمنة المقاطع بعد القص اليدوي (القائمة المُبقاة على الخط الزمني السابق، مع الانتقالات)
export function remapTimes(kept, t) {
  const xf = 0.015; let c = 0;
  for (let k = 0; k < kept.length; k++) {
    const [a, b] = kept[k];
    if (t >= a && t <= b) return c + (t - a);
    c += (b - a) - (k < kept.length - 1 ? xf : 0);
  }
  return null; // داخل جزء محذوف
}
