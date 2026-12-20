import { db, uid, blobToDataURL, dataURLToBlob } from './db.js';
import { loadImage, prepareBackground, processCrest, pickMatchColors, vivid, rgba } from './imageutils.js';
import { renderToBlob, parseGoals, countGoalLines } from './render.js';

const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const DAY = 86400000;

const state = {
  clubs: new Map(),        // id -> club
  crestURL: new Map(),     // id -> objectURL
  crestImg: new Map(),     // id -> HTMLImageElement
  history: [],
  form: {
    home: null, away: null, // objeto club (o copia si el club se borró)
    homeGoals: '', awayGoals: '',
    homeScore: 0, awayScore: 0, manualScore: false,
    pensOn: false, penHome: 0, penAway: 0, homeSeq: '', awaySeq: '',
    format: 'square', align: 'center',
  },
  bgBlob: null, bgImg: null, bgURL: null, bgVersion: 0,
  last: null,              // { id, sig, blob }
  previewURL: null,
  thumbURLs: [],
  pending: [],
};

// ================= Utilidades UI =================
let toastTimer;
function toast(msg, action) {
  const t = $('#toast');
  t.innerHTML = '';
  const span = document.createElement('span'); span.textContent = msg; t.appendChild(span);
  if (action) {
    const b = document.createElement('button'); b.textContent = action.label;
    b.onclick = () => { t.classList.add('hidden'); action.onClick(); };
    t.appendChild(b);
  }
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), action ? 8000 : 2600);
}

function busy(on) {
  let el = $('#busy');
  if (on && !el) {
    el = document.createElement('div'); el.id = 'busy'; el.className = 'busy';
    el.innerHTML = '<div class="spinner"></div>';
    document.body.appendChild(el);
  } else if (!on && el) el.remove();
}

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'text') e.textContent = v;
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  return e;
}

function openSheet({ title, body, actions = [], onClose }) {
  const root = $('#sheetRoot');
  const back = el('div', { class: 'sheet-backdrop' });
  const sheet = el('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true' });
  sheet.appendChild(el('div', { class: 'sheet-grip' }));
  if (title) sheet.appendChild(el('h3', { text: title }));
  const bodyWrap = el('div', { class: 'sheet-body' });
  if (body) bodyWrap.appendChild(body);
  sheet.appendChild(bodyWrap);
  const close = () => { back.remove(); document.body.style.overflow = ''; onClose && onClose(); };
  if (actions.length) {
    const row = el('div', { class: 'sheet-actions' });
    actions.forEach(a => row.appendChild(el('button', {
      class: 'btn ' + (a.cls || 'btn-secondary'),
      onclick: async () => { const keep = await a.onClick?.(close); if (keep !== true) close(); },
    }, a.label)));
    sheet.appendChild(row);
  }
  back.appendChild(sheet);
  back.addEventListener('click', e => { if (e.target === back) close(); });
  root.appendChild(back);
  document.body.style.overflow = 'hidden';
  return { close, sheet };
}

function confirmDialog(text, okLabel = 'Aceptar', danger = false) {
  return new Promise(resolve => {
    let answered = false;
    openSheet({
      title: text,
      actions: [
        { label: 'Cancelar', onClick: () => { answered = true; resolve(false); } },
        { label: okLabel, cls: danger ? 'btn-danger' : 'btn-accent', onClick: () => { answered = true; resolve(true); } },
      ],
      onClose: () => { if (!answered) resolve(false); },
    });
  });
}

function promptDialog(title, value = '') {
  return new Promise(resolve => {
    let answered = false;
    const input = el('input', { type: 'text', value, autocomplete: 'off' });
    openSheet({
      title, body: input,
      actions: [
        { label: 'Cancelar', onClick: () => { answered = true; resolve(null); } },
        { label: 'Aceptar', cls: 'btn-accent', onClick: () => { answered = true; resolve(input.value.trim()); } },
      ],
      onClose: () => { if (!answered) resolve(null); },
    });
    setTimeout(() => input.focus(), 250);
  });
}

function fmtDate(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' ' +
    d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
}

function safeName(s) {
  return (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '') || 'club';
}

// ================= Compartir / guardar =================
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: filename });
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 4000);
}

function canShareFile(file) {
  try { return !!(navigator.canShare && navigator.share && navigator.canShare({ files: [file] })); } catch { return false; }
}

