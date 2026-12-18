// غلاف «ملصق فاخر»: خلفية كحلية، زخارف ذهبية في الزوايا، اسم السورة مذهّب، وإطار محرابي لصورة القارئ
// النصوص والصورة قابلة للاستبدال؛ يعمل بمقاس مربع (للبطاقات) أو 4:5 (للتنزيل)

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function star(cx, cy, r, inner = 0.62, n = 8) {
  const pts = [];
  for (let k = 0; k < n * 2; k++) {
    const a = (Math.PI / n) * k - Math.PI / 2;
    const rr = k % 2 ? r * inner : r;
    pts.push(`${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(' ');
}

// زخرفة زاوية: نجمة ثمانية متداخلة مع أقواس وخطوط
function corner(x, y, sx, sy, id) {
  const g = `url(#${id}gold)`;
  return `<g transform="translate(${x} ${y}) scale(${sx} ${sy})" fill="none" stroke="${g}">
    <polygon points="${star(0, 0, 120, 0.7)}" stroke-width="1.6" opacity=".55"/>
    <polygon points="${star(0, 0, 86, 0.6)}" stroke-width="1.2" opacity=".45"/>
    <circle r="48" stroke-width="1" opacity=".4"/>
    <polygon points="${star(0, 0, 34, 0.55)}" fill="${g}" fill-opacity=".25" stroke-width="1"/>
    <path d="M140 0 H260 M0 140 V260" stroke-width="1.4" opacity=".5"/>
    <path d="M160 14 H230 M14 160 V230" stroke-width="1" opacity=".35"/>
    <circle cx="270" cy="0" r="4" fill="${g}" opacity=".6"/><circle cx="0" cy="270" r="4" fill="${g}" opacity=".6"/>
  </g>`;
}

export function posterSVG({ title = 'سورة النجم', reciter = '', photo = null, square = false, fontCss = '' } = {}) {
  const W = 1080, H = square ? 1080 : 1350;
  const id = 'p' + Math.random().toString(36).slice(2, 7);
  const cx = W / 2;
  // تخطيط حسب المقاس
  const titleY = square ? 255 : 330;
  const archTop = square ? 430 : 560, archBot = square ? 900 : 1120, archHalf = square ? 190 : 235;
  const nameY = archBot + (square ? 70 : 90);
  // تقسيم «سورة» عن اسمها إن وُجدت لتصغيرها قليلاً
  const m = /^سورة\s+(.+)$/.exec(title.trim());
  const lead = m ? 'سورة' : '', main = m ? m[1] : title.trim();
  const mainSize = main.length > 9 ? (square ? 110 : 130) : main.length > 6 ? (square ? 140 : 165) : (square ? 168 : 196);
  // قوس محرابي مدبّب
  const L = archHalf, ys = archTop + L * 0.95;
  const arch = `M${cx - L},${archBot} L${cx - L},${ys} C${cx - L},${ys - L * 0.62} ${cx - L * 0.32},${archTop + L * 0.12} ${cx},${archTop} C${cx + L * 0.32},${archTop + L * 0.12} ${cx + L},${ys - L * 0.62} ${cx + L},${ys} L${cx + L},${archBot} Z`;
  const L2 = L + 22, ys2 = ys - 4, top2 = archTop - 30;
  const arch2 = `M${cx - L2},${archBot + 18} L${cx - L2},${ys2} C${cx - L2},${ys2 - L2 * 0.62} ${cx - L2 * 0.32},${top2 + L2 * 0.12} ${cx},${top2} C${cx + L2 * 0.32},${top2 + L2 * 0.12} ${cx + L2},${ys2 - L2 * 0.62} ${cx + L2},${ys2} L${cx + L2},${archBot + 18}`;
  const placeholder = `<g opacity=".55">
      <circle cx="${cx}" cy="${archTop + (archBot - archTop) * 0.42}" r="${L * 0.34}" fill="url(#${id}gold)" fill-opacity=".18" stroke="url(#${id}gold)" stroke-width="2"/>
      <path d="M${cx - L * 0.78},${archBot} C${cx - L * 0.7},${archBot - (archBot - archTop) * 0.3} ${cx + L * 0.7},${archBot - (archBot - archTop) * 0.3} ${cx + L * 0.78},${archBot}" fill="url(#${id}gold)" fill-opacity=".14" stroke="url(#${id}gold)" stroke-width="2"/>
      <text x="${cx}" y="${archTop + (archBot - archTop) * 0.74}" text-anchor="middle" font-family="'IBM Plex Sans Arabic',sans-serif" font-size="30" fill="#e9cf8e" opacity=".8">صورة القارئ</text>
    </g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" role="img" aria-label="${esc(title)}">
<defs>
  ${fontCss ? `<style>${fontCss}</style>` : ''}
  <radialGradient id="${id}bg" cx="50%" cy="34%" r="80%"><stop offset="0" stop-color="#16244a"/><stop offset=".55" stop-color="#0b1532"/><stop offset="1" stop-color="#050a1c"/></radialGradient>
  <linearGradient id="${id}gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fbeab4"/><stop offset=".45" stop-color="#e2b85c"/><stop offset=".75" stop-color="#b98a35"/><stop offset="1" stop-color="#f1d38a"/></linearGradient>
  <linearGradient id="${id}goldH" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#b98a35" stop-opacity="0"/><stop offset=".5" stop-color="#f3d58e"/><stop offset="1" stop-color="#b98a35" stop-opacity="0"/></linearGradient>
  <filter id="${id}glow" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="14" result="b"/><feColorMatrix in="b" values="1 0 0 0 0.35  0 .8 0 0 0.25  0 0 .3 0 0  0 0 0 .75 0"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  <filter id="${id}grain"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 .95  0 0 0 0 .8  0 0 0 0 .5  0 0 0 .05 0"/></filter>
  <radialGradient id="${id}halo" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#e2b85c" stop-opacity=".22"/><stop offset="1" stop-color="#e2b85c" stop-opacity="0"/></radialGradient>
  <clipPath id="${id}clip"><path d="${arch}"/></clipPath>
  <pattern id="${id}tile" width="120" height="120" patternUnits="userSpaceOnUse"><polygon points="${star(60, 60, 34, 0.62)}" fill="none" stroke="#d8b56a" stroke-opacity=".05" stroke-width="1"/><rect x="42" y="42" width="36" height="36" transform="rotate(45 60 60)" fill="none" stroke="#d8b56a" stroke-opacity=".035"/></pattern>
</defs>
<rect width="${W}" height="${H}" fill="url(#${id}bg)"/>
<rect width="${W}" height="${H}" fill="url(#${id}tile)"/>
<rect width="${W}" height="${H}" filter="url(#${id}grain)"/>
<rect x="34" y="34" width="${W - 68}" height="${H - 68}" rx="6" fill="none" stroke="url(#${id}gold)" stroke-width="2" opacity=".7"/>
<rect x="48" y="48" width="${W - 96}" height="${H - 96}" rx="4" fill="none" stroke="url(#${id}gold)" stroke-width=".8" opacity=".45"/>
${corner(122, 122, 0.62, 0.62, id)}${corner(W - 122, 122, -0.62, 0.62, id)}${corner(122, H - 122, 0.62, -0.62, id)}${corner(W - 122, H - 122, -0.62, -0.62, id)}
<ellipse cx="${cx}" cy="${titleY - 40}" rx="420" ry="170" fill="url(#${id}halo)"/>
<g filter="url(#${id}glow)" text-anchor="middle" font-family="Amiri, 'Noto Naskh Arabic', serif" font-weight="700" fill="url(#${id}gold)">
  ${lead ? `<text x="${cx}" y="${titleY - mainSize * 0.78}" font-size="${square ? 54 : 64}" opacity=".92">${lead}</text>` : ''}
  <text x="${cx}" y="${titleY + mainSize * 0.18}" font-size="${mainSize}">${esc(main)}</text>
</g>
<g transform="translate(${cx} ${titleY + mainSize * 0.5})">
  <rect x="-300" y="-1" width="600" height="2" fill="url(#${id}goldH)"/>
  <polygon points="${star(0, 0, 14, 0.5)}" fill="url(#${id}gold)"/>
  <circle cx="-120" r="3.5" fill="#e2b85c"/><circle cx="120" r="3.5" fill="#e2b85c"/>
</g>
<ellipse cx="${cx}" cy="${(archTop + archBot) / 2}" rx="${L * 1.6}" ry="${(archBot - archTop) * 0.7}" fill="url(#${id}halo)"/>
<path d="${arch}" fill="#0a1430"/>
${photo ? `<image href="${photo}" xlink:href="${photo}" x="${cx - L}" y="${archTop}" width="${2 * L}" height="${archBot - archTop}" preserveAspectRatio="xMidYMin slice" clip-path="url(#${id}clip)"/>
` : placeholder}
<path d="${arch}" fill="none" stroke="url(#${id}gold)" stroke-width="5"/>
<path d="${arch2}" fill="none" stroke="url(#${id}gold)" stroke-width="1.6" opacity=".7"/>
<g transform="translate(${cx} ${top2 - 18})"><polygon points="${star(0, 0, 18, 0.5)}" fill="url(#${id}gold)"/></g>
<rect x="${cx - L2 - 10}" y="${archBot + 16}" width="${2 * L2 + 20}" height="5" rx="2" fill="url(#${id}gold)"/>
<text x="${cx}" y="${nameY}" text-anchor="middle" font-family="Amiri, 'Noto Naskh Arabic', serif" font-weight="700" font-size="${square ? 44 : 52}" fill="url(#${id}gold)">${reciter ? 'القارئ: ' + esc(reciter) : 'القارئ: [اسم القارئ]'}</text>
${square ? '' : `<text x="${cx}" y="${H - 86}" text-anchor="middle" font-family="'IBM Plex Sans Arabic',sans-serif" font-size="22" letter-spacing="2" fill="#e2b85c" opacity=".55">محراب · أرشيف التلاوات</text>`}
</svg>`;
}

// تضمين خط أميري داخل SVG ليظهر صحيحاً عند تحويله إلى صورة PNG
let fontCssCache = null;
async function embeddedFontCss() {
  if (fontCssCache !== null) return fontCssCache;
  try {
    const css = await (await fetch('https://fonts.googleapis.com/css2?family=Amiri:wght@700&display=swap')).text();
    const blocks = [...css.matchAll(/@font-face\s*{[^}]+}/g)].map((m) => m[0]);
    const out = [];
    for (const b of blocks) {
      if (!/U\+06|U\+0600/i.test(b) && blocks.length > 1) continue; // المقطع العربي فقط
      const url = b.match(/url\((https:[^)]+)\)/)?.[1];
      if (!url) continue;
      const buf = await (await fetch(url)).arrayBuffer();
      let bin = ''; const u8 = new Uint8Array(buf);
      for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode(...u8.subarray(i, i + 0x8000));
      out.push(b.replace(url, 'data:font/woff2;base64,' + btoa(bin)));
    }
    fontCssCache = out.join('\n');
  } catch { fontCssCache = ''; }
  return fontCssCache;
}
const blobToDataUrl = (b) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); });

// تحويل الملصق إلى صورة PNG عالية الدقة
export async function posterPNG({ title, reciter, photoBlob, square = false }) {
  const fontCss = await embeddedFontCss();
  const photo = photoBlob ? await blobToDataUrl(photoBlob) : null;
  const svg = posterSVG({ title, reciter, photo, square, fontCss });
  const W = 1080, H = square ? 1080 : 1350;
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'sync';
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('تعذّر رسم الملصق')); img.src = url; });
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    c.getContext('2d').drawImage(img, 0, 0, W, H);
    return await new Promise((r) => c.toBlob(r, 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}
