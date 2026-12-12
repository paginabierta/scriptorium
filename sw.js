// Permite abrir Scriptorium sin conexión. Cambia VERSION cada vez que publiques cambios.
const VERSION = 'scriptorium-v0.8.0';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/db.js', 'js/drive.js', 'js/sync.js', 'js/liturgia.js', 'js/config.js', 'js/core.js',
  'js/editor.js', 'js/blocks.js', 'js/apa.js', 'js/templates.js', 'js/export.js', 'js/crypto.js', 'js/gcal.js', 'js/format.js', 'js/bookmeta.js', 'js/views/agenda.js', 'js/lecturas.js',
  'js/views/notes.js', 'js/views/hoy.js', 'js/views/calendar.js', 'js/views/planner.js', 'js/views/lectio.js', 'js/views/metas.js', 'js/views/catequesis.js', 'js/views/review.js', 'js/views/library.js',
  'js/views/writing.js', 'js/views/enlaces.js', 'js/views/privado.js', 'js/views/settings.js',
  'vendor/jszip.min.js', 'vendor/epub.min.js',
  'vendor/editorjs.umd.js', 'vendor/header.umd.js', 'vendor/editorjs-list.umd.js',
  'vendor/checklist.umd.js', 'vendor/quote.umd.js', 'vendor/delimiter.umd.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// «Compartir → Scriptorium» desde otras apps (WhatsApp, Chrome, Galería…): guarda lo recibido y abre Enlaces
async function receiveShare(request) {
  try {
    const form = await request.formData();
    const files = form.getAll('files').filter(f => f && typeof f === 'object' && f.size > 0);
    await caches.delete('scr-share');
    const c = await caches.open('scr-share');
    const meta = { title: form.get('title') || '', text: form.get('text') || '', url: form.get('url') || '', files: [], at: Date.now() };
    for (let i = 0; i < files.length; i++) {
      const key = 'share-file-' + i;
      await c.put(key, new Response(files[i]));
      meta.files.push({ key, name: files[i].name || 'archivo', type: files[i].type || '' });
    }
    await c.put('share-meta', new Response(JSON.stringify(meta), { headers: { 'Content-Type': 'application/json' } }));
  } catch (err) { /* si falla, igual abre la app */ }
  return Response.redirect(new URL('./?compartido=1', self.registration.scope).href, 303);
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.origin === location.origin && url.pathname.endsWith('/compartir')) {
    e.respondWith(receiveShare(e.request));
    return;
  }
  if (e.request.method !== 'GET') return;
  // Google (inicio de sesión y Drive) siempre va directo a internet
  if (url.hostname.endsWith('googleapis.com') && !url.hostname.startsWith('fonts')) return;
  if (url.hostname === 'accounts.google.com') return;

  // Fuentes: se guardan la primera vez que se descargan
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open(VERSION).then(async c => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok || res.type === 'opaque') c.put(e.request, res.clone());
      return res;
    }));
    return;
  }

  // Archivos de la app: primero internet (para tener lo último), si no hay, la copia guardada
  if (url.origin === location.origin) {
    // 'no-cache' obliga a preguntar al servidor por la versión nueva (GitHub Pages guarda copias 10 minutos)
    e.respondWith(fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
  }
});
