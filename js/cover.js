// أغلفة مولَّدة: زخرفة هندسية (نجمة ثمانية) واسم السورة بخط النسخ
import { SURAH_NAMES } from './quran.js';

export const PALETTES = [
  ['#0e3a2d', '#1c6049', '#d8b56a'], // زمردي
  ['#2b1d0e', '#5f4320', '#e7c886'], // عنبري
  ['#10263a', '#1f4d6b', '#cfb57a'], // ليلي
  ['#28182f', '#523462', '#e0c08a'], // بنفسجي
  ['#1a2717', '#3b5729', '#d9c27c'], // زيتوني
  ['#331a1a', '#6a3232', '#e8c48a'], // عقيقي
  ['#0f2c2e', '#22585a', '#d6bb7d'], // فيروزي
  ['#1d1d22', '#3a3a46', '#d4b26a'], // فحمي
];

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function star(cx, cy, r) {
  const pts = [];
  for (let k = 0; k < 16; k++) {
    const ang = (Math.PI / 8) * k - Math.PI / 2;
    const rr = k % 2 ? r * 0.62 : r;
    pts.push(`${(cx + rr * Math.cos(ang)).toFixed(1)},${(cy + rr * Math.sin(ang)).toFixed(1)}`);
  }
  return pts.join(' ');
}

export function coverSVG({ surah, name: customName = '', subtitle = '', palette, seed = 0 }) {
  const pal = PALETTES[(palette ?? ((surah || seed) % PALETTES.length)) % PALETTES.length];
  const [c1, c2, g] = pal;
  const name = customName || (surah ? SURAH_NAMES[surah] : 'تلاوة');
  const id = 'c' + Math.random().toString(36).slice(2, 7);
  let tiles = '';
  for (let y = -1; y < 5; y++) for (let x = -1; x < 5; x++) {
    const cx = x * 60 + (y % 2 ? 30 : 0), cy = y * 52;
    tiles += `<polygon points="${star(cx, cy, 22)}"/>`;
  }
  const fs = name.length > 7 ? 30 : name.length > 5 ? 36 : 42;
  return `<svg viewBox="0 0 240 240" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice" role="img" aria-label="${esc(name)}">
<defs>
 <radialGradient id="${id}b" cx="50%" cy="38%" r="75%"><stop offset="0" stop-color="${c2}"/><stop offset="1" stop-color="${c1}"/></radialGradient>
 <linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${g}"/><stop offset="1" stop-color="${g}" stop-opacity=".55"/></linearGradient>
</defs>
<rect width="240" height="240" fill="url(#${id}b)"/>
<g fill="none" stroke="${g}" stroke-opacity=".16" stroke-width="1">${tiles}</g>
<g transform="translate(120 112)">
 <polygon points="${star(0, 0, 78)}" fill="${c1}" fill-opacity=".55" stroke="url(#${id}g)" stroke-width="1.6"/>
 <circle r="56" fill="none" stroke="${g}" stroke-opacity=".45" stroke-width=".8"/>
 <circle r="50" fill="none" stroke="${g}" stroke-opacity=".25" stroke-width=".8" stroke-dasharray="2 3"/>
 <text y="${fs / 3}" text-anchor="middle" font-family="Amiri, 'Noto Naskh Arabic', serif" font-size="${fs}" font-weight="700" fill="url(#${id}g)">${esc(name)}</text>
</g>
<text x="120" y="218" text-anchor="middle" font-family="'IBM Plex Sans Arabic', sans-serif" font-size="13" fill="${g}" fill-opacity=".8">${esc(subtitle)}</text>
</svg>`;
}

export function avatarSVG(name, seed = 0) {
  const [c1, c2, g] = PALETTES[seed % PALETTES.length];
  const letter = (name || '؟').trim().replace(/^(الشيخ|الشيخة|القارئ|القارئة|الإمام|المقرئ|د\.)\s+/, '').replace(/^ال/, '').charAt(0) || '؟';
  const id = 'a' + Math.random().toString(36).slice(2, 7);
  return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c2}"/><stop offset="1" stop-color="${c1}"/></linearGradient></defs>
<circle cx="50" cy="50" r="50" fill="url(#${id})"/>
<polygon points="${star(50, 50, 40)}" fill="none" stroke="${g}" stroke-opacity=".35" stroke-width="1.2"/>
<text x="50" y="64" text-anchor="middle" font-family="Amiri, serif" font-size="42" font-weight="700" fill="${g}">${esc(letter)}</text>
</svg>`;
}

export const hashCode = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };
