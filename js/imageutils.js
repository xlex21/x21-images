// Utilidades de imagen y color.

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const url = src instanceof Blob ? URL.createObjectURL(src) : src;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => { if (src instanceof Blob) setTimeout(() => URL.revokeObjectURL(url), 1000); resolve(img); };
    img.onerror = () => { if (src instanceof Blob) URL.revokeObjectURL(url); reject(new Error('No se pudo leer la imagen')); };
    img.src = url;
  });
}

export function canvasToBlob(canvas, type = 'image/png', quality) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(b => (b ? resolve(b) : reject(new Error('toBlob vacío'))), type, quality);
    } catch (e) { reject(e); }
  });
}

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

// Libera la memoria de un canvas (importante en iPhone).
export function freeCanvas(c) { if (c) { c.width = 0; c.height = 0; } }

// Reduce la foto de fondo para no gastar memoria (iPhone) y la guarda como JPEG.
export async function prepareBackground(file, maxSide = 2200) {
  const img = await loadImage(file);
  const s = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const c = makeCanvas(img.naturalWidth * s, img.naturalHeight * s);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const blob = await canvasToBlob(c, 'image/jpeg', 0.9);
  freeCanvas(c);
  return blob;
}

// ---------- Escudos ----------

// Quita el fondo blanco conectado con los bordes (respeta el blanco interior del escudo).
export function removeWhiteBackground(canvas, threshold = 232) {
  const ctx = canvas.getContext('2d');
  const { width: w, height: h } = canvas;
  const im = ctx.getImageData(0, 0, w, h);
  const d = im.data;
  const seen = new Uint8Array(w * h);
  const stack = [];
  const isWhite = i => d[i * 4 + 3] > 0 && d[i * 4] >= threshold && d[i * 4 + 1] >= threshold && d[i * 4 + 2] >= threshold;
  for (let x = 0; x < w; x++) { stack.push(x, (h - 1) * w + x); }
  for (let y = 0; y < h; y++) { stack.push(y * w, y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop();
    if (seen[i]) continue;
    seen[i] = 1;
    if (!isWhite(i) && d[i * 4 + 3] !== 0) continue;
    d[i * 4 + 3] = 0;
    const x = i % w, y = (i / w) | 0;
    if (x > 0) stack.push(i - 1);
    if (x < w - 1) stack.push(i + 1);
    if (y > 0) stack.push(i - w);
    if (y < h - 1) stack.push(i + w);
  }
  // Suaviza el borde: píxeles casi blancos junto a zona transparente pasan a semitransparentes.
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (d[i * 4 + 3] === 0) continue;
      if (seen[i - 1] && d[(i - 1) * 4 + 3] === 0 || seen[i + 1] && d[(i + 1) * 4 + 3] === 0 ||
          seen[i - w] && d[(i - w) * 4 + 3] === 0 || seen[i + w] && d[(i + w) * 4 + 3] === 0) {
        const m = Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
        if (m > 180) d[i * 4 + 3] = Math.round(d[i * 4 + 3] * (1 - (m - 180) / 75) );
      }
    }
  }
  ctx.putImageData(im, 0, 0);
  return canvas;
}

// Recorta los bordes transparentes para que todos los escudos tengan la misma altura real.
export function trimTransparent(canvas) {
  const ctx = canvas.getContext('2d');
  const { width: w, height: h } = canvas;
  const d = ctx.getImageData(0, 0, w, h).data;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > 12) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return canvas;
  if (minX === 0 && minY === 0 && maxX === w - 1 && maxY === h - 1) return canvas;
  const out = makeCanvas(maxX - minX + 1, maxY - minY + 1);
  out.getContext('2d').drawImage(canvas, -minX, -minY);
  return out;
}

// Prepara el escudo: máx. 600 px, opcionalmente sin fondo blanco, y recortado.
export async function processCrest(source, { removeWhite = false } = {}) {
  const img = await loadImage(source);
  const s = Math.min(1, 600 / Math.max(img.naturalWidth, img.naturalHeight));
  let c = makeCanvas(img.naturalWidth * s, img.naturalHeight * s);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, c.width, c.height);
  if (removeWhite) removeWhiteBackground(c);
  const t = trimTransparent(c);
  if (t !== c) freeCanvas(c);
  const blob = await canvasToBlob(t, 'image/png');
  const color = dominantColorFromCanvas(t);
  const hasWhiteBg = detectWhiteBackground(t);
  freeCanvas(t);
  return { blob, color, hasWhiteBg };
}

export function detectWhiteBackground(canvas) {
  const { width: w, height: h } = canvas;
  const d = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  let white = 0, total = 0;
  const check = (x, y) => {
    const i = (y * w + x) * 4; total++;
    if (d[i + 3] > 200 && d[i] > 232 && d[i + 1] > 232 && d[i + 2] > 232) white++;
  };
  for (let x = 0; x < w; x += 3) { check(x, 0); check(x, h - 1); }
  for (let y = 0; y < h; y += 3) { check(0, y); check(w - 1, y); }
  return total > 0 && white / total > 0.5;
}

