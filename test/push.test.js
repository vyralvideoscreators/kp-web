'use strict';
// Notificaciones push: reglas puras del bloque `// <push>` de app.js y el
// manejo del aviso en el service worker (`// <sw-push>` de sw.js).

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const fs       = require('node:fs');
const path     = require('node:path');

const leer = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const app = leer('app.js'), sw = leer('sw.js');
const bloque = (src, a, b) => { const i = src.indexOf(a), f = src.indexOf(b); assert.ok(i !== -1 && f > i, 'falta ' + a); return src.slice(i, f); };

const P = new Function('atob', 'btoa', bloque(app, '// <push>', '// </push>') +
  '\n;return { b64urlABytes, bytesAB64url, diagnosticoPush, tiposPush, pantallaDePush, pasoPush, numeroIcono };')(
  (s) => Buffer.from(s, 'base64').toString('binary'), (s) => Buffer.from(s, 'binary').toString('base64'));
const datosNotificacion = new Function(bloque(sw, '// <sw-push>', '// </sw-push>') + '\n;return datosNotificacion;')();

test('clave VAPID: base64url ida y vuelta, con y sin relleno', () => {
  const bytes = Uint8Array.from({ length: 65 }, (_, i) => (i * 37 + 4) % 256);
  const b64 = P.bytesAB64url(bytes.buffer);
  assert.doesNotMatch(b64, /[+/=]/);
  assert.deepEqual(Array.from(P.b64urlABytes(b64)), Array.from(bytes));
  assert.deepEqual(Array.from(P.b64urlABytes('_-8')), [255, 239]);
  assert.equal(P.bytesAB64url(null), '');
});

test('diagnóstico: iPhone sin instalar, sin soporte, bloqueadas y todo bien', () => {
  assert.match(P.diagnosticoPush({ ios: true, instalada: false, soporta: false, permiso: 'default' }), /pantalla de inicio/);
  assert.match(P.diagnosticoPush({ ios: false, instalada: false, soporta: false, permiso: 'no' }), /no admite/);
  assert.match(P.diagnosticoPush({ ios: true, instalada: true, soporta: true, permiso: 'denied' }), /Ajustes del iPhone/);
  assert.match(P.diagnosticoPush({ ios: false, instalada: false, soporta: true, permiso: 'denied' }), /permisos del navegador/);
  assert.equal(P.diagnosticoPush({ ios: true, instalada: true, soporta: true, permiso: 'default' }), null);
  assert.equal(P.diagnosticoPush({ ios: false, instalada: false, soporta: true, permiso: 'granted' }), null);
});

test('diagnóstico: iPhone instalado sin push = iOS anterior a 16.4', () => {
  assert.match(P.diagnosticoPush({ ios: true, instalada: true, soporta: false, permiso: 'no' }), /iOS 16\.4/);
});

test('guía al entrar: instalar en iPhone, activar, o nada', () => {
  const base = { servidor: true, algunaActiva: false, descartadaHasta: 0, ahora: 1000 };
  const safari = { ios: true, instalada: false, soporta: false, permiso: 'no' };
  const instalada = { ios: true, instalada: true, soporta: true, permiso: 'default' };
  assert.equal(P.pasoPush(safari, base), 'instalar');
  assert.equal(P.pasoPush(instalada, base), 'activar');
  assert.equal(P.pasoPush({ ios: false, instalada: false, soporta: true, permiso: 'default' }, base), 'activar');
  assert.equal(P.pasoPush(instalada, Object.assign({}, base, { servidor: false })), null, 'sin backend de push no se ofrece nada');
  assert.equal(P.pasoPush(instalada, Object.assign({}, base, { algunaActiva: true })), null);
  assert.equal(P.pasoPush(instalada, Object.assign({}, base, { descartadaHasta: 5000 })), null, '«Ahora no» reciente');
  assert.equal(P.pasoPush(instalada, Object.assign({}, base, { descartadaHasta: 500 })), 'activar', 'el descarte caduca');
  assert.equal(P.pasoPush(Object.assign({}, instalada, { permiso: 'denied' }), base), null, 'bloqueadas: se explica en Ajustes, no se insiste');
  assert.equal(P.pasoPush(Object.assign({}, instalada, { permiso: 'granted' }), base), 'activar', 'otro usuario en un teléfono que ya dio permiso');
});

