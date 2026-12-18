'use strict';
// Informes: rango [from, to) que se pide a /api/reports para cada periodo,
// incluido el día concreto elegido en el calendario. Código real de app.js.

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const fs       = require('node:fs');
const path     = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const tramo = (a, b) => { const i = app.indexOf(a), f = app.indexOf(b); assert.ok(i !== -1 && f > i, 'falta ' + a); return app.slice(i, f); };
const sumarDias = new Function(tramo('function sumarDias(', '\nlet toastTimer') + '\n;return sumarDias;')();
const rangoInforme = new Function('sumarDias', tramo('// <rango-informe>', '// </rango-informe>') + '\n;return rangoInforme;')(sumarDias);

test('hoy: solo el día de hoy', () => {
  assert.deepEqual(rangoInforme('hoy', '2026-12-18'), { from: '2026-12-18', to: '2026-12-19' });
});

test('día elegido: solo ese día, aunque cruce de mes o de año', () => {
  assert.deepEqual(rangoInforme('dia', '2026-12-18', '2026-12-05'), { from: '2026-12-05', to: '2026-12-06' });
  assert.deepEqual(rangoInforme('dia', '2026-12-18', '2026-11-30'), { from: '2026-11-30', to: '2026-12-01' });
  assert.deepEqual(rangoInforme('dia', '2027-01-03', '2026-12-31'), { from: '2026-12-31', to: '2027-01-01' });
});

test('día sin fecha: cae en hoy', () => {
  assert.deepEqual(rangoInforme('dia', '2026-12-18', null), { from: '2026-12-18', to: '2026-12-19' });
});

test('semana: desde el lunes; el domingo cuenta en la semana que acaba', () => {
  assert.deepEqual(rangoInforme('semana', '2026-12-18'), { from: '2026-12-14', to: '2026-12-19' });   // viernes
  assert.deepEqual(rangoInforme('semana', '2026-12-14'), { from: '2026-12-14', to: '2026-12-15' });   // lunes
  assert.deepEqual(rangoInforme('semana', '2026-12-20'), { from: '2026-12-14', to: '2026-12-21' });   // domingo
});

test('mes: desde el día 1', () => {
  assert.deepEqual(rangoInforme('mes', '2026-12-18'), { from: '2026-12-01', to: '2026-12-19' });
});

test('sumarDias cruza meses, años y bisiestos', () => {
  assert.equal(sumarDias('2026-12-31', 1), '2027-01-01');
  assert.equal(sumarDias('2028-03-01', -1), '2028-02-29');
  assert.equal(sumarDias('2026-03-08', 1), '2026-03-09');      // cambio de horario en EE. UU.
});

test('la interfaz: botón Día con calendario hasta hoy', () => {
  assert.match(app, /onclick="Informes\.abrirCalendario\(\)" aria-label="Elegir un día"/);
  assert.match(app, /Calendario\.abrir\(\{ valor: this\.dia \|\| hoyYmd\(\), max: hoyYmd\(\)/);
});
