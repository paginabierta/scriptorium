// Enlaces y archivos: una bandeja que se ve igual en el celular, la tablet y el computador.
// Guardas un link (o un texto, o archivos) en un aparato y aparece en los otros con la sincronización de Drive.
// También recibe lo que compartes desde otras apps (WhatsApp, Chrome…) con el menú «Compartir».
import * as db from '../db.js';
import * as drive from '../drive.js';
import * as sync from '../sync.js';
import {
  S, $, $$, esc, icon, save, live, hace, toast, dialog, confirmDialog, askText, downloadBlob, refresh, page, PALETA,
} from '../core.js';

/* ---------- Este aparato ---------- */
const DEV_KEY = 'scr.device';
const SEEN_KEY = 'scr.linksSeen';
function guessDevice() {
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return /Mobile/i.test(ua) ? 'Celular' : 'Tablet';
  if (/iPhone/i.test(ua)) return 'Celular';
  if (/iPad/i.test(ua)) return 'Tablet';
  return 'Computador';
}
export function deviceName() {
  try { return localStorage.getItem(DEV_KEY) || guessDevice(); } catch { return guessDevice(); }
}
function setDeviceName(n) { try { localStorage.setItem(DEV_KEY, n); } catch { /* sin almacenamiento */ } }
function seenAt() { try { return Number(localStorage.getItem(SEEN_KEY) || 0); } catch { return 0; } }
function markSeen() { try { localStorage.setItem(SEEN_KEY, String(Date.now())); } catch { /* nada */ } }

/* ---------- Categorías ---------- */
const CATS_INICIALES = [
  ['reuniones', 'Reuniones', '#2F5D7C'], ['parroquia', 'Parroquia', '#7A2E2A'], ['universidad', 'Universidad', '#4F6B3A'],
  ['emisora', 'Emisora', '#9A4E2B'], ['para-leer', 'Para leer', '#5B4A7A'], ['varios', 'Varios', '#6B6257'],
];
export async function seedLinkCats() {
  if (live('lcats').length || S.lcats.size) return [];
  const now = Date.now();
  return CATS_INICIALES.map(([key, name, color], i) => ({ id: 'lc-ini-' + key, type: 'lcat', name, color, order: i, created: now, updated: 1, seed: true }));
}
export const cats = () => live('lcats').sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
const catById = (id) => S.lcats.get(id);
function catByKey(key) { return S.lcats.get('lc-ini-' + key) && !S.lcats.get('lc-ini-' + key).deleted ? S.lcats.get('lc-ini-' + key) : null; }
function fallbackCat() { return catByKey('varios') || cats()[cats().length - 1] || null; }

/* ---------- Links ---------- */
export const links = () => live('links');
const URL_RE = /https?:\/\/[^\s<>"'«»]+/i;
const isHttp = (u) => /^https?:\/\//i.test(u || '');
function cleanUrl(u) { return (u || '').replace(/[),.;:!?¡¿*_]+$/, ''); }
export function extractUrl(text) { const m = String(text || '').match(URL_RE); return m ? cleanUrl(m[0]) : ''; }
function host(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } }

function smartTitle(u) {
  const h = host(u);
  let p = '';
  try { p = new URL(u).pathname; } catch { /* nada */ }
  if (h === 'meet.google.com') return 'Reunión de Meet';
  if (h.endsWith('zoom.us')) return 'Reunión de Zoom';
  if (h === 'teams.microsoft.com' || h === 'teams.live.com') return 'Reunión de Teams';
  if (h === 'youtu.be' || h.endsWith('youtube.com')) return 'Video de YouTube';
  if (h === 'docs.google.com') return p.startsWith('/spreadsheets') ? 'Hoja de cálculo de Google' : p.startsWith('/presentation') ? 'Presentación de Google' : p.startsWith('/forms') ? 'Formulario de Google' : 'Documento de Google';
  if (h === 'forms.gle') return 'Formulario de Google';
  if (h === 'drive.google.com') return 'Archivo de Drive';
  if (h === 'chat.whatsapp.com') return 'Grupo de WhatsApp';
  if (h.endsWith('facebook.com') || h === 'fb.watch') return 'Publicación de Facebook';
  if (h.endsWith('instagram.com')) return 'Publicación de Instagram';
  return h || 'Enlace';
}
function guessCat(u, text = '') {
  const h = host(u);
  const t = `${h} ${text}`.toLowerCase();
  if (/meet\.google|zoom\.us|teams\.(microsoft|live)|reuni[oó]n|laudes|conexi[oó]n/.test(t)) return catByKey('reuniones');
  if (/udi\.edu|universidad|campus|moodle|parcial|tutor/.test(t)) return catByKey('universidad');
  if (/emisora|renacer|radio/.test(t)) return catByKey('emisora');
  if (/parroquia|di[oó]cesis|catequesis|misa|vicar[ií]a|arciprest/.test(t)) return catByKey('parroquia');
  return null;
}
// Título y nota a partir del texto compartido (p. ej. un mensaje de WhatsApp): la primera línea con sentido, sin el link
function splitText(text) {
  return String(text || '').split(/\n+/).map(l => l.replace(URL_RE, '').replace(/[*_~]/g, '').replace(/\s+/g, ' ').trim()).filter(l => l.length > 1);
}
const clip = (t, n = 80) => t.length > n ? t.slice(0, n - 3).trimEnd() + '…' : t;

// Arma un registro a partir de lo que llegue (link, texto pegado o compartido)
export function draftFromInput({ title = '', text = '', url = '' } = {}) {
  const u = cleanUrl(url || extractUrl(text) || extractUrl(title));
  const lines = splitText(text);
  const given = title && !URL_RE.test(title) ? title.trim() : '';
  let t, noteLines;
  if (given) { t = given; noteLines = lines; }
  else if (lines.length) { t = clip(lines[0]); noteLines = lines[0].length > 80 ? lines : lines.slice(1); }
  else { t = u ? smartTitle(u) : ''; noteLines = []; }
  const note = noteLines.join('\n');
  const cat = guessCat(u, `${t} ${note}`) || fallbackCat();
  return { title: t || 'Sin título', url: u, note, catId: cat?.id || '' };
}

export async function addLink(d, { silentSync = false } = {}) {
  const now = Date.now();
  const rec = {
    id: db.uid('l'), type: 'link', kind: d.kind || (d.url ? 'url' : 'nota'),
    title: (d.title || '').trim() || 'Sin título', url: d.url || '', note: d.note || '', when: d.when || '',
    catId: d.catId || fallbackCat()?.id || '', pinned: !!d.pinned, from: deviceName(), created: now,
    ...(d.file ? { fileName: d.file.name, mime: d.file.type || '', size: d.file.size, pendingUpload: true } : {}),
  };
  await save(rec);
  if (!silentSync) sync.schedule(600);
  refresh();
  return rec;
}

/* ---------- Archivos ---------- */
const MB = 1024 * 1024;
const fmtSize = (n) => !n ? '' : n < 1024 ? `${n} B` : n < MB ? `${Math.round(n / 1024)} KB` : `${(n / MB).toFixed(n < 10 * MB ? 1 : 0)} MB`;
const previewable = (mime) => /^(image\/|application\/pdf|text\/plain|audio\/|video\/)/.test(mime || '');

export async function addFiles(files, extra = {}) {
  const list = [...files];
  if (!list.length) return [];
  const big = list.filter(f => f.size > 150 * MB);
  if (big.length && !await confirmDialog('Archivos grandes', `${big.map(f => f.name).join(', ')} pesa${big.length > 1 ? 'n' : ''} mucho. Subirlo a Drive puede tardar y gastar datos. ¿Seguir?`, { okLabel: 'Subir igual' })) return [];
  const recs = [];
  for (const f of list) {
    const rec = await addLink({ kind: 'archivo', title: f.name.replace(/\.[^.]+$/, '') || f.name, file: f, catId: extra.catId, pinned: false }, { silentSync: true });
    await db.putFile(rec.id, f);
    recs.push(rec);
  }
  syncLinkFiles();
  return recs;
}