test('número del icono: entero entre 0 y 99', () => {
  assert.equal(P.numeroIcono(3), 3);
  assert.equal(P.numeroIcono(0), 0);
  assert.equal(P.numeroIcono(-2), 0);
  assert.equal(P.numeroIcono('7'), 7);
  assert.equal(P.numeroIcono(2.9), 2);
  assert.equal(P.numeroIcono(500), 99);
  assert.equal(P.numeroIcono(undefined), 0);
  assert.equal(P.numeroIcono(NaN), 0);
});

test('tipos: el conductor nunca pide avisos de citas', () => {
  assert.deepEqual(P.tiposPush({ citas: true, traslados: true }, 'owner'), { citas: true, traslados: true });
  assert.deepEqual(P.tiposPush({ citas: true, traslados: false }, 'driver'), { citas: false, traslados: false });
  assert.deepEqual(P.tiposPush({}, 'staff'), { citas: false, traslados: false });
});

test('tocar la notificación: pantalla según el rol', () => {
  assert.equal(P.pantallaDePush('citas', 'owner'), 'citas');
  assert.equal(P.pantallaDePush('citas', 'driver'), 'transporte');
  assert.equal(P.pantallaDePush('transporte', 'driver'), 'transporte');
  assert.equal(P.pantallaDePush('informes', 'owner'), null);
  assert.equal(P.pantallaDePush(undefined, 'owner'), null);
});

test('service worker: muestra el aviso del servidor', () => {
  const n = datosNotificacion(JSON.stringify({ titulo: 'Nueva cita por aprobar', cuerpo: 'Toca para revisarla', pantalla: 'citas', etiqueta: 'citas' }));
  assert.equal(n.titulo, 'Nueva cita por aprobar');
  assert.equal(n.opciones.body, 'Toca para revisarla');
  assert.equal(n.opciones.tag, 'citas');
  assert.deepEqual(n.opciones.data, { pantalla: 'citas' });
});

test('service worker: contador del icono solo si viene y es válido', () => {
  assert.equal(datosNotificacion(JSON.stringify({ contador: 4 })).contador, 4);
  assert.equal(datosNotificacion(JSON.stringify({ contador: 0 })).contador, 0);
  assert.equal(datosNotificacion(JSON.stringify({ contador: 300 })).contador, 99);
  assert.equal(datosNotificacion(JSON.stringify({ contador: 'x' })).contador, null);
  assert.equal(datosNotificacion(JSON.stringify({ contador: -1 })).contador, null);
  assert.equal(datosNotificacion(JSON.stringify({})).contador, null);
  assert.equal(datosNotificacion(JSON.stringify({ contador: null })).contador, null, 'null no borra el número');
  assert.equal(datosNotificacion(JSON.stringify({ contador: '' })).contador, null);
});

test('service worker: un aviso vacío o roto igual se muestra (iOS lo exige)', () => {
  for (const t of ['', 'no es json', 'null']) {
    const n = datosNotificacion(t);
    assert.equal(n.titulo, 'Kisses and Paws');
    assert.ok(n.opciones.body);
    assert.equal(n.opciones.data.pantalla, '');
  }
});

test('service worker: no acepta pantallas desconocidas y recorta textos largos', () => {
  const n = datosNotificacion(JSON.stringify({ titulo: 'x'.repeat(500), cuerpo: 'y'.repeat(500), pantalla: 'javascript:alert(1)' }));
  assert.equal(n.titulo.length, 80);
  assert.equal(n.opciones.body.length, 160);
  assert.equal(n.opciones.data.pantalla, '');
});

test('service worker: sigue sin cachear la API y maneja push y toque', () => {
  assert.match(sw, /self\.addEventListener\('push'/);
  assert.match(sw, /self\.addEventListener\('notificationclick'/);
  assert.match(sw, /if \(url\.origin !== self\.location\.origin\) return;/);
});

test('la app: interruptores con Push, baja al cerrar sesión antes de borrar el token', () => {
  assert.match(app, /const ok = await Push\.cambiar\(tipo, on\);/);
  const i = app.indexOf('  confirmarSalir: async function () {');
  const salir = app.slice(i, app.indexOf('Auth.mostrarLogin();', i));
  assert.ok(i !== -1 && salir.length > 0);
  assert.ok(salir.indexOf('await Promise.race([Push.alCerrarSesion()') !== -1, 'la baja se espera');
  assert.ok(salir.indexOf('Push.alCerrarSesion()') < salir.indexOf("setToken('')"));
  assert.ok(app.includes("Avis.guardar('citas', false); Avis.guardar('traslados', false);"), 'quien entra después no hereda las preferencias');
  assert.doesNotMatch(app, /con la app abierta\./);
});