// Color dominante que no sea blanco, negro ni gris.
export function dominantColorFromCanvas(canvas) {
  const size = 72;
  const s = Math.min(1, size / Math.max(canvas.width, canvas.height));
  const c = makeCanvas(canvas.width * s, canvas.height * s);
  const ctx = c.getContext('2d');
  ctx.drawImage(canvas, 0, 0, c.width, c.height);
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  freeCanvas(c);
  const bins = new Array(36).fill(null).map(() => ({ n: 0, r: 0, g: 0, b: 0, w: 0 }));
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128) continue;
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const [hh, ss, ll] = rgbToHsl(r, g, b);
    if (ss < 0.28 || ll < 0.1 || ll > 0.9) continue;
    const bi = Math.floor(hh * 36) % 36;
    const wgt = ss; // más peso a colores vivos
    const bin = bins[bi];
    bin.n++; bin.w += wgt; bin.r += r * wgt; bin.g += g * wgt; bin.b += b * wgt;
  }
  // Agrupa cada bin con sus vecinos para no partir un color en dos.
  let best = -1, bestScore = 0;
  for (let i = 0; i < 36; i++) {
    const score = bins[i].w + 0.5 * (bins[(i + 35) % 36].w + bins[(i + 1) % 36].w);
    if (score > bestScore) { bestScore = score; best = i; }
  }
  if (best < 0 || bins[best].w === 0) return '#2f6fed';
  const b = bins[best];
  return rgbToHex(b.r / b.w, b.g / b.w, b.b / b.w);
}

// ---------- Color ----------
export function hexToRgb(hex) {
  let h = (hex || '#000').replace('#', '');
  if (h.length === 3) h = h.split('').map(x => x + x).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}
export function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0; const l = (max + min) / 2;
  if (max !== min) {
    const dd = max - min;
    s = l > 0.5 ? dd / (2 - max - min) : dd / (max + min);
    if (max === r) h = (g - b) / dd + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / dd + 2;
    else h = (r - g) / dd + 4;
    h /= 6;
  }
  return [h, s, l];
}
export function hslToRgb(h, s, l) {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const hue2rgb = (p, q, t) => {
    if (t < 0) t += 1; if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue2rgb(p, q, h + 1 / 3) * 255, hue2rgb(p, q, h) * 255, hue2rgb(p, q, h - 1 / 3) * 255];
}
function rgbToLab(r, g, b) {
  const f = v => { v /= 255; return v > 0.04045 ? Math.pow((v + 0.055) / 1.055, 2.4) : v / 12.92; };
  const R = f(r), G = f(g), B = f(b);
  let x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  let y = (R * 0.2126 + G * 0.7152 + B * 0.0722);
  let z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const g3 = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  x = g3(x); y = g3(y); z = g3(z);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
export function colorDistance(a, b) {
  const A = rgbToLab(...hexToRgb(a)), B = rgbToLab(...hexToRgb(b));
  return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]);
}
export function mixHex(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  return rgbToHex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
}
export function rgba(hex, a) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}
// Asegura que el color se vea sobre fondo oscuro (ni muy oscuro ni apagado).
export function vivid(hex, minL = 0.42) {
  const [h, s, l] = rgbToHsl(...hexToRgb(hex));
  const L = Math.max(l, minL);
  return rgbToHex(...hslToRgb(h, Math.max(s, 0.35), Math.min(L, 0.75)));
}

// Elige los colores de las franjas: local usa su principal; si el visitante
// tiene un color parecido, usa su secundario (o una variante distinta).
export function pickMatchColors(home, away) {
  const homeColor = home?.color || '#2f6fed';
  let awayColor = away?.color || '#e53935';
  let usedSecondary = false;
  const SIMILAR = 28;
  if (colorDistance(vivid(homeColor), vivid(awayColor)) < SIMILAR) {
    if (away?.color2 && colorDistance(vivid(homeColor), vivid(away.color2)) >= SIMILAR * 0.6) {
      awayColor = away.color2; usedSecondary = true;
    } else {
      awayColor = shiftColor(awayColor); // sin secundario: variante más clara/oscura
    }
  }
  return { homeColor, awayColor, usedSecondary };
}
function shiftColor(hex) {
  const [h, s, l] = rgbToHsl(...hexToRgb(hex));
  // Cambia claridad de forma marcada para que se distinga
  const nl = l < 0.5 ? Math.min(0.78, l + 0.32) : Math.max(0.22, l - 0.3);
  return rgbToHex(...hslToRgb((h + 0.04) % 1, Math.min(1, s + 0.1), nl));
}