let uploading = false;
export async function syncLinkFiles() {
  if (uploading || !drive.isConnected() || !drive.hasValidToken() || !navigator.onLine) return;
  uploading = true;
  try {
    for (const l of links()) {
      if (l.kind !== 'archivo' || l.driveId || !l.pendingUpload) continue;
      const blob = await db.getFile(l.id);
      if (!blob) continue;
      try {
        l.driveId = await drive.uploadFile(l.fileName || l.title, blob, 'Archivos');
        delete l.pendingUpload;
        await save(l);
        sync.schedule(600);
        if (location.hash.startsWith('#/enlaces')) render();
      } catch (e) { console.error(e); /* se reintenta en la próxima sincronización */ }
    }
  } finally { uploading = false; }
}

async function fileBlob(l) {
  let blob = await db.getFile(l.id);
  if (blob) return blob;
  if (!l.driveId) throw new Error(l.pendingUpload ? `Este archivo aún se está subiendo desde el ${l.from || 'otro aparato'}.` : 'Este archivo no está en Drive.');
  if (!drive.hasValidToken()) await drive.signIn({ silent: true });
  toast('Descargando de Drive…');
  blob = await drive.downloadFile(l.driveId);
  try { await db.putFile(l.id, blob); } catch { /* sin espacio: igual se abre */ }
  return blob;
}

async function openFile(l, { forceDownload = false } = {}) {
  // La ventana se abre en el mismo toque para que el navegador no la bloquee
  const wantsView = !forceDownload && previewable(l.mime);
  const w = wantsView ? window.open('', '_blank') : null;
  try {
    const raw = await fileBlob(l);
    const blob = l.mime && raw.type !== l.mime ? new Blob([raw], { type: l.mime }) : raw;
    if (w) { w.location.href = URL.createObjectURL(blob); }
    else downloadBlob(blob, l.fileName || l.title);
  } catch (e) { w?.close(); toast(e.message); }
}

/* ---------- Bandeja de «Compartir» (la deja el service worker) ---------- */
const SHARE_CACHE = 'scr-share';
export async function takeShared() {
  if (!('caches' in window)) return null;
  try {
    const c = await caches.open(SHARE_CACHE);
    const metaRes = await c.match('share-meta');
    if (!metaRes) return null;
    const meta = await metaRes.json();
    const files = [];
    for (const f of meta.files || []) {
      const r = await c.match(f.key);
      if (r) files.push(new File([await r.blob()], f.name, { type: f.type }));
    }
    await caches.delete(SHARE_CACHE);
    return { ...meta, files };
  } catch (e) { console.error(e); return null; }
}

/* ---------- Pantalla ---------- */
const ui = { cat: 'todas', q: '', draft: '', justSaved: null, runSync: null };

function catDot(c) { return c ? `<span class="dot" style="background:${esc(c.color)}"></span>` : ''; }
function kindIcon(l) {
  if (l.kind === 'archivo') return icon('pagina', 18);
  if (l.kind === 'nota') return icon('texto', 18);
  const h = host(l.url);
  if (/meet\.google|zoom\.us|teams\./.test(h)) return icon('video', 18);
  return icon('enlace', 18);
}
function sub(l) {
  if (l.kind === 'archivo') return [l.fileName, fmtSize(l.size), l.pendingUpload ? (l.from === deviceName() ? 'subiendo a Drive…' : 'aún subiendo') : ''].filter(Boolean).join(' · ');
  if (l.kind === 'nota') return (l.note || '').slice(0, 120);
  return host(l.url);
}

