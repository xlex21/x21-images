// Dibuja la imagen del marcador en un canvas.
import { makeCanvas, freeCanvas, canvasToBlob, pickMatchColors, rgba, mixHex, vivid, hexToRgb, rgbToHsl } from './imageutils.js';

export const FORMATS = {
  square: { w: 1254, h: 1254, label: '1:1' },
  wide: { w: 1672, h: 941, label: '16:9' },
};

const EMOJI_FONTS = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji"';
const font = (weight, px) => `${weight} ${Math.round(px)}px Montserrat, ${EMOJI_FONTS}, system-ui, sans-serif`;
const GOLD = '#f5c542';
const RED = '#e53935';

// ---------- Goles ----------
// Acepta "King 0'", "King 45+2'", "0' King", "King 12", "King 12 min".
export function parseGoals(text) {
  return (text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map((line, idx) => {
    const re = /(\d{1,3})\s*(?:\+\s*(\d{1,2}))?\s*(?:['’´`′]|min\.?)?/g;
    let m, last = null, first = null;
    while ((m = re.exec(line))) {
      if (m[0].trim() === '') { re.lastIndex++; continue; }
      if (!first) first = m;
      last = m;
    }
    // Preferimos el minuto al final ("Nombre 12'"); si no, al principio ("12' Nombre").
    let mm = null;
    if (last && line.slice(last.index + last[0].length).trim() === '') mm = last;
    else if (first && first.index === 0) mm = first;
    if (!mm) return { name: line, minute: '', sort: 999 + idx / 100 };
    const base = parseInt(mm[1], 10), extra = mm[2] ? parseInt(mm[2], 10) : 0;
    const name = (line.slice(0, mm.index) + ' ' + line.slice(mm.index + mm[0].length)).replace(/\s+/g, ' ').trim();
    return { name: name || '—', minute: extra ? `${base}+${extra}` : `${base}`, sort: base + extra / 100 + idx / 10000 };
  }).sort((a, b) => a.sort - b.sort);
}

export function countGoalLines(text) {
  return (text || '').split(/\r?\n/).filter(l => l.trim()).length;
}

// ---------- Helpers de dibujo ----------
function ellipsize(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t.trimEnd() + '…';
}

// Ajusta un texto a un ancho: reduce letra y, si hace falta, parte en 2 líneas.
function fitText(ctx, text, maxW, size, minSize, weight, maxLines = 2) {
  let s = size;
  while (s > minSize) {
    ctx.font = font(weight, s);
    if (ctx.measureText(text).width <= maxW) return { lines: [text], size: s };
    s -= 1;
  }
  s = minSize;
  ctx.font = font(weight, s);
  if (maxLines > 1 && text.includes(' ')) {
    const words = text.split(' ');
    let best = null;
    for (let i = 1; i < words.length; i++) {
      const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
      const w = Math.max(ctx.measureText(a).width, ctx.measureText(b).width);
      if (!best || w < best.w) best = { a, b, w };
    }
    // Con dos líneas podemos volver a subir un poco la letra.
    let s2 = size * 0.85;
    while (s2 > minSize * 0.8) {
      ctx.font = font(weight, s2);
      if (Math.max(ctx.measureText(best.a).width, ctx.measureText(best.b).width) <= maxW) break;
      s2 -= 1;
    }
    ctx.font = font(weight, s2);
    return { lines: [ellipsize(ctx, best.a, maxW), ellipsize(ctx, best.b, maxW)], size: s2 };
  }
  return { lines: [ellipsize(ctx, text, maxW)], size: s };
}

function drawBall(ctx, cx, cy, r) {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = '#fff'; ctx.fill();
  ctx.clip();
  const pent = (px, py, pr, rot) => {
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = rot + i * (Math.PI * 2 / 5);
      const x = px + pr * Math.cos(a), y = py + pr * Math.sin(a);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.closePath(); ctx.fill();
  };
  ctx.fillStyle = '#15171c';
  pent(cx, cy, r * 0.4, -Math.PI / 2);
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + i * (Math.PI * 2 / 5);
    pent(cx + r * 1.05 * Math.cos(a), cy + r * 1.05 * Math.sin(a), r * 0.4, a + Math.PI / 5);
  }
  ctx.restore();
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.lineWidth = Math.max(1, r * 0.1); ctx.strokeStyle = '#15171c'; ctx.stroke();
  ctx.restore();
}

function drawTrophy(ctx, cx, cy, s) {
  // s = alto total
  ctx.save();
  ctx.fillStyle = GOLD;
  ctx.strokeStyle = GOLD;
  const w = s * 0.62;
  ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = s * 0.2; ctx.shadowOffsetY = s * 0.04;
  // copa
  ctx.beginPath();
  ctx.moveTo(cx - w / 2, cy - s / 2);
  ctx.lineTo(cx + w / 2, cy - s / 2);
  ctx.quadraticCurveTo(cx + w / 2, cy + s * 0.12, cx, cy + s * 0.14);
  ctx.quadraticCurveTo(cx - w / 2, cy + s * 0.12, cx - w / 2, cy - s / 2);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  // asas
  ctx.lineWidth = s * 0.07;
  ctx.beginPath(); ctx.arc(cx - w / 2, cy - s * 0.3, s * 0.14, Math.PI * 0.5, Math.PI * 1.5); ctx.stroke();
  ctx.beginPath(); ctx.arc(cx + w / 2, cy - s * 0.3, s * 0.14, -Math.PI * 0.5, Math.PI * 0.5); ctx.stroke();
  // pie
  ctx.fillRect(cx - s * 0.05, cy + s * 0.12, s * 0.1, s * 0.18);
  ctx.fillRect(cx - s * 0.22, cy + s * 0.3, s * 0.44, s * 0.1);
  ctx.fillRect(cx - s * 0.28, cy + s * 0.4, s * 0.56, s * 0.1);
  ctx.restore();
}

function drawCrestPlaceholder(ctx, cx, cy, h, name, color) {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, h * 0.42, 0, Math.PI * 2);
  ctx.fillStyle = color; ctx.fill();
  ctx.lineWidth = h * 0.04; ctx.strokeStyle = '#fff'; ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = font(900, h * 0.3);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const ini = (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  ctx.fillText(ini, cx, cy + h * 0.01);
  ctx.restore();
}

function scoreDashColor(home) {
  const c = home || RED;
  const [, s, l] = rgbToHsl(...hexToRgb(c));
  if (s > 0.4 && l > 0.36 && l < 0.78) return c;
  return RED;
}

// Franjas diagonales translúcidas en una esquina inferior.
function drawStripes(W, H, u, color, mirror) {
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  if (mirror) { ctx.translate(W, 0); ctx.scale(-1, 1); }
  ctx.translate(0, H);
  ctx.rotate(-Math.PI / 4.2);
  const bands = [
    [-260, 34, 0.30], [-190, 18, 0.22], [-130, 46, 0.36], [-50, 22, 0.26],
    [10, 58, 0.42], [100, 26, 0.30], [160, 40, 0.38], [240, 16, 0.24],
    [290, 30, 0.32], [360, 50, 0.38], [450, 20, 0.26], [510, 36, 0.32],
  ];
  const [r, g, b] = hexToRgb(vivid(color, 0.45));
  for (const [off, bw, a] of bands) {
    ctx.fillStyle = `rgba(${r},${g},${b},${a})`;
    ctx.fillRect(-W, off * u, W * 3, bw * u);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // Máscaras: se desvanecen hacia el centro y hacia arriba.
  ctx.globalCompositeOperation = 'destination-in';
  const gx = mirror ? ctx.createLinearGradient(W, 0, W * 0.42, 0) : ctx.createLinearGradient(0, 0, W * 0.58, 0);
  gx.addColorStop(0, 'rgba(0,0,0,1)');
  gx.addColorStop(0.45, 'rgba(0,0,0,0.85)');
  gx.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gx; ctx.fillRect(0, 0, W, H);
  const gy = ctx.createLinearGradient(0, H * 0.42, 0, H);
  gy.addColorStop(0, 'rgba(0,0,0,0)');
  gy.addColorStop(0.45, 'rgba(0,0,0,0.75)');
  gy.addColorStop(1, 'rgba(0,0,0,1)');
  ctx.fillStyle = gy; ctx.fillRect(0, 0, W, H);
  return c;
}

// ---------- Render principal ----------
export function renderMatch(data, scale = 1) {
  const fmt = FORMATS[data.format] || FORMATS.square;
  const W = Math.round(fmt.w * scale), H = Math.round(fmt.h * scale);
  const wide = data.format === 'wide';
  const u = Math.min(W, H) / 1254 * (wide ? 1.05 : 1);
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Sin contexto 2D');
  ctx.imageSmoothingQuality = 'high';

  const { homeColor, awayColor } = pickMatchColors(data.home, data.away);
  const hc = vivid(homeColor), ac = vivid(awayColor);

  // 1. Fondo
  ctx.fillStyle = '#0b0d12';
  ctx.fillRect(0, 0, W, H);
  const img = data.bgImg;
  if (img && img.naturalWidth) {
    const s = Math.max(W / img.naturalWidth, H / img.naturalHeight);
    const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
    const fx = data.align === 'left' ? 0 : data.align === 'right' ? 1 : 0.5;
    const x = (W - dw) * fx;
    const y = (H - dh) * 0.3; // un poco hacia arriba para no cortar caras
    ctx.drawImage(img, x, y, dw, dh);
  } else {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, mixHex(hc, '#0b0d12', 0.55));
    g.addColorStop(1, mixHex(ac, '#0b0d12', 0.55));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }

  // 2. Viñeta superior suave
  const gt = ctx.createLinearGradient(0, 0, 0, H * 0.22);
  gt.addColorStop(0, 'rgba(0,0,0,0.35)'); gt.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gt; ctx.fillRect(0, 0, W, H * 0.22);

  // 3. Degradado oscuro inferior con tono de los clubes
  const dark = mixHex('#04060b', mixHex(hc, ac, 0.5), 0.16);
  const [dr, dg, db] = hexToRgb(dark);
  const startY = wide ? 0.22 : 0.34;
  const gb = ctx.createLinearGradient(0, H * startY, 0, H);
  gb.addColorStop(0, `rgba(${dr},${dg},${db},0)`);
  gb.addColorStop(0.3, `rgba(${dr},${dg},${db},0.55)`);
  gb.addColorStop(0.6, `rgba(${dr},${dg},${db},0.86)`);
  gb.addColorStop(1, `rgba(${dr},${dg},${db},0.96)`);
  ctx.fillStyle = gb; ctx.fillRect(0, H * startY, W, H * (1 - startY));

  // 3b. Tinte de color: local a la izquierda, visitante a la derecha, mezclados en el centro
  {
    const tw = Math.max(8, Math.round(W / 4)), th = Math.max(8, Math.round(H / 4));
    const t = makeCanvas(tw, th);
    const tctx = t.getContext('2d');
    const gh = tctx.createLinearGradient(0, 0, tw, 0);
    gh.addColorStop(0, rgba(hc, 0.42));
    gh.addColorStop(0.5, rgba(mixHex(hc, ac, 0.5), 0.12));
    gh.addColorStop(1, rgba(ac, 0.42));
    tctx.fillStyle = gh; tctx.fillRect(0, 0, tw, th);
    tctx.globalCompositeOperation = 'destination-in';
    const gv = tctx.createLinearGradient(0, th * 0.4, 0, th);
    gv.addColorStop(0, 'rgba(0,0,0,0)'); gv.addColorStop(1, 'rgba(0,0,0,1)');
    tctx.fillStyle = gv; tctx.fillRect(0, 0, tw, th);
    ctx.drawImage(t, 0, 0, W, H);
    freeCanvas(t);
  }

  // 4. Franjas diagonales
  const sl = drawStripes(W, H, u, hc, false);
  ctx.drawImage(sl, 0, 0); freeCanvas(sl);
  const sr = drawStripes(W, H, u, ac, true);
  ctx.drawImage(sr, 0, 0); freeCanvas(sr);

  // ---------- Layout ----------
  const M = 40 * u; // margen lateral
  const mb = 46 * u; // margen inferior
  const crestXL = wide ? W * 0.2 : W * 0.165;
  const crestXR = W - crestXL;
  const pens = data.pens || null;
  const homeGoals = data.homeGoals || [], awayGoals = data.awayGoals || [];
  const nRows = Math.max(homeGoals.length, awayGoals.length);
  const showGoals = nRows > 0;

  const nameMaxW = Math.min(wide ? W * 0.3 : W * 0.36, 2 * (crestXL - M));
  const nameSize0 = 46 * u;
  const homeName = (data.home?.name || 'LOCAL').toUpperCase();
  const awayName = (data.away?.name || 'VISITANTE').toUpperCase();
  const nh = fitText(ctx, homeName, nameMaxW, nameSize0, 30 * u, 800);
  const na = fitText(ctx, awayName, nameMaxW, nameSize0, 30 * u, 800);
  const nameLines = Math.max(nh.lines.length, na.lines.length);
  const nameLineH = Math.max(nh.size, na.size) * 1.12;
  const nameBlockH = nameLines * nameLineH;
  const hasSeq = !!(pens && (pens.homeSeq || pens.awaySeq));
  const seqH = hasSeq ? 40 * u : 0;
  const underlineH = pens ? 14 * u : 0;

  let crestH = 290 * u;
  let rowH = 52 * u;
  if (nRows > 8) rowH = rowH * 8 / nRows;
  const topLimit = H * (wide ? 0.08 : 0.3);
  const fixedNoCrest = () => 14 * u + nameBlockH + underlineH + seqH + (showGoals ? 26 * u + 3 * u + 20 * u + nRows * rowH : 0) + mb;
  // Si no cabe, primero se reducen las filas y luego el escudo.
  let over = crestH + fixedNoCrest() - (H - topLimit);
  if (over > 0 && showGoals) {
    rowH = Math.max(24 * u, rowH - over / nRows);
    over = crestH + fixedNoCrest() - (H - topLimit);
  }
  if (over > 0) crestH = Math.max(150 * u, crestH - over);
  over = crestH + fixedNoCrest() - (H - 20 * u);
  if (over > 0 && showGoals) rowH = Math.max(14 * u, rowH - over / nRows); // último recurso

  const goalsH = showGoals ? nRows * rowH : 0;
  const goalsTop = H - mb - goalsH;
  const lineY = showGoals ? goalsTop - 20 * u : H - mb;
  const blockBottom = showGoals ? lineY - 26 * u : H - mb;
  const seqY = blockBottom - seqH / 2;
  const nameTop = blockBottom - seqH - underlineH - nameBlockH;
  const crestBottom = nameTop - 14 * u;
  const crestTop = crestBottom - crestH;
  const crestCY = crestTop + crestH / 2;

  // 5. Escudos (misma altura, sin deformar)
  const maxCrestW = Math.min(crestH * 1.15, 2 * (crestXL - M));
  const fitH = im => (im && im.naturalWidth ? Math.min(crestH, im.naturalHeight * Math.min(crestH / im.naturalHeight, maxCrestW / im.naturalWidth)) : crestH);
  const hImg = data.home?.crestImg, aImg = data.away?.crestImg;
  const commonH = Math.min(fitH(hImg), fitH(aImg));
  const crestW = im => (im && im.naturalWidth ? im.naturalWidth * commonH / im.naturalHeight : commonH * 0.84);
  const drawCrest = (im, cx, name, color) => {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 26 * u; ctx.shadowOffsetY = 8 * u;
    if (im && im.naturalWidth) {
      const w = crestW(im);
      ctx.drawImage(im, cx - w / 2, crestCY - commonH / 2, w, commonH);
    } else drawCrestPlaceholder(ctx, cx, crestCY, commonH, name, color);
    ctx.restore();
  };
  drawCrest(hImg, crestXL, homeName, hc);
  drawCrest(aImg, crestXR, awayName, ac);
  const hW = crestW(hImg), aW = crestW(aImg);

  // 6. Marcador
  const innerL = crestXL + hW / 2 + 24 * u, innerR = crestXR - aW / 2 - 24 * u;
  const avail = 2 * Math.min(W / 2 - innerL, innerR - W / 2);
  const hs = String(data.homeScore ?? 0), as = String(data.awayScore ?? 0);
  let sf = crestH * 0.8;
  const measureScore = size => {
    ctx.font = font(900, size);
    const wl = ctx.measureText(hs).width, wr = ctx.measureText(as).width;
    const gap = size * 0.2, dashW = size * 0.3;
    return { wl, wr, gap, dashW, total: Math.max(wl, wr) * 2 + gap * 2 + dashW };
  };
  let ms = measureScore(sf);
  while (ms.total > avail && sf > 40 * u) { sf -= 2; ms = measureScore(sf); }
  const capH = sf * 0.7;
  const scoreCY = crestCY - (pens ? crestH * 0.07 : 0);
  const cx = W / 2;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 22 * u; ctx.shadowOffsetY = 6 * u;
  ctx.font = font(900, sf);
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'right';
  ctx.fillText(hs, cx - ms.dashW / 2 - ms.gap, scoreCY + capH / 2);
  ctx.textAlign = 'left';
  ctx.fillText(as, cx + ms.dashW / 2 + ms.gap, scoreCY + capH / 2);
  ctx.fillStyle = scoreDashColor(homeColor);
  const dashH = sf * 0.085;
  ctx.fillRect(cx - ms.dashW / 2, scoreCY - dashH / 2, ms.dashW, dashH);
  ctx.restore();

  // 7. Penaltis bajo el marcador
  if (pens) {
    let pf = 38 * u;
    const ptxt = `PENALTIS ${pens.home ?? 0} - ${pens.away ?? 0}`;
    ctx.font = font(800, pf);
    while (ctx.measureText(ptxt).width > avail && pf > 18 * u) { pf -= 1; ctx.font = font(800, pf); }
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 12 * u; ctx.shadowOffsetY = 3 * u;
    ctx.fillStyle = GOLD; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    const py = Math.min(scoreCY + capH / 2 + 26 * u + pf * 0.75, nameTop - 4 * u);
    ctx.fillText(ptxt, cx, py);
    ctx.restore();
  }

  // 8. Nombres de los clubes (+ ganador de penaltis + tanda en emojis)
  const winner = pens ? (Number(pens.home) > Number(pens.away) ? 'home' : Number(pens.away) > Number(pens.home) ? 'away' : null) : null;
  const drawName = (fit, x, side, crestWidth) => {
    ctx.save();
    ctx.font = font(800, fit.size);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.shadowColor = 'rgba(0,0,0,0.75)'; ctx.shadowBlur = 12 * u; ctx.shadowOffsetY = 3 * u;
    // en bloques de 2 líneas vs 1, alinea al final
    const offset = (nameLines - fit.lines.length) * nameLineH;
    let maxW = 0;
    fit.lines.forEach((ln, i) => {
      ctx.fillText(ln, x, nameTop + offset + i * nameLineH + (nameLineH - fit.size) / 2);
      maxW = Math.max(maxW, ctx.measureText(ln).width);
    });
    ctx.restore();
    if (winner === side) {
      ctx.save();
      ctx.fillStyle = GOLD;
      ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 8 * u;
      const uw = Math.max(maxW, 60 * u);
      ctx.fillRect(x - uw / 2, nameTop + nameBlockH + 4 * u, uw, 5 * u);
      ctx.restore();
      // trofeo encima del escudo ganador
      drawTrophy(ctx, x, Math.max(40 * u, crestCY - commonH / 2 - 40 * u), 56 * u);
    }
  };
  drawName(nh, crestXL, 'home', hW);
  drawName(na, crestXR, 'away', aW);

  if (hasSeq) {
    const drawSeq = (txt, x) => {
      if (!txt) return;
      const t = txt.trim().split(/\s+/).join(' ');
      let f = 30 * u;
      ctx.font = font(600, f);
      while (ctx.measureText(t).width > nameMaxW && f > 14 * u) { f -= 1; ctx.font = font(600, f); }
      ctx.save();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 6 * u;
      ctx.fillText(t, x, seqY);
      ctx.restore();
    };
    drawSeq(pens.homeSeq, crestXL);
    drawSeq(pens.awaySeq, crestXR);
  }

  // 9. Línea y goleadores
  if (showGoals) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 6 * u;
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.fillRect(M + 12 * u, lineY, W - 2 * (M + 12 * u), 3 * u);
    ctx.fillRect(W / 2 - 1.5 * u, goalsTop - 4 * u, 3 * u, goalsH + 4 * u);
    ctx.restore();

    const gf = Math.min(40 * u, rowH * 0.74);
    const colPad = 26 * u;
    const drawCol = (goals, left, right) => {
      if (!goals.length) return;
      ctx.save();
      ctx.font = font(600, gf);
      ctx.fillStyle = '#fff';
      ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 6 * u; ctx.shadowOffsetY = 2 * u;
      const mins = goals.map(g => (g.minute !== '' ? g.minute + '’' : ''));
      const minW = Math.max(...mins.map(m => ctx.measureText(m).width), ctx.measureText('00’').width);
      const r = gf * 0.46;
      const ballX = left + r;
      const minX = ballX + r + gf * 0.55;
      const nameX = minX + minW + gf * 0.45;
      goals.forEach((g, i) => {
        const y = goalsTop + i * rowH + rowH / 2;
        ctx.save(); ctx.shadowColor = 'transparent'; drawBall(ctx, ballX, y, r); ctx.restore();
        ctx.fillText(mins[i], minX, y);
        ctx.fillText(ellipsize(ctx, g.name, right - nameX), nameX, y);
      });
      ctx.restore();
    };
    const leftStart = wide ? W * 0.12 : W * 0.1;
    drawCol(homeGoals, leftStart, W / 2 - colPad);
    drawCol(awayGoals, W / 2 + colPad + (wide ? W * 0.04 : W * 0.03), W - M);
  }

  return canvas;
}

// Genera el PNG; si el iPhone no puede con el tamaño, lo reduce automáticamente.
export async function renderToBlob(data) {
  const scales = [1, 0.85, 0.7, 0.55, 0.4];
  let lastErr;
  for (const s of scales) {
    let canvas = null;
    try {
      canvas = renderMatch(data, s);
      const blob = await canvasToBlob(canvas, 'image/png');
      if (!blob || blob.size < 1000) throw new Error('Imagen vacía');
      const thumb = await makeThumb(canvas);
      freeCanvas(canvas);
      return { blob, thumb, scale: s };
    } catch (e) {
      lastErr = e;
      freeCanvas(canvas);
    }
  }
  throw lastErr || new Error('No se pudo crear la imagen');
}

async function makeThumb(canvas) {
  const s = 420 / Math.max(canvas.width, canvas.height);
  const t = makeCanvas(canvas.width * s, canvas.height * s);
  const ctx = t.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, 0, t.width, t.height);
  const b = await canvasToBlob(t, 'image/jpeg', 0.82);
  freeCanvas(t);
  return b;
}
