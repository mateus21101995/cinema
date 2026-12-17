// Gera os cartazes ilustrativos dos filmes de exemplo em public/posters.
// Uso: node scripts/generate-posters.mjs
import { mkdirSync, writeFileSync } from 'node:fs';

const FILMS = {
  'horizonte-vermelho': ['#2a0608', '#e2401b', '#ffc857', 'dunes'],
  'ngola-a-lenda': ['#24130a', '#b87333', '#f3cf8e', 'hills'],
  'ecos-do-deserto': ['#03211f', '#0b6a5d', '#7fd6bd', 'dunes'],
  'operacao-kalahari': ['#0a0a2a', '#2b35b8', '#9aa4ff', 'hills'],
  'noites-de-luanda': ['#1d0420', '#8a1c78', '#ff79b8', 'city'],
  'planeta-azul-2': ['#042a52', '#1b79c9', '#8fe0ff', 'waves'],
  'o-ultimo-semba': ['#1b0a2c', '#f08a24', '#ffd36b', 'city'],
  'pequenos-herois': ['#06301a', '#2f9e4f', '#b9f58a', 'hills'],
  'cidade-de-vidro': ['#06223f', '#2f8fd0', '#b5ecff', 'city'],
  'mare-alta': ['#03211f', '#0c7d73', '#8ff0dc', 'waves'],
  'a-rainha-njinga': ['#26140a', '#a8642c', '#ffd79a', 'hills'],
  'turbo-3': ['#2a0608', '#e5471d', '#ffb347', 'dunes'],
  sombras: ['#05051c', '#242a8c', '#7f8cff', 'hills'],
  'kuduro-fever': ['#1d0420', '#9c2185', '#ff8fd0', 'city'],
};

function random(seed) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => ((h = Math.imul(h ^ (h >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 2 ** 32;
}

const LAYERS = {
  dunes: (w, h, y, r) => curve(w, h, y, r, 3, h * 0.09),
  hills: (w, h, y, r) => curve(w, h, y, r, 5, h * 0.12),
  waves: (w, h, y, r) => curve(w, h, y, r, 8, h * 0.035),
  city(w, h, y, r) {
    let d = `M0 ${h}`;
    for (let x = 0; x < w; ) {
      const width = w * (0.04 + r() * 0.06);
      const top = y - h * r() * 0.2;
      d += `L${x | 0} ${top | 0}L${(x + width) | 0} ${top | 0}`;
      x += width;
    }
    return `${d}L${w} ${h}Z`;
  },
};

function curve(w, h, y, r, count, amplitude) {
  const step = w / count;
  let d = `M0 ${h}L0 ${y | 0}`;
  for (let i = 0; i < count; i++) {
    const x = i * step;
    const end = y + (r() - 0.5) * amplitude;
    d += `Q${(x + step / 2) | 0} ${(y - amplitude * (0.3 + r())) | 0} ${(x + step) | 0} ${end | 0}`;
  }
  return `${d}L${w} ${h}Z`;
}

function poster(slug, [dark, mid, light, motif], w, h) {
  const r = random(slug);
  const cx = w * (w > h ? 0.72 : 0.35 + r() * 0.3);
  const cy = h * (0.3 + r() * 0.1);
  const layers = [0.62, 0.72, 0.83].map((at, i) => {
    const path = LAYERS[motif](w, h, h * at, r);
    return `<path d="${path}" fill="${dark}" opacity="${[0.45, 0.7, 0.95][i]}"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><defs>
<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${dark}"/><stop offset=".62" stop-color="${mid}"/><stop offset="1" stop-color="${dark}"/></linearGradient>
<radialGradient id="g"><stop offset="0" stop-color="${light}"/><stop offset=".3" stop-color="${light}" stop-opacity=".75"/><stop offset="1" stop-color="${mid}" stop-opacity="0"/></radialGradient></defs>
<rect width="${w}" height="${h}" fill="url(#s)"/><circle cx="${cx | 0}" cy="${cy | 0}" r="${(h * 0.34) | 0}" fill="url(#g)"/><circle cx="${cx | 0}" cy="${cy | 0}" r="${(h * 0.1) | 0}" fill="${light}"/>
${layers.join('')}</svg>`;
}

mkdirSync('public/posters', { recursive: true });
for (const [slug, film] of Object.entries(FILMS)) {
  writeFileSync(`public/posters/${slug}.svg`, poster(slug, film, 600, 900));
  writeFileSync(`public/posters/${slug}-wide.svg`, poster(slug, film, 1600, 800));
}