function rowHtml(l, { compact = false } = {}) {
  const c = catById(l.catId);
  const fresh = l.from !== deviceName() && l.created > seenAt();
  const mainAction = l.kind === 'archivo' ? `<button type="button" class="btn sm primary" data-open="${l.id}">Abrir</button>`
    : isHttp(l.url) ? `<a class="btn sm primary" href="${esc(l.url)}" target="_blank" rel="noopener" data-visit="${l.id}">Abrir</a>`
    : `<button type="button" class="btn sm" data-copy="${l.id}">Copiar</button>`;
  return `<div class="lk-row${fresh ? ' fresh' : ''}${ui.justSaved === l.id ? ' just' : ''}" data-id="${l.id}">
    <span class="lk-ic" style="--c:${esc(c?.color || '#6B6257')}">${kindIcon(l)}</span>
    <button type="button" class="lk-main" data-edit="${l.id}" aria-label="Editar ${esc(l.title)}">
      <span class="lk-title">${l.pinned ? `<span class="lk-pin" title="Fijado">${icon('marca', 12)}</span>` : ''}${esc(l.title)}</span>
      ${l.when ? `<span class="lk-when">${icon('reloj', 12)}${esc(l.when)}</span>` : ''}
      <span class="lk-sub">${esc(sub(l))}</span>
      ${compact ? '' : `<span class="lk-meta">${c ? `${catDot(c)}${esc(c.name)} · ` : ''}${fresh ? '<strong>Nuevo</strong> · ' : ''}desde ${esc(l.from || '—')} · ${esc(hace(l.created))}</span>`}
    </button>
    <span class="lk-acts">
      ${mainAction}
      ${l.kind !== 'archivo' && (l.url || l.note) && isHttp(l.url) ? `<button type="button" class="icon-btn sm" data-copy="${l.id}" aria-label="Copiar" title="Copiar">${icon('copiar', 15)}</button>` : ''}
      <button type="button" class="icon-btn sm" data-more="${l.id}" aria-label="Más opciones" title="Más opciones">${icon('puntos', 15)}</button>
    </span>
  </div>`;
}

export function viewEnlaces(arg = '', { runSync } = {}) {
  ui.runSync = runSync || ui.runSync;
  if (arg === 'compartido') { history.replaceState(null, '', '#/enlaces'); receiveShared(); }
  else if (arg && S.lcats.has(arg)) ui.cat = arg;
  render();
  const timer = setInterval(() => { if (document.visibilityState === 'visible') ui.runSync?.(); }, 30000);
  page.cleanup = () => { clearInterval(timer); markSeen(); refresh(); };
}

function filtered() {
  const q = ui.q.toLowerCase().trim();
  return links().filter(l => {
    if (ui.cat !== 'todas' && l.catId !== ui.cat) return false;
    if (!q) return true;
    return `${l.title} ${l.url} ${l.note} ${l.when} ${l.fileName || ''}`.toLowerCase().includes(q);
  }).sort((a, b) => (b.pinned - a.pinned) || (b.created - a.created));
}

