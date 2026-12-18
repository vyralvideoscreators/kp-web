'use strict';
// Calendario propio: reglas puras del bloque `// <calendario>` de app.js
// (rejilla del mes, rango permitido, cambio de mes y texto del botón).

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const fs       = require('node:fs');
const path     = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const ini = app.indexOf('// <calendario>');
const fin = app.indexOf('// </calendario>');
assert.ok(ini !== -1 && fin > ini, 'no se encontró el bloque <calendario>');
function sumarDias(y, n) { const d = new Date(y + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }
const C = new Function('sumarDias', app.slice(ini, fin) + '\n;return { rejillaMes, enRango, moverMes, etiquetaDia };')(sumarDias);

test('rejilla: 42 días, empieza en lunes y marca los del mes', () => {
  const r = C.rejillaMes(2026, 11);                 // diciembre 2026: el 1 es martes
  assert.equal(r.length, 42);
  assert.equal(r[0].ymd, '2026-11-30');             // lunes anterior
  assert.equal(r[0].delMes, false);
  assert.equal(r[1].ymd, '2026-12-01');
  assert.equal(r.filter((c) => c.delMes).length, 31);
  assert.equal(r[41].ymd, '2027-01-10');
});

test('rejilla: mes que empieza en lunes y febrero bisiesto', () => {
  assert.equal(C.rejillaMes(2026, 5)[0].ymd, '2026-06-01');   // junio 2026 empieza en lunes
  assert.equal(C.rejillaMes(2028, 1).filter((c) => c.delMes).length, 29);
});

test('rango: límites incluidos y sin límites', () => {
  assert.equal(C.enRango('2026-12-18', '2026-12-11', '2026-12-18'), true);
  assert.equal(C.enRango('2026-12-10', '2026-12-11', '2026-12-18'), false);
  assert.equal(C.enRango('2026-12-19', null, '2026-12-18'), false);
  assert.equal(C.enRango('2030-01-01'), true);
  assert.equal(C.enRango(''), false);
});

test('mover de mes cruza años en ambos sentidos', () => {
  assert.deepEqual(C.moverMes(2026, 11, 1), { anio: 2027, mes: 0 });
  assert.deepEqual(C.moverMes(2026, 0, -1), { anio: 2025, mes: 11 });
  assert.deepEqual(C.moverMes(2026, 5, 0), { anio: 2026, mes: 5 });
});

test('etiqueta del botón: hoy, mañana, ayer, otro día y otro año', () => {
  const hoy = '2026-12-18';
  assert.equal(C.etiquetaDia(hoy, hoy), 'Hoy · vie 18 dic');
  assert.equal(C.etiquetaDia('2026-12-19', hoy), 'Mañana · sáb 19 dic');
  assert.equal(C.etiquetaDia('2026-12-17', hoy), 'Ayer · jue 17 dic');
  assert.equal(C.etiquetaDia('2026-12-21', hoy), 'lun 21 dic');
  assert.equal(C.etiquetaDia('2027-01-04', hoy), 'lun 4 ene 2027');
  assert.equal(C.etiquetaDia('', hoy), 'Elegir día');
});

test('la app ya no usa el selector nativo de fecha', () => {
  assert.doesNotMatch(app, /type="date"/);
});