// Devuelve 'shared' | 'cancel' | 'downloaded' | 'needtap'
async function shareBlob(blob, filename, title = 'X21 Images') {
  const file = new File([blob], filename, { type: blob.type || 'image/png' });
  if (canShareFile(file)) {
    try {
      await navigator.share({ files: [file], title });
      return 'shared';
    } catch (e) {
      if (e && e.name === 'AbortError') return 'cancel';
      if (e && e.name === 'NotAllowedError') return 'needtap';
      console.warn(e);
    }
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}

// Si el navegador pide un toque nuevo para compartir (pasa en iPhone tras procesar), mostramos un botón.
async function shareWithRetry(blob, filename, label = 'Compartir') {
  const r = await shareBlob(blob, filename);
  if (r === 'needtap') {
    openSheet({
      title: 'La imagen está lista',
      body: el('p', { class: 'muted', text: 'Toca el botón para abrir la hoja de compartir.' }),
      actions: [
        { label: 'Cerrar' },
        { label, cls: 'btn-accent', onClick: async () => { await shareBlob(blob, filename); } },
      ],
    });
  } else if (r === 'downloaded') toast('Imagen descargada');
  return r;
}

async function saveImage(blob, filename) {
  if (isIOS) {
    // En iPhone se guarda en Fotos desde la hoja de compartir («Guardar imagen»).
    const r = await shareWithRetry(blob, filename, 'Guardar imagen');
    if (r === 'shared') toast('Listo');
    return;
  }
  downloadBlob(blob, filename);
  toast('Imagen descargada');
}

function imageFilename(rec) {
  let s = `X21_${safeName(rec.home?.name)}_${rec.homeScore}-${rec.awayScore}_${safeName(rec.away?.name)}`;
  if (rec.pens) s += `_pen_${rec.pens.home}-${rec.pens.away}`;
  return s + '.png';
}

// ================= Navegación =================
const TITLES = { home: 'X21 Images', history: 'Historial', crests: 'Escudos' };
function go(view) {
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
  $$('.tab').forEach(t => t.classList.toggle('on', t.dataset.goto === view));
  $('#viewTitle').textContent = TITLES[view];
  window.scrollTo(0, 0);
  if (view === 'history') renderHistory();
  if (view === 'crests') renderClubList();
}
document.addEventListener('click', e => {
  const g = e.target.closest('[data-goto]');
  if (g) go(g.dataset.goto);
  const ex = e.target.closest('[data-action="export"]');
  if (ex) exportBackup();
});

// ================= Clubes =================
async function loadClubs() {
  const all = await db.getAll('clubs');
  for (const u of state.crestURL.values()) URL.revokeObjectURL(u);
  state.crestURL.clear(); state.crestImg.clear(); state.clubs.clear();
  all.sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
  for (const c of all) state.clubs.set(c.id, c);
}

function crestURLFor(club) {
  if (!club?.crest) return '';
  const key = club.id + ':' + (club.updatedAt || 0);
  if (!state.crestURL.has(key)) state.crestURL.set(key, URL.createObjectURL(club.crest));
  return state.crestURL.get(key);
}
async function crestImgFor(club) {
  if (!club?.crest) return null;
  const key = club.id + ':' + (club.updatedAt || 0);
  if (!state.crestImg.has(key)) state.crestImg.set(key, await loadImage(club.crest));
  return state.crestImg.get(key);
}

function sortedClubs(filter = '') {
  const f = norm(filter);
  return [...state.clubs.values()].filter(c => !f || norm(c.name).includes(f));
}
function norm(s) { return (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }

function colorDots(club) {
  const wrap = el('span', { class: 'dots' });
  wrap.appendChild(el('span', { class: 'dot', style: `background:${club.color}` }));
  if (club.color2) wrap.appendChild(el('span', { class: 'dot', style: `background:${club.color2}` }));
  return wrap;
}

// ---------- Selector de club con buscador ----------
function renderClubPick(side) {
  const btn = $(side === 'home' ? '#homePick' : '#awayPick');
  const club = state.form[side];
  btn.innerHTML = '';
  if (club) {
    btn.appendChild(el('img', { class: 'crest', src: crestURLFor(club), alt: '' }));
    btn.appendChild(el('span', { class: 'name', text: club.name + (club.deleted ? ' (borrado)' : '') }));
    btn.appendChild(colorDots(club));
  } else {
    btn.appendChild(el('span', { class: 'placeholder', text: state.clubs.size ? 'Elegir club…' : 'Primero añade escudos' }));
  }
  btn.appendChild(el('span', { class: 'chev', text: '›' }));
}

function openClubPicker(side) {
  if (!state.clubs.size) {
    toast('Aún no hay clubes. Añádelos en Escudos.', { label: 'Ir', onClick: () => go('crests') });
    return;
  }
  const search = el('input', { type: 'search', placeholder: 'Buscar club…', autocomplete: 'off' });
  const list = el('div', { class: 'pick-list' });
  const body = el('div', {}, search, list);
  let sheet;
  const draw = () => {
    list.innerHTML = '';
    const items = sortedClubs(search.value);
    if (!items.length) list.appendChild(el('div', { class: 'empty', text: 'Sin resultados' }));
    for (const c of items) {
      list.appendChild(el('button', {
        class: 'pick-item' + (state.form[side]?.id === c.id ? ' sel' : ''),
        onclick: () => { state.form[side] = c; renderClubPick(side); formChanged(); sheet.close(); },
      }, el('img', { src: crestURLFor(c), alt: '' }), el('span', { class: 'name', text: c.name }), colorDots(c)));
    }
  };
  search.addEventListener('input', draw);
  draw();
  sheet = openSheet({ title: side === 'home' ? 'Club local' : 'Club visitante', body, actions: [{ label: 'Cerrar' }] });
}
$('#homePick').addEventListener('click', () => openClubPicker('home'));
$('#awayPick').addEventListener('click', () => openClubPicker('away'));

// ================= Formulario =================
const F = state.form;
function readForm() {
  F.homeGoals = $('#homeGoals').value;
  F.awayGoals = $('#awayGoals').value;
  F.homeScore = clampInt($('#homeScore').value);
  F.awayScore = clampInt($('#awayScore').value);
  F.pensOn = $('#pensOn').checked;
  F.penHome = clampInt($('#penHome').value);
  F.penAway = clampInt($('#penAway').value);
  F.homeSeq = $('#homeSeq').value;
  F.awaySeq = $('#awaySeq').value;
}
function clampInt(v) { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.max(0, Math.min(99, n)) : 0; }

function writeForm() {
  $('#homeGoals').value = F.homeGoals;
  $('#awayGoals').value = F.awayGoals;
  $('#homeScore').value = F.homeScore;
  $('#awayScore').value = F.awayScore;
  $('#pensOn').checked = F.pensOn;
  $('#pensPanel').classList.toggle('hidden', !F.pensOn);
  $('#penHome').value = F.penHome;
  $('#penAway').value = F.penAway;
  $('#homeSeq').value = F.homeSeq;
  $('#awaySeq').value = F.awaySeq;
  setSeg('#formatSeg', F.format);
  setSeg('#alignSeg', F.align);
  $('#scoreAuto').classList.toggle('on', !F.manualScore);
  renderClubPick('home'); renderClubPick('away');
}

function autoScore() {
  if (F.manualScore) return;
  $('#homeScore').value = countGoalLines($('#homeGoals').value);
  $('#awayScore').value = countGoalLines($('#awayGoals').value);
}

let draftTimer;
function formChanged() {
  readForm();
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraft, 400);
}
function saveDraft() {
  const d = { ...F, home: F.home ? F.home.id : null, away: F.away ? F.away.id : null, hasBg: !!state.bgBlob };
  db.setSetting('draft', d).catch(() => {});
}

function setSeg(sel, v) { $$(sel + ' button').forEach(b => b.classList.toggle('on', b.dataset.v === v)); }
$('#formatSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; F.format = b.dataset.v; setSeg('#formatSeg', F.format); formChanged(); });
$('#alignSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; F.align = b.dataset.v; setSeg('#alignSeg', F.align); formChanged(); });

['#homeGoals', '#awayGoals'].forEach(s => $(s).addEventListener('input', () => { autoScore(); formChanged(); }));
['#homeScore', '#awayScore'].forEach(s => $(s).addEventListener('input', () => {
  F.manualScore = true; $('#scoreAuto').classList.remove('on'); formChanged();
}));
$('#scoreAuto').addEventListener('click', () => {
  F.manualScore = false; $('#scoreAuto').classList.add('on'); autoScore(); formChanged();
  toast('Marcador automático: cuenta las líneas de goles');
});
['#penHome', '#penAway', '#homeSeq', '#awaySeq'].forEach(s => $(s).addEventListener('input', formChanged));
$('#pensOn').addEventListener('change', () => { $('#pensPanel').classList.toggle('hidden', !$('#pensOn').checked); formChanged(); });

$$('.seq-btns').forEach(group => group.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const input = $('#' + group.dataset.target);
  const parts = input.value.trim().split(/\s+/).filter(Boolean);
  if (b.dataset.e === '⌫') parts.pop(); else parts.push(b.dataset.e);
  input.value = parts.join(' ');
  formChanged();
}));

// ---------- Foto de fondo ----------
async function setBackground(blob, { remember = true } = {}) {
  if (state.bgURL) URL.revokeObjectURL(state.bgURL);
  state.bgBlob = blob; state.bgImg = null; state.bgURL = null; state.bgVersion++;
  if (blob) {
    state.bgURL = URL.createObjectURL(blob);
    $('#bgPreview').src = state.bgURL;
    state.bgImg = await loadImage(blob);
    if (remember) await db.setSetting('lastPhoto', blob);
  }
  $('#bgPreviewWrap').classList.toggle('hidden', !blob);
  formChanged();
}
$('#bgInput').addEventListener('change', async e => {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!f) return;
  busy(true);
  try { await setBackground(await prepareBackground(f)); }
  catch (err) { toast('No se pudo cargar la foto'); console.error(err); }
  finally { busy(false); }
});
$('#useLastPhoto').addEventListener('click', async () => {
  const b = await db.getSetting('lastPhoto');
  if (!b) { toast('Todavía no hay ninguna foto anterior'); return; }
  await setBackground(b, { remember: false });
  toast('Usando la última foto');
});
$('#bgRemove').addEventListener('click', () => setBackground(null));

