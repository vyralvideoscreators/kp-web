'use strict';
// ══════════════════════════════════════════════════════════════
// Service Worker de la PWA — mínimo a propósito.
//
// Existe para que la app se pueda instalar y para mostrar las notificaciones
// push (al final del archivo). Guarda en caché los
// archivos de la instalación (manifest e iconos) y NADA más:
//  · index.html y app.js no se tocan: siguen yendo a la red como siempre,
//    así "Actualizar la app" trae la última versión igual que antes.
//  · Nada de fuera de este origen pasa por aquí: ni el backend (Railway),
//    ni Google Maps, ni las fuentes. El WebSocket nunca pasa por un SW.
//  · Nunca se guardan respuestas de la API, ni el token, ni datos de
//    clientes, citas o traslados.
// ══════════════════════════════════════════════════════════════

const VERSION = 'kp-pwa-v1';
const PREFIJO = 'kp-pwa-';

// Rutas relativas al alcance del SW: valen igual en / (desarrollo) que en
// /kp-web/ (GitHub Pages).
const ESTATICOS = [
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
];

const urlsEstaticas = () => ESTATICOS.map(r => new URL(r, self.registration.scope).href);

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(VERSION)
      .then(cache => cache.addAll(urlsEstaticas()))
      .then(() => self.skipWaiting())
  );
});

// Al activarse, se borran las cachés de versiones anteriores de este SW.
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(claves => Promise.all(
        claves.filter(c => c.startsWith(PREFIJO) && c !== VERSION).map(c => caches.delete(c))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Lo externo queda fuera del SW: el navegador lo pide como siempre.
  if (url.origin !== self.location.origin) return;

  // Solo los archivos de la instalación; todo lo demás, sin tocar.
  const limpia = url.origin + url.pathname;
  if (urlsEstaticas().indexOf(limpia) === -1) return;

  event.respondWith(
    caches.match(limpia).then(guardada => guardada || fetch(req))
  );
});

// ── Notificaciones push ───────────────────────────────────────
// El servidor manda un JSON { titulo, cuerpo, pantalla, etiqueta }. Se muestra
// siempre (iOS retira el permiso si un push no muestra nada). Tocarla lleva a
// la pantalla indicada: si la app está abierta se le avisa; si no, se abre.
// No se guarda nada: el aviso no lleva datos de clientes, solo un texto corto.
// <sw-push>
function datosNotificacion(texto) {
  let d = {};
  try { d = JSON.parse(texto || '{}') || {}; } catch (e) { d = {}; }
  const pantalla = d.pantalla === 'citas' || d.pantalla === 'transporte' ? d.pantalla : '';
  const n = d.contador == null || d.contador === '' ? NaN : Math.floor(Number(d.contador));
  return {
    contador: Number.isFinite(n) && n >= 0 ? Math.min(n, 99) : null,   // número del icono, si viene
    titulo: String(d.titulo || 'Kisses and Paws').slice(0, 80),
    opciones: {
      body: String(d.cuerpo || 'Tienes un aviso nuevo').slice(0, 160),
      tag: String(d.etiqueta || 'kp-aviso').slice(0, 64),   // avisos del mismo tipo se reemplazan, no se apilan
      renotify: true,
      icon: 'icons/icon-192.png',
      badge: 'icons/icon-192.png',
      data: { pantalla },
    },
  };
}
// </sw-push>

// Número sobre el icono (iPhone instalada / Android): solo si el servidor lo manda.
async function ponerNumero(c) {
  try {
    const nav = self.navigator;
    if (c === null || !nav || !nav.setAppBadge || !nav.clearAppBadge) return;
    await (c ? nav.setAppBadge(c) : nav.clearAppBadge());
  } catch (e) {}
}

self.addEventListener('push', event => {
  const n = datosNotificacion(event.data ? event.data.text() : '');
  // La notificación va primero y siempre: el número del icono nunca puede impedirla.
  event.waitUntil(Promise.all([self.registration.showNotification(n.titulo, n.opciones), ponerNumero(n.contador)]));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const pantalla = (event.notification.data && event.notification.data.pantalla) || '';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(lista => {
      const abrir = () => self.clients.openWindow(self.registration.scope + (pantalla ? '?abrir=' + pantalla : ''));
      const app = lista.find(c => c.url.startsWith(self.registration.scope));
      if (!app) return abrir();
      app.postMessage({ tipo: 'kp-abrir', pantalla });
      return app.focus().catch(abrir);   // p. ej. una ventana congelada en iOS
    })
  );
});