function render() {
  const v = $('#view');
  if (!v || !location.hash.startsWith('#/enlaces')) return;
  const all = links();
  const list = filtered();
  const pinned = list.filter(l => l.pinned);
  const rest = list.filter(l => !l.pinned);
  const fresh = all.filter(l => l.from !== deviceName() && l.created > seenAt()).length;
  const counts = new Map();
  all.forEach(l => counts.set(l.catId, (counts.get(l.catId) || 0) + 1));
  const connected = drive.isConnected();
  const focused = document.activeElement?.id;

  v.innerHTML = `<div class="page narrow lk-page">
    <header class="page-head">
      <div>
        <div class="eyebrow">Este aparato: <button type="button" class="linklike" id="devBtn">${esc(deviceName())} ${icon('lapiz', 12)}</button></div>
        <h1 class="display">Enlaces y archivos</h1>
        <p class="lead">Lo que guardes aquí aparece en tu celular, tu tablet y tu computador.${fresh ? ` <strong>${fresh} nuevo${fresh > 1 ? 's' : ''} de otro aparato.</strong>` : ''}</p>
      </div>
      <div class="head-actions">
        <button type="button" class="btn" id="lkSync">${icon('repaso', 14)}Actualizar</button>
      </div>
    </header>
    ${connected ? '' : `<section class="card warn-card"><p>Para que tus enlaces pasen de un aparato a otro, conecta Google Drive en <a href="#/ajustes">Ajustes</a>. Mientras tanto se guardan solo aquí.</p></section>`}

    <section class="card lk-add" id="lkDrop">
      <label class="sr" for="lkInput">Pega un link o escribe algo</label>
      <textarea id="lkInput" rows="2" placeholder="Pega aquí un link, o escribe lo que quieras pasar al otro aparato…">${esc(ui.draft)}</textarea>
      <div class="lk-add-row">
        <button type="button" class="btn sm" id="lkPaste">${icon('copiar', 13)}Pegar</button>
        <label class="btn sm" for="lkFiles">${icon('subir', 13)}Archivos</label>
        <input type="file" id="lkFiles" multiple hidden>
        <select id="lkCat" aria-label="Categoría">
          <option value="">Categoría automática</option>
          ${cats().map(c => `<option value="${c.id}"${ui.cat === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}
        </select>
        <button type="button" class="btn sm primary" id="lkSave">${icon('mas', 13)}Guardar</button>
      </div>
      <p class="hint lk-tip">En el celular también puedes tocar <strong>Compartir → Scriptorium</strong> desde WhatsApp o Chrome. En el computador puedes arrastrar archivos aquí.</p>
    </section>

    <div class="lk-filters">
      <div class="lk-chips" role="tablist" aria-label="Categorías">
        <button type="button" class="lk-chip${ui.cat === 'todas' ? ' on' : ''}" data-cat="todas">Todas <small>${all.length || ''}</small></button>
        ${cats().map(c => `<button type="button" class="lk-chip${ui.cat === c.id ? ' on' : ''}" data-cat="${c.id}">${catDot(c)}${esc(c.name)} <small>${counts.get(c.id) || ''}</small></button>`).join('')}
        <button type="button" class="lk-chip ghost" id="lkCats" title="Editar categorías">${icon('lapiz', 13)}</button>
      </div>
      <div class="search lk-search">${icon('buscar')}<label class="sr" for="lkQ">Buscar enlaces</label><input id="lkQ" type="search" placeholder="Buscar…" value="${esc(ui.q)}" autocomplete="off"></div>
    </div>

    ${pinned.length ? `<section class="card"><h2 class="card-title">Fijados</h2><div class="lk-list">${pinned.map(l => rowHtml(l)).join('')}</div></section>` : ''}
    <section class="card">
      ${pinned.length ? '<h2 class="card-title">Lo demás</h2>' : ''}
      ${rest.length ? `<div class="lk-list">${rest.map(l => rowHtml(l)).join('')}</div>`
        : `<p class="empty">${all.length ? (ui.q ? `Nada con «${esc(ui.q)}».` : 'Nada en esta categoría.') : 'Aún no hay nada. Pega arriba el link de una reunión o de una página, y fíjalo si lo usas seguido (como el de las laudes de los jueves).'}</p>`}
    </section>
  </div>`;

  bind();
  if (focused === 'lkQ') { const q = $('#lkQ'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  if (focused === 'lkInput') { const i = $('#lkInput'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
}

function bind() {
  const input = $('#lkInput');
  input.addEventListener('input', () => { ui.draft = input.value; });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && window.innerWidth > 900) { e.preventDefault(); saveDraft(); } });
  $('#lkSave').addEventListener('click', saveDraft);
  $('#lkPaste').addEventListener('click', async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (!t) return toast('El portapapeles está vacío.');
      ui.draft = ui.draft ? `${ui.draft}\n${t}` : t;
      input.value = ui.draft; input.focus();
    } catch { toast('No pude leer el portapapeles. Mantén presionado el cuadro y toca «Pegar».'); }
  });
  $('#lkFiles').addEventListener('change', async (e) => {
    const n = e.target.files.length;
    const recs = await addFiles(e.target.files, { catId: $('#lkCat').value || undefined });
    if (recs.length) { toast(`${n === 1 ? 'Archivo guardado' : n + ' archivos guardados'}. Subiendo a Drive…`); ui.justSaved = recs[0].id; render(); }
  });
  const drop = $('#lkDrop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', async (e) => {
    e.preventDefault(); drop.classList.remove('over');
    if (e.dataTransfer.files?.length) {
      const recs = await addFiles(e.dataTransfer.files, { catId: $('#lkCat').value || undefined });
      if (recs.length) { toast(`${recs.length === 1 ? 'Archivo guardado' : recs.length + ' archivos guardados'}.`); render(); }
    } else {
      const t = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
      if (t) { ui.draft = t; saveDraft(); }
    }
  });
  $('#lkSync').addEventListener('click', async () => {
    if (!drive.isConnected()) { location.hash = '#/ajustes'; return; }
    const b = $('#lkSync'); b.disabled = true;
    try { if (!drive.hasValidToken()) await drive.signIn({ silent: true }); await ui.runSync?.(); syncLinkFiles(); toast('Al día.'); }
    catch (e) { toast(e.message); }
    finally { render(); }
  });
  $('#devBtn').addEventListener('click', async () => {
    const n = await askText('¿Cómo se llama este aparato?', { label: 'Así aparecerá en lo que guardes desde aquí', value: deviceName(), placeholder: 'Celular, Tablet, Computador…' });
    if (n) { setDeviceName(n); render(); }
  });
  $$('[data-cat]').forEach(b => b.addEventListener('click', () => { ui.cat = b.dataset.cat; render(); }));
  $('#lkCats').addEventListener('click', editCats);
  const q = $('#lkQ');
  q.addEventListener('input', () => { ui.q = q.value; render(); });
  bindRows($('#view'));
}

export function bindRows(root) {
  root.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => openFile(S.links.get(b.dataset.open))));
  root.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', () => copyLink(S.links.get(b.dataset.copy))));
  root.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => editLink(S.links.get(b.dataset.edit))));
  root.querySelectorAll('[data-more]').forEach(b => b.addEventListener('click', () => menu(S.links.get(b.dataset.more))));
  root.querySelectorAll('[data-visit]').forEach(a => a.addEventListener('click', () => { const l = S.links.get(a.dataset.visit); if (l) { l.lastOpened = Date.now(); save(l, { touch: false }); } }));
}

async function saveDraft() {
  const text = ui.draft.trim();
  if (!text) { $('#lkInput')?.focus(); return; }
  const d = draftFromInput({ text });
  const chosen = $('#lkCat')?.value;
  if (chosen) d.catId = chosen;
  const rec = await addLink(d);
  ui.draft = ''; ui.justSaved = rec.id;
  toast(`Guardado${catById(rec.catId) ? ' en ' + catById(rec.catId).name : ''}. Ya va para tus otros aparatos.`);
  render();
}

async function receiveShared() {
  const sh = await takeShared();
  if (!sh) return;
  let first = null;
  if (sh.files?.length) {
    const recs = await addFiles(sh.files);
    first = recs[0];
    if (recs.length) toast(`${recs.length === 1 ? 'Archivo guardado' : recs.length + ' archivos guardados'}. Subiendo a Drive…`);
  }
  if (sh.url || sh.text || (sh.title && !sh.files?.length)) {
    const d = draftFromInput({ title: sh.title, text: sh.text, url: sh.url });
    const rec = await addLink(d);
    first = first || rec;
    toast(`Guardado${catById(rec.catId) ? ' en ' + catById(rec.catId).name : ''}. Ya va para tus otros aparatos.`);
    ui.justSaved = rec.id;
    render();
    // Ofrece ajustar en un toque (título, categoría, fijar)
    setTimeout(() => editLink(rec, { justShared: true }), 250);
    return;
  }
  if (first) { ui.justSaved = first.id; render(); }
}

async function copyLink(l) {
  if (!l) return;
  const t = l.url || l.note || l.title;
  try { await navigator.clipboard.writeText(t); toast('Copiado.'); }
  catch { await dialog({ title: 'Copiar', body: `<label class="field"><span>Mantén presionado para copiar</span><textarea rows="3" readonly>${esc(t)}</textarea></label>` }); }
}

// Menú «⋯» de cada elemento
async function menu(l) {
  if (!l) return;
  const opts = [
    l.kind === 'archivo' && ['download', 'descargar', 'Descargar'],
    (l.url || l.note) && ['copy', 'copiar', 'Copiar'],
    navigator.share && isHttp(l.url) && ['share', 'compartir', 'Enviar a otra app'],
    ['pin', 'marca', l.pinned ? 'Quitar de fijados' : 'Fijar arriba'],
    ['edit', 'lapiz', 'Editar'],
    ['del', 'papelera', 'Eliminar'],
  ].filter(Boolean);
  let picked = null;
  await dialog({
    title: l.title,
    body: `<div class="lk-menu">${opts.map(([v, ic, label]) => `<button type="button" class="btn${v === 'del' ? ' danger' : ''}" data-v="${v}">${icon(ic, 14)}${esc(label)}</button>`).join('')}</div>`,
    actions: [{ label: 'Cerrar', value: null }],
    onOpen: (d) => d.querySelectorAll('[data-v]').forEach(b => b.addEventListener('click', () => { picked = b.dataset.v; d.querySelector('[data-close]').click(); })),
  });
  if (picked === 'download') openFile(l, { forceDownload: true });
  else if (picked === 'copy') copyLink(l);
  else if (picked === 'share') { try { await navigator.share({ title: l.title, text: l.note || undefined, url: l.url }); } catch { /* cancelado */ } }
  else if (picked === 'pin') { l.pinned = !l.pinned; await save(l); sync.schedule(600); render(); refresh(); }
  else if (picked === 'edit') editLink(l);
  else if (picked === 'del') removeLink(l);
}

async function removeLink(l) {
  if (!await confirmDialog('Eliminar', `¿Eliminar «${l.title}» de todos tus aparatos?`, { okLabel: 'Eliminar', danger: true })) return;
  l.deleted = true; l.deletedAt = Date.now();
  await save(l); sync.schedule(600);
  if (l.kind === 'archivo') {
    if (l.driveId && drive.hasValidToken()) drive.trashFile(l.driveId);
    db.deleteFile(l.id).catch(() => {});
  }
  toast('Eliminado.');
  render(); refresh();
}

async function editLink(l, { justShared = false } = {}) {
  if (!l) return;
  const v = await dialog({
    title: justShared ? 'Guardado. ¿Algo que ajustar?' : 'Editar',
    body: `
      <label class="field"><span>Nombre</span><input name="title" value="${esc(l.title)}" autocomplete="off"></label>
      ${l.kind !== 'archivo' ? `<label class="field"><span>Link</span><input name="url" type="url" inputmode="url" value="${esc(l.url)}" placeholder="https://…" autocomplete="off"></label>` : `<p class="hint">${esc(l.fileName || '')} · ${esc(fmtSize(l.size))}</p>`}
      <label class="field"><span>Cuándo (opcional)</span><input name="when" value="${esc(l.when || '')}" placeholder="Ej.: jueves 6:30 a. m." autocomplete="off"></label>
      <label class="field"><span>Nota (opcional)</span><textarea name="note" rows="3">${esc(l.note || '')}</textarea></label>
      <div class="lk-field"><span>Categoría</span><div class="lk-chips wrap">${cats().map(c => `<label class="lk-chip"><input type="radio" name="cat" value="${c.id}"${c.id === l.catId ? ' checked' : ''}>${catDot(c)}${esc(c.name)}</label>`).join('')}</div></div>
      <label class="field check"><input type="checkbox" name="pinned"${l.pinned ? ' checked' : ''}> Fijar arriba (para lo que usas seguido)</label>`,
    actions: [
      { label: justShared ? 'Así está bien' : 'Cancelar', value: null },
      { label: 'Guardar', primary: true, value: (d) => ({
        title: d.querySelector('[name=title]').value.trim(),
        url: d.querySelector('[name=url]')?.value.trim(),
        when: d.querySelector('[name=when]').value.trim(),
        note: d.querySelector('[name=note]').value.trim(),
        catId: d.querySelector('[name=cat]:checked')?.value,
        pinned: d.querySelector('[name=pinned]').checked,
      }) },
    ],
  });
  if (!v) return;
  l.title = v.title || l.title;
  if (v.url !== undefined) { l.url = cleanUrl(v.url); l.kind = l.url ? 'url' : 'nota'; }
  Object.assign(l, { when: v.when, note: v.note, catId: v.catId || l.catId, pinned: v.pinned });
  await save(l); sync.schedule(600);
  render(); refresh();
}

async function editCats() {
  const draw = () => cats().map(c => `<div class="lk-cat-row" data-id="${c.id}">
      <button type="button" class="lk-color" data-color="${c.id}" style="background:${esc(c.color)}" aria-label="Cambiar color"></button>
      <span class="grow">${esc(c.name)}</span>
      <button type="button" class="icon-btn sm" data-up="${c.id}" aria-label="Subir">${icon('arriba', 14)}</button>
      <button type="button" class="icon-btn sm" data-ren="${c.id}" aria-label="Renombrar">${icon('lapiz', 14)}</button>
      <button type="button" class="icon-btn sm" data-del="${c.id}" aria-label="Eliminar">${icon('x', 14)}</button>
    </div>`).join('');
  await dialog({
    title: 'Categorías',
    body: `<div id="catList">${draw()}</div><button type="button" class="btn sm" id="catAdd">${icon('mas', 13)}Nueva categoría</button>`,
    actions: [{ label: 'Listo', value: null, primary: true }],
    onOpen: (d) => {
      const list = d.querySelector('#catList');
      const redraw = () => { list.innerHTML = draw(); wire(); };
      const wire = () => {
        list.querySelectorAll('[data-color]').forEach(b => b.addEventListener('click', async () => {
          const c = S.lcats.get(b.dataset.color);
          c.color = PALETA[(PALETA.indexOf(c.color) + 1) % PALETA.length];
          await save(c); redraw();
        }));
        list.querySelectorAll('[data-up]').forEach(b => b.addEventListener('click', async () => {
          const arr = cats(); const i = arr.findIndex(c => c.id === b.dataset.up);
          if (i <= 0) return;
          [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]];
          for (let k = 0; k < arr.length; k++) if (arr[k].order !== k) { arr[k].order = k; await save(arr[k]); }
          redraw();
        }));
        list.querySelectorAll('[data-ren]').forEach(b => b.addEventListener('click', () => {
          const c = S.lcats.get(b.dataset.ren);
          const row = b.closest('.lk-cat-row');
          row.querySelector('.grow').innerHTML = `<input class="lk-ren" value="${esc(c.name)}">`;
          const inp = row.querySelector('input'); inp.focus(); inp.select();
          const done = async () => { const n = inp.value.trim(); if (n && n !== c.name) { c.name = n; await save(c); } redraw(); };
          inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); done(); } if (e.key === 'Escape') redraw(); });
          inp.addEventListener('blur', done);
        }));
        list.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
          const c = S.lcats.get(b.dataset.del);
          if (cats().length <= 1) return toast('Deja al menos una categoría.');
          const n = links().filter(l => l.catId === c.id).length;
          const dest = cats().find(x => x.id !== c.id && x.id === 'lc-ini-varios') || cats().find(x => x.id !== c.id);
          if (n && !window.confirm(`«${c.name}» tiene ${n} elemento${n > 1 ? 's' : ''}. Pasarán a «${dest.name}». ¿Seguir?`)) return;
          for (const l of links().filter(l => l.catId === c.id)) { l.catId = dest.id; await save(l); }
          c.deleted = true; await save(c);
          if (ui.cat === c.id) ui.cat = 'todas';
          redraw();
        }));
      };
      wire();
      d.querySelector('#catAdd').addEventListener('click', async () => {
        const name = window.prompt('Nombre de la nueva categoría');
        if (!name?.trim()) return;
        const arr = cats();
        await save({ id: db.uid('lc'), type: 'lcat', name: name.trim(), color: PALETA[arr.length % PALETA.length], order: arr.length, created: Date.now() });
        redraw();
      });
    },
  });
  sync.schedule(600);
  render();
}

/* ---------- Tarjeta para «Hoy» ---------- */
export function enlacesCard() {
  const all = links();
  const pins = all.filter(l => l.pinned).sort((a, b) => (b.lastOpened || b.created) - (a.lastOpened || a.created));
  const nuevos = all.filter(l => !l.pinned && l.from !== deviceName() && l.created > seenAt()).sort((a, b) => b.created - a.created);
  const show = [...nuevos.slice(0, 3), ...pins.slice(0, 5)];
  return `<section class="card" id="lkCard">
    <div class="card-head"><h2 class="card-title">Enlaces a mano</h2><a class="btn sm" href="#/enlaces">${icon('enlace', 13)}Ver todo</a></div>
    ${show.length ? `<div class="lk-list">${show.map(l => rowHtml(l, { compact: true })).join('')}</div>`
      : '<p class="empty">Fija aquí los links que usas seguido (reuniones, páginas) y verás también lo que te envíes desde otro aparato.</p>'}
  </section>`;
}
export function bindEnlacesCard() { const c = $('#lkCard'); if (c) bindRows(c); }

