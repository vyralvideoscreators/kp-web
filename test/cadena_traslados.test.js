'use strict';
// Cadenas de traslados: reglas puras del bloque `// <cadena-traslados>` de app.js.
// Ejecuta el CÓDIGO REAL del bloque (sin DOM ni red): qué pasos faltan, qué es
// un traslado abierto, qué motivos se ofrecen y qué cuerpo se manda al servidor.

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const fs       = require('node:fs');
const path     = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const ini = app.indexOf('// <cadena-traslados>');
const fin = app.indexOf('// </cadena-traslados>');
assert.ok(ini !== -1 && fin !== -1 && fin > ini, 'no se encontró el bloque <cadena-traslados>');
const C = new Function(app.slice(ini, fin) +
  '\n;return { pasosQueFaltan, trasladoAbierto, motivosPara, cuerpoResolucion, textoResolucion, trasladosAbiertos, hablaCadenas, idSeguro, MOTIVOS_NO_HECHO };')();

const HOY = '2026-12-18';

// ── Pasos ─────────────────────────────────────────────────────────────────────
test('pasos que faltan: siempre en orden y sin saltos', () => {
  assert.deepEqual(C.pasosQueFaltan('pendiente'), ['en_camino', 'recogida', 'entregado']);
  assert.deepEqual(C.pasosQueFaltan('en_camino'), ['recogida', 'entregado']);
  assert.deepEqual(C.pasosQueFaltan('recogida'), ['entregado']);
  assert.deepEqual(C.pasosQueFaltan('entregado'), []);
  assert.deepEqual(C.pasosQueFaltan('raro'), ['en_camino', 'recogida', 'entregado'], 'un estado desconocido se trata como pendiente');
});

// ── Abierto ───────────────────────────────────────────────────────────────────
test('abierto: ni entregado ni resuelto', () => {
  assert.equal(C.trasladoAbierto({ estado: 'pendiente' }), true);
  assert.equal(C.trasladoAbierto({ estado: 'recogida' }), true);
  assert.equal(C.trasladoAbierto({ estado: 'entregado' }), false);
  assert.equal(C.trasladoAbierto({ estado: 'pendiente', resolucion: { resultado: 'no_hecho' } }), false);
  assert.equal(C.trasladoAbierto(null), false);
});

test('abiertos de una ruta', () => {
  const d = { paradas: [{ id: 'a', estado: 'entregado' }, { id: 'b', estado: 'en_camino' }, { id: 'c', estado: 'pendiente', resolucion: { resultado: 'hecho' } }, { id: 'd', estado: 'pendiente' }] };
  assert.deepEqual(C.trasladosAbiertos(d).map((p) => p.id), ['b', 'd']);
  assert.deepEqual(C.trasladosAbiertos(null), []);
});

// ── Motivos ───────────────────────────────────────────────────────────────────
test('motivos: "lo recogió en el local" y "se queda" solo en la vuelta a casa', () => {
  const ida = C.motivosPara('casa_local').map((m) => m.clave);
  const vuelta = C.motivosPara('local_casa').map((m) => m.clave);
  const interno = C.motivosPara('local_vet').map((m) => m.clave);
  assert.deepEqual(ida, ['cliente_ausente', 'cliente_cancelo', 'otro']);
  assert.deepEqual(interno, ['cliente_ausente', 'cliente_cancelo', 'otro']);
  assert.deepEqual(vuelta, ['cliente_ausente', 'cliente_cancelo', 'recogido_en_local', 'se_queda', 'otro']);
});

// ── Cuerpo de la resolución ───────────────────────────────────────────────────
test('sin elegir nada no se manda', () => {
  assert.ok(C.cuerpoResolucion(null, HOY).error);
  assert.ok(C.cuerpoResolucion({}, HOY).error);
});

test('"sí se hizo" exige confirmar todos los pasos', () => {
  assert.equal(C.cuerpoResolucion({ resultado: 'hecho', pasosOk: false }, HOY).error, 'Confirma cada paso');
  assert.deepEqual(C.cuerpoResolucion({ resultado: 'hecho', pasosOk: true }, HOY).cuerpo, { resultado: 'hecho' });
});

test('"no se hizo" exige motivo', () => {
  assert.equal(C.cuerpoResolucion({ resultado: 'no_hecho' }, HOY).error, 'Elige un motivo');
  assert.equal(C.cuerpoResolucion({ resultado: 'no_hecho', motivo: 'inventado' }, HOY).error, 'Elige un motivo');
  assert.deepEqual(C.cuerpoResolucion({ resultado: 'no_hecho', motivo: 'cliente_ausente' }, HOY).cuerpo, { resultado: 'no_hecho', motivo: 'cliente_ausente' });
});