// ---------- Datos para el render ----------
async function buildRenderData() {
  readForm();
  if (!F.home || !F.away) throw new Error('Elige el club local y el visitante');
  const [hImg, aImg] = await Promise.all([crestImgFor(F.home), crestImgFor(F.away)]);
  await ensureFonts();
  return {
    format: F.format, align: F.align, bgImg: state.bgImg,
    home: { name: F.home.name, color: F.home.color, color2: F.home.color2, crestImg: hImg },
    away: { name: F.away.name, color: F.away.color, color2: F.away.color2, crestImg: aImg },
    homeScore: F.homeScore, awayScore: F.awayScore,
    homeGoals: parseGoals(F.homeGoals), awayGoals: parseGoals(F.awayGoals),
    pens: F.pensOn ? { home: F.penHome, away: F.penAway, homeSeq: F.homeSeq.trim(), awaySeq: F.awaySeq.trim() } : null,
  };
}

let fontsReady = null;
function ensureFonts() {
  if (!fontsReady) {
    fontsReady = Promise.all([600, 800, 900].map(w => document.fonts.load(`${w} 40px Montserrat`, 'PENALTIS 0123456789')))
      .catch(() => {});
  }
  return fontsReady;
}

function signature() {
  readForm();
  return JSON.stringify({ ...F, home: F.home?.id + ':' + (F.home?.updatedAt || 0), away: F.away?.id + ':' + (F.away?.updatedAt || 0), bg: state.bgVersion });
}