test('"se queda" exige una fecha posterior a hoy', () => {
  const sel = (fecha) => ({ resultado: 'no_hecho', motivo: 'se_queda', fecha });
  assert.ok(C.cuerpoResolucion(sel(''), HOY).error);
  assert.ok(C.cuerpoResolucion(sel(HOY), HOY).error, 'hoy no vale');
  assert.ok(C.cuerpoResolucion(sel('2026-12-01'), HOY).error, 'un día pasado no vale');
  assert.deepEqual(C.cuerpoResolucion(sel('2026-12-21'), HOY).cuerpo, { resultado: 'no_hecho', motivo: 'se_queda', fecha: '2026-12-21' });
});

test('"otro" exige nota; en los demás la nota es opcional y se recorta', () => {
  assert.equal(C.cuerpoResolucion({ resultado: 'no_hecho', motivo: 'otro', nota: '   ' }, HOY).error, 'Escribe qué pasó');
  assert.deepEqual(C.cuerpoResolucion({ resultado: 'no_hecho', motivo: 'otro', nota: ' Se averió la van ' }, HOY).cuerpo, { resultado: 'no_hecho', motivo: 'otro', nota: 'Se averió la van' });
  assert.deepEqual(C.cuerpoResolucion({ resultado: 'no_hecho', motivo: 'cliente_cancelo', nota: '' }, HOY).cuerpo, { resultado: 'no_hecho', motivo: 'cliente_cancelo' });
});

// ── Texto de una resolución ───────────────────────────────────────────────────
test('texto de la resolución', () => {
  assert.equal(C.textoResolucion(null), '');
  assert.equal(C.textoResolucion({ resultado: 'hecho', tarde: true }), 'Cerrado tarde');
  assert.equal(C.textoResolucion({ resultado: 'hecho', tarde: false }), 'Hecho');
  assert.equal(C.textoResolucion({ resultado: 'cancelado_por_cadena' }), 'Cancelado');
  assert.equal(C.textoResolucion({ resultado: 'no_hecho', motivo: 'cliente_ausente' }), 'El cliente no estaba');
  assert.equal(C.textoResolucion({ resultado: 'no_hecho', motivo: '?' }), 'No se hizo');
});

// ── Backend anterior: nada se activa ─────────────────────────────────────────
test('solo el backend nuevo (con sinCerrar) activa las cadenas', () => {
  assert.equal(C.hablaCadenas({ paradas: [{ estado: 'pendiente' }] }), false, 'backend actual: sin sinCerrar');
  assert.equal(C.hablaCadenas(null), false);
  assert.equal(C.hablaCadenas({ paradas: [], sinCerrar: [] }), true, 'vacío también cuenta: el servidor ya lo entiende');
});

test('la revisión solo se bloquea si el servidor habla el contrato nuevo', () => {
  const ini = app.indexOf('  hayTrasladosAbiertos: async function () {');
  const tramo = app.slice(ini, app.indexOf('  enviar: async function () {', ini));
  assert.ok(tramo.indexOf('if (!hablaCadenas(d)) return false;') < tramo.indexOf('trasladosAbiertos(d)'));
  assert.match(app, /if \(Revision\.puedeLeer\(\) && hablaCadenas\(this\.datos\)\) h \+= '<button class="btn-linea tr-incid"/);
});

// ── Ids dentro de onclick ────────────────────────────────────────────────────
test('idSeguro: deja pasar ids normales y vacía los que romperían el onclick', () => {
  assert.equal(C.idSeguro('t1'), 't1');
  assert.equal(C.idSeguro(42), '42');
  assert.equal(C.idSeguro('3f2a-9b_c'), '3f2a-9b_c');
  assert.equal(C.idSeguro("x');alert(1);('"), '');
  assert.equal(C.idSeguro('a b'), '');
  assert.equal(C.idSeguro(null), '');
  assert.doesNotMatch(app, /onclick="[^"]*esc\((x|p)\.id\)/, 'en onclick se usa idSeguro, no esc');
});

// ── Enlaces en la interfaz ────────────────────────────────────────────────────
test('integración: la tarjeta, la revisión y el cierre usan las reglas', () => {
  assert.match(app, /CierreTraslado\.abrirBloqueo\(/);
  assert.match(app, /Transporte\.irASinCerrar\(\)/);
  assert.match(app, /if \(await this\.hayTrasladosAbiertos\(\)\) \{ this\.enviando = false; return; \}/);
  assert.match(app, /'\/resolver', \{ method: 'POST', body: r\.cuerpo \}/);
});