function showPreview(blob, label) {
  if (state.previewURL) URL.revokeObjectURL(state.previewURL);
  state.previewURL = URL.createObjectURL(blob);
  $('#previewImg').src = state.previewURL;
  $('#previewLabel').textContent = label;
  $('#previewWrap').classList.remove('hidden');
}

$('#btnPreview').addEventListener('click', async () => {
  busy(true);
  try {
    const data = await buildRenderData();
    const { blob } = await renderToBlob(data);
    showPreview(blob, 'Vista previa (aún no guardada)');
    $('#previewWrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) { toast(e.message || 'Error al crear la vista previa'); console.error(e); }
  finally { busy(false); }
});

async function createImage({ scroll = true } = {}) {
  const sig = signature();
  if (state.last && state.last.sig === sig) return state.last;
  const data = await buildRenderData();
  const { blob, thumb, scale } = await renderToBlob(data);
  const snap = c => ({ id: c.id, name: c.name, color: c.color, color2: c.color2 || '', crest: c.crest, updatedAt: c.updatedAt || 0 });
  const rec = {
    id: uid(), createdAt: Date.now(),
    format: F.format, align: F.align,
    home: snap(F.home), away: snap(F.away),
    homeScore: F.homeScore, awayScore: F.awayScore, manualScore: F.manualScore,
    homeGoals: F.homeGoals, awayGoals: F.awayGoals,
    pens: F.pensOn ? { home: F.penHome, away: F.penAway, homeSeq: F.homeSeq, awaySeq: F.awaySeq } : null,
    bg: state.bgBlob || null,
    image: blob, thumb,
  };
  await db.put('history', rec);
  state.history.unshift(rec);
  state.last = { id: rec.id, sig, blob, rec };
  showPreview(blob, 'Imagen creada y guardada en el historial' + (scale < 1 ? ` (reducida al ${Math.round(scale * 100)} %)` : ''));
  if (scroll) $('#previewWrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
  renderRecent();
  return state.last;
}

$('#btnCreate').addEventListener('click', async () => {
  busy(true);
  try { await createImage(); toast('Imagen creada'); }
  catch (e) { toast(e.message || 'Error al crear la imagen'); console.error(e); }
  finally { busy(false); }
});
$('#btnSave').addEventListener('click', async () => {
  busy(true);
  let last;
  try { last = await createImage({ scroll: false }); }
  catch (e) { toast(e.message || 'Error'); console.error(e); }
  finally { busy(false); }
  if (last) await saveImage(last.blob, imageFilename(last.rec));
});
$('#btnShare').addEventListener('click', async () => {
  busy(true);
  let last;
  try { last = await createImage({ scroll: false }); }
  catch (e) { toast(e.message || 'Error'); console.error(e); }
  finally { busy(false); }
  if (last) await shareWithRetry(last.blob, imageFilename(last.rec));
});

// ================= Historial =================
async function loadHistory() {
  const all = await db.getAll('history');
  all.sort((a, b) => b.createdAt - a.createdAt);
  state.history = all;
}

function recTitle(r) {
  return `${r.home?.name || '?'} ${r.homeScore} - ${r.awayScore} ${r.away?.name || '?'}`;
}
function recPens(r) { return r.pens ? `${r.homeScore} - ${r.awayScore} (${r.pens.home}-${r.pens.away} pen.)` : ''; }

function thumbURL(blob) {
  const u = URL.createObjectURL(blob);
  state.thumbURLs.push(u);
  return u;
}
function releaseThumbs() { state.thumbURLs.forEach(u => URL.revokeObjectURL(u)); state.thumbURLs = []; }

function historyCard(r, compact = false) {
  const card = el('div', { class: 'thumb-card' });
  card.appendChild(el('button', { class: 'thumb', 'aria-label': 'Ver imagen', onclick: () => openRecord(r) },
    el('img', { src: thumbURL(r.thumb || r.image), alt: recTitle(r), loading: 'lazy' })));
  const meta = el('div', { class: 'meta' }, el('div', { class: 'title', text: recTitle(r) }));
  if (r.pens) meta.appendChild(el('div', { class: 'sub pen', text: recPens(r) }));
  meta.appendChild(el('div', { class: 'sub', text: fmtDate(r.createdAt) + ' · ' + (r.format === 'wide' ? '16:9' : '1:1') }));
  card.appendChild(meta);
  if (!compact) card.appendChild(recordButtons(r));
  return card;
}

function recordButtons(r, after) {
  return el('div', { class: 'card-btns' },
    el('button', { 'aria-label': 'Guardar', title: 'Guardar', onclick: () => { after?.(); saveImage(r.image, imageFilename(r)); } }, '⬇️'),
    el('button', { 'aria-label': 'Compartir', title: 'Compartir', onclick: () => { after?.(); shareWithRetry(r.image, imageFilename(r)); } }, '📤'),
    el('button', { 'aria-label': 'Volver a editar', title: 'Editar', onclick: () => { after?.(); editRecord(r); } }, '✏️'),
    el('button', { 'aria-label': 'Borrar', title: 'Borrar', onclick: () => { after?.(); deleteRecord(r); } }, '🗑️'),
  );
}

function openRecord(r) {
  const url = thumbURL(r.image);
  const body = el('div', {},
    el('img', { class: 'big-img', src: url, alt: recTitle(r) }),
    el('p', { class: 'muted small', text: fmtDate(r.createdAt) }));
  let sh;
  const btns = recordButtons(r, () => sh.close());
  btns.style.borderTop = '0';
  body.appendChild(btns);
  sh = openSheet({ title: recTitle(r) + (r.pens ? ` (${r.pens.home}-${r.pens.away} pen.)` : ''), body, actions: [{ label: 'Cerrar' }] });
}

async function deleteRecord(r) {
  if (!(await confirmDialog('¿Borrar esta imagen del historial?', 'Borrar', true))) return;
  await db.del('history', r.id);
  state.history = state.history.filter(x => x.id !== r.id);
  if (state.last?.id === r.id) state.last = null;
  renderRecent(); renderHistory();
  toast('Imagen borrada');
}

async function editRecord(r) {
  const pick = snap => {
    const cur = state.clubs.get(snap.id);
    return cur || { ...snap, deleted: true };
  };
  F.home = pick(r.home); F.away = pick(r.away);
  F.homeGoals = r.homeGoals || ''; F.awayGoals = r.awayGoals || '';
  F.homeScore = r.homeScore; F.awayScore = r.awayScore;
  F.manualScore = r.manualScore ?? (r.homeScore !== countGoalLines(r.homeGoals) || r.awayScore !== countGoalLines(r.awayGoals));
  F.pensOn = !!r.pens;
  F.penHome = r.pens?.home ?? 0; F.penAway = r.pens?.away ?? 0;
  F.homeSeq = r.pens?.homeSeq || ''; F.awaySeq = r.pens?.awaySeq || '';
  F.format = r.format || 'square'; F.align = r.align || 'center';
  writeForm();
  await setBackground(r.bg || null, { remember: false });
  state.last = null;
  $('#previewWrap').classList.add('hidden');
  go('home');
  toast('Formulario rellenado. Cambia lo que quieras y pulsa Crear.');
}

function renderRecent() {
  const g = $('#recentGrid');
  g.innerHTML = '';
  const items = state.history.slice(0, 6);
  if (!items.length) { g.appendChild(el('div', { class: 'empty', text: 'Aquí aparecerán tus últimas imágenes.' })); return; }
  items.forEach(r => g.appendChild(historyCard(r, true)));
}

function renderHistory() {
  const g = $('#historyGrid');
  g.innerHTML = '';
  const f = norm($('#historySearch').value);
  const items = state.history.filter(r => !f || norm(r.home?.name).includes(f) || norm(r.away?.name).includes(f));
  if (!items.length) {
    g.appendChild(el('div', { class: 'empty', text: state.history.length ? 'No hay imágenes de ese club.' : 'Todavía no has creado ninguna imagen.' }));
    return;
  }
  items.forEach(r => g.appendChild(historyCard(r)));
}
$('#historySearch').addEventListener('input', renderHistory);

// ================= Escudos =================
function stripePreviewStyle(c1, c2) {
  const a = vivid(c1);
  const b = c2 ? vivid(c2) : a;
  return `background:
    repeating-linear-gradient(-45deg, ${rgba(a, .55)} 0 10px, transparent 10px 18px, ${rgba(b, .35)} 18px 24px, transparent 24px 34px),
    linear-gradient(90deg, ${rgba(a, .35)}, #0b0d12 85%);`;
}

function fileToName(name) {
  return name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/\b\p{L}/gu, m => m.toUpperCase());
}

$('#crestInput').addEventListener('change', async e => {
  const files = Array.from(e.target.files || []);
  e.target.value = '';
  if (!files.length) return;
  busy(true);
  for (const f of files) {
    try {
      const p = await processCrest(f);
      state.pending.push({ key: uid(), file: f, name: fileToName(f.name), blob: p.blob, color: p.color, color2: '', useColor2: false, hasWhiteBg: p.hasWhiteBg, removed: false });
    } catch (err) { toast(`No se pudo leer ${f.name}`); }
  }
  busy(false);
  renderPending();
});

function renderPending() {
  const list = $('#pendingList');
  list.innerHTML = '';
  for (const p of state.pending) {
    const url = thumbURL(p.blob);
    const nameIn = el('input', { type: 'text', value: p.name, placeholder: 'Nombre del club', autocomplete: 'off', oninput: e => { p.name = e.target.value; } });
    const stripe = el('div', { class: 'stripe-prev', style: stripePreviewStyle(p.color, p.useColor2 ? p.color2 : '') });
    const updStripe = () => stripe.setAttribute('style', stripePreviewStyle(p.color, p.useColor2 ? p.color2 : ''));
    const c1 = el('input', { type: 'color', value: p.color, oninput: e => { p.color = e.target.value; updStripe(); } });
    const c2 = el('input', { type: 'color', value: p.color2 || '#ffffff', disabled: !p.useColor2, oninput: e => { p.color2 = e.target.value; updStripe(); } });
    const chk = el('input', { type: 'checkbox', class: 'check', onchange: e => { p.useColor2 = e.target.checked; c2.disabled = !p.useColor2; if (p.useColor2 && !p.color2) p.color2 = c2.value; updStripe(); } });
    chk.checked = p.useColor2;
    const actions = el('div', { class: 'pend-actions' });
    if (!p.removed) actions.appendChild(el('button', {
      class: 'btn btn-small ' + (p.hasWhiteBg ? 'btn-accent' : 'btn-secondary'), onclick: async () => {
        busy(true);
        try {
          const r = await processCrest(p.file, { removeWhite: true });
          p.blob = r.blob; p.color = r.color; p.removed = true; p.hasWhiteBg = false;
          renderPending(); toast('Fondo blanco quitado');
        } finally { busy(false); }
      },
    }, '🪄 Quitar fondo blanco'));
    actions.appendChild(el('button', { class: 'btn btn-ghost btn-small', onclick: () => { state.pending = state.pending.filter(x => x !== p); renderPending(); } }, '✕ Quitar'));
    list.appendChild(el('div', { class: 'pend' },
      el('div', { class: 'pend-top' }, el('div', { class: 'checker' }, el('img', { src: url, alt: '' })), nameIn),
      el('div', { class: 'color-row' },
        el('label', {}, 'Color', c1),
        el('label', {}, chk, 'Secundario', c2)),
      stripe, actions));
  }
  $('#savePending').classList.toggle('hidden', !state.pending.length);
  $('#savePending').textContent = state.pending.length > 1 ? `💾 Guardar ${state.pending.length} escudos` : '💾 Guardar escudo';
}

$('#savePending').addEventListener('click', async () => {
  const bad = state.pending.find(p => !p.name.trim());
  if (bad) { toast('Falta el nombre de algún club'); return; }
  busy(true);
  try {
    for (const p of state.pending) {
      const club = { id: uid(), name: p.name.trim(), color: p.color, color2: p.useColor2 ? p.color2 : '', crest: p.blob, createdAt: Date.now(), updatedAt: Date.now() };
      await db.put('clubs', club);
    }
    const n = state.pending.length;
    state.pending = [];
    await loadClubs();
    renderPending(); renderClubList(); renderClubPick('home'); renderClubPick('away');
    toast(n > 1 ? `${n} clubes guardados` : 'Club guardado');
  } catch (e) { toast('Error al guardar'); console.error(e); }
  finally { busy(false); }
});

function renderClubList() {
  const list = $('#clubList');
  list.innerHTML = '';
  $('#clubCount').textContent = state.clubs.size;
  const items = sortedClubs($('#clubSearch').value);
  if (!items.length) {
    list.appendChild(el('div', { class: 'empty', text: state.clubs.size ? 'Sin resultados' : 'Aún no hay clubes guardados.' }));
    return;
  }
  for (const c of items) {
    list.appendChild(el('div', { class: 'club-row' },
      el('div', { class: 'club-main' }, el('img', { src: crestURLFor(c), alt: '' }), el('span', { class: 'name', text: c.name }), colorDots(c)),
      el('div', { class: 'club-btns' },
        el('button', { class: 'btn btn-secondary', onclick: () => changeCrest(c) }, '🛡️ Escudo'),
        el('button', { class: 'btn btn-secondary', onclick: () => changeColor(c) }, '🎨 Color'),
        el('button', { class: 'btn btn-secondary', onclick: () => renameClub(c) }, '✏️ Nombre'),
        el('button', { class: 'btn btn-danger', onclick: () => deleteClub(c) }, '🗑️ Borrar'))));
  }
}
$('#clubSearch').addEventListener('input', renderClubList);

async function updateClub(c, changes) {
  const nc = { ...c, ...changes, updatedAt: Date.now() };
  await db.put('clubs', nc);
  await loadClubs();
  for (const side of ['home', 'away']) if (F[side]?.id === c.id) F[side] = state.clubs.get(c.id);
  renderClubList(); renderClubPick('home'); renderClubPick('away');
  state.last = null;
}

function changeCrest(c) {
  const input = el('input', { type: 'file', accept: 'image/png,image/*' });
  input.addEventListener('change', async () => {
    const f = input.files && input.files[0];
    if (!f) return;
    busy(true);
    let p;
    try { p = await processCrest(f); } catch { busy(false); toast('No se pudo leer el archivo'); return; }
    busy(false);
    const url = thumbURL(p.blob);
    let blob = p.blob, color = p.color;
    const img = el('img', { src: url, alt: '' });
    const body = el('div', {},
      el('div', { class: 'pend-top' }, el('div', { class: 'checker' }, img), el('div', { class: 'muted small', text: 'Nuevo escudo para ' + c.name })));
    const keepColor = el('input', { type: 'checkbox', class: 'check' });
    keepColor.checked = true;
    body.appendChild(el('div', { class: 'color-row' }, el('label', {}, keepColor, 'Mantener el color actual')));
    const rm = el('button', { class: 'btn btn-secondary btn-small wide-btn', onclick: async () => {
      busy(true);
      try { const r = await processCrest(f, { removeWhite: true }); blob = r.blob; color = r.color; img.src = thumbURL(blob); rm.disabled = true; }
      finally { busy(false); }
    } }, '🪄 Quitar fondo blanco');
    body.appendChild(el('div', { class: 'pend-actions' }, rm));
    openSheet({ title: 'Cambiar escudo', body, actions: [
      { label: 'Cancelar' },
      { label: 'Guardar', cls: 'btn-accent', onClick: async () => { await updateClub(c, keepColor.checked ? { crest: blob } : { crest: blob, color }); toast('Escudo cambiado'); } },
    ] });
  });
  input.click();
}

function changeColor(c) {
  let color = c.color, color2 = c.color2 || '', use2 = !!c.color2;
  const stripe = el('div', { class: 'stripe-prev', style: stripePreviewStyle(color, use2 ? color2 : '') });
  const upd = () => stripe.setAttribute('style', stripePreviewStyle(color, use2 ? color2 : ''));
  const c1 = el('input', { type: 'color', value: color, oninput: e => { color = e.target.value; upd(); } });
  const c2 = el('input', { type: 'color', value: color2 || '#ffffff', disabled: !use2, oninput: e => { color2 = e.target.value; upd(); } });
  const chk = el('input', { type: 'checkbox', class: 'check', onchange: e => { use2 = e.target.checked; c2.disabled = !use2; if (use2 && !color2) color2 = c2.value; upd(); } });
  chk.checked = use2;
  const body = el('div', {},
    el('div', { class: 'club-main' }, el('img', { src: crestURLFor(c), alt: '' }), el('span', { class: 'name', text: c.name })),
    el('div', { class: 'color-row' }, el('label', {}, 'Principal', c1), el('label', {}, chk, 'Secundario', c2)),
    stripe,
    el('p', { class: 'muted small', text: 'El secundario se usa cuando este club juega de visitante contra un club de color parecido.' }));
  openSheet({ title: 'Color del club', body, actions: [
    { label: 'Cancelar' },
    { label: 'Guardar', cls: 'btn-accent', onClick: async () => { await updateClub(c, { color, color2: use2 ? color2 : '' }); toast('Color guardado'); } },
  ] });
}

async function renameClub(c) {
  const n = await promptDialog('Nuevo nombre', c.name);
  if (!n || n === c.name) return;
  await updateClub(c, { name: n });
  toast('Nombre cambiado');
}

async function deleteClub(c) {
  if (!(await confirmDialog(`¿Borrar «${c.name}»? Las imágenes del historial se mantienen.`, 'Borrar', true))) return;
  await db.del('clubs', c.id);
  for (const side of ['home', 'away']) if (F[side]?.id === c.id) { F[side] = null; }
  await loadClubs();
  renderClubList(); renderClubPick('home'); renderClubPick('away');
  toast('Club borrado');
}

// ================= Copia de seguridad =================
async function exportBackup() {
  busy(true);
  try {
    const clubs = await db.getAll('clubs');
    const history = await db.getAll('history');
    const parts = [`{"app":"x21-images","version":1,"exportedAt":${Date.now()},"clubs":[`];
    for (let i = 0; i < clubs.length; i++) {
      const c = clubs[i];
      parts.push((i ? ',' : '') + JSON.stringify({ ...c, crest: c.crest ? await blobToDataURL(c.crest) : null }));
    }
    parts.push('],"history":[');
    for (let i = 0; i < history.length; i++) {
      const h = history[i];
      const out = { ...h };
      out.image = h.image ? await blobToDataURL(h.image) : null;
      out.thumb = h.thumb ? await blobToDataURL(h.thumb) : null;
      out.bg = h.bg ? await blobToDataURL(h.bg) : null;
      out.home = { ...h.home, crest: h.home?.crest ? await blobToDataURL(h.home.crest) : null };
      out.away = { ...h.away, crest: h.away?.crest ? await blobToDataURL(h.away.crest) : null };
      parts.push((i ? ',' : '') + JSON.stringify(out));
    }
    parts.push(']}');
    const blob = new Blob(parts, { type: 'application/json' });
    const d = new Date();
    const name = `x21-images-copia-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
    busy(false);
    let r = 'downloaded';
    if (isIOS) {
      // En iPhone: hoja de compartir → «Guardar en Archivos».
      r = await shareBlob(blob, name, 'Copia X21 Images');
      if (r === 'needtap') {
        await new Promise(res => openSheet({ title: 'Copia lista', body: el('p', { class: 'muted', text: 'Toca «Guardar copia» y elige «Guardar en Archivos».' }),
          actions: [{ label: 'Cerrar', onClick: () => res() }, { label: 'Guardar copia', cls: 'btn-accent', onClick: async () => { r = await shareBlob(blob, name); res(); } }], onClose: res }));
      }
    } else downloadBlob(blob, name);
    if (r !== 'cancel' && r !== 'needtap') {
      await db.setSetting('lastExport', Date.now());
      updateBackupInfo();
      toast(`Copia exportada (${clubs.length} clubes, ${history.length} imágenes)`);
    }
  } catch (e) { busy(false); toast('Error al exportar'); console.error(e); }
}

$('#importInput').addEventListener('change', async e => {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!f) return;
  let data;
  try { data = JSON.parse(await f.text()); } catch { toast('El archivo no es una copia válida'); return; }
  if (!data || data.app !== 'x21-images') { toast('El archivo no es una copia de X21 Images'); return; }
  const nc = (data.clubs || []).length, nh = (data.history || []).length;
  if (!(await confirmDialog(`Importar ${nc} clubes y ${nh} imágenes. Los que ya existan se actualizarán y no se borrará nada. ¿Continuar?`, 'Importar'))) return;
  busy(true);
  try {
    for (const c of data.clubs || []) {
      await db.put('clubs', { ...c, crest: c.crest ? await dataURLToBlob(c.crest) : null });
    }
    for (const h of data.history || []) {
      const rec = { ...h };
      rec.image = h.image ? await dataURLToBlob(h.image) : null;
      rec.thumb = h.thumb ? await dataURLToBlob(h.thumb) : null;
      rec.bg = h.bg ? await dataURLToBlob(h.bg) : null;
      rec.home = { ...h.home, crest: h.home?.crest ? await dataURLToBlob(h.home.crest) : null };
      rec.away = { ...h.away, crest: h.away?.crest ? await dataURLToBlob(h.away.crest) : null };
      if (rec.image) await db.put('history', rec);
    }
    await loadClubs(); await loadHistory();
    renderClubList(); renderRecent(); renderHistory(); renderClubPick('home'); renderClubPick('away');
    toast('Copia importada');
  } catch (err) { toast('Error al importar'); console.error(err); }
  finally { busy(false); }
});

async function updateBackupInfo() {
  const last = await db.getSetting('lastExport');
  $('#lastExportText').textContent = last ? `Última copia: ${fmtDate(last)}` : 'Aún no has hecho ninguna copia.';
  const hasData = state.clubs.size > 0 || state.history.length > 0;
  const old = !last || Date.now() - last > 7 * DAY;
  const dismissed = sessionStorage.getItem('backupDismissed') === '1';
  $('#backupBanner').classList.toggle('hidden', !(hasData && old) || dismissed);
  $('#backupBannerText').textContent = last
    ? `Hace ${Math.floor((Date.now() - last) / DAY)} días de tu última copia.`
    : 'Aún no has hecho ninguna copia de tus datos.';
}
$('#backupBannerClose').addEventListener('click', () => { sessionStorage.setItem('backupDismissed', '1'); $('#backupBanner').classList.add('hidden'); });

async function requestPersist() {
  const t = $('#persistText');
  try {
    if (navigator.storage && navigator.storage.persist) {
      let p = await navigator.storage.persisted();
      if (!p) p = await navigator.storage.persist();
      t.textContent = p ? 'Almacenamiento persistente: activado ✅' : 'Almacenamiento persistente: no concedido por el navegador (haz copias).';
    } else t.textContent = 'Este navegador no permite pedir almacenamiento persistente (haz copias).';
  } catch { t.textContent = ''; }
}

// ================= Service worker =================
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('sw.js').then(reg => {
    const notify = w => toast('Hay una versión nueva', { label: 'Actualizar', onClick: () => w.postMessage('skipWaiting') });
    if (reg.waiting && navigator.serviceWorker.controller) notify(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w && w.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) notify(w);
      });
    });
  }).catch(err => console.warn('SW', err));
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloading) { reloading = true; location.reload(); } });
}

// ================= Inicio =================
async function init() {
  try {
    await loadClubs();
    await loadHistory();
    const d = await db.getSetting('draft');
    if (d) {
      Object.assign(F, d);
      F.home = d.home ? state.clubs.get(d.home) || null : null;
      F.away = d.away ? state.clubs.get(d.away) || null : null;
      if (d.hasBg) {
        const b = await db.getSetting('lastPhoto');
        if (b) await setBackground(b, { remember: false });
      }
    }
  } catch (e) {
    console.error(e);
    toast('No se pudo abrir el almacenamiento');
  }
  writeForm();
  renderRecent();
  renderClubList();
  updateBackupInfo();
  requestPersist();
  ensureFonts();
  registerSW();
}
init();

// Para pruebas automáticas
window.__x21 = { state, db, go, createImage, loadClubs, renderClubList, renderClubPick, writeForm, setBackground, buildRenderData };
