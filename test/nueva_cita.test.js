'use strict';
// Nueva cita desde el móvil: reglas puras del bloque `// <nueva-cita>` de app.js
// (servicios que chocan, qué pide cada paso, horas libres y lo que se manda).

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const fs       = require('node:fs');
const path     = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const ini = app.indexOf('// <nueva-cita>');
const fin = app.indexOf('// </nueva-cita>');
assert.ok(ini !== -1 && fin > ini, 'no se encontró el bloque <nueva-cita>');
const N = new Function(app.slice(ini, fin) +
  '\n;return { NC_SERVICIOS, NC_MAX_MASCOTAS, ncChoca, ncAlternar, ncEsPequena, ncServiciosDe, ncTodos, ncNecesita, ncFalta, ncConsultasHuecos, ncIntersectar, ncCuerpo, ncNivelCupo };')();

const firu = { key: 'p1', petId: 'p1', nombre: 'Firu', raza: 'Poodle', pequena: true, size: 'Small' };
const luna = { key: 'p2', petId: 'p2', nombre: 'Luna', raza: null, pequena: false };
const base = (extra) => Object.assign({
  cliente: { id: 'c1', name: 'Ana', phone: '555-1234' }, clienteNuevo: null,
  mascotas: [firu], mismo: true, servicios: ['Bath'], porMascota: {},
  fecha: '2026-12-28', hora: '09:00', hasta: null, horaEntrada: '', horaSalida: '', horaLibre: '',
  transporte: false, notas: '', forzar: false,
}, extra || {});

test('servicios: las mismas incompatibilidades que el servidor', () => {
  assert.equal(N.ncChoca('Bath', ['Full grooming']), true);          // el grooming ya incluye el baño
  assert.equal(N.ncChoca('Uñas', ['Bath']), false);                  // con el baño pelado sí
  assert.equal(N.ncChoca('Uñas', ['Bath & Tidy']), true);
  assert.equal(N.ncChoca('Meet & Greet', ['Bath']), true);           // va solo
  assert.equal(N.ncChoca('Boarding', ['Meet & Greet']), true);
  assert.equal(N.ncChoca('Boarding', ['Full grooming', 'Daycare']), false);
  assert.equal(N.ncChoca('Bath', []), false);
  // Transportation no se elige como servicio: va en su propio paso.
  assert.ok(!N.NC_SERVICIOS.some((x) => x.s === 'Transportation'));
});

test('tocar un servicio lo añade, lo quita o no hace nada si choca', () => {
  assert.deepEqual(N.ncAlternar([], 'Bath'), ['Bath']);
  assert.deepEqual(N.ncAlternar(['Bath'], 'Bath'), []);
  assert.deepEqual(N.ncAlternar(['Bath'], 'Full grooming'), ['Bath']);
  assert.deepEqual(N.ncAlternar(['Bath'], 'Uñas'), ['Bath', 'Uñas']);
  const l = ['Bath']; N.ncAlternar(l, 'Uñas'); assert.deepEqual(l, ['Bath']);   // no muta
});

test('tamaño de la ficha como en el CRM', () => {
  assert.equal(N.ncEsPequena('Pequeña'), true);
  assert.equal(N.ncEsPequena('small'), true);
  assert.equal(N.ncEsPequena('Grande'), false);
  assert.equal(N.ncEsPequena(null), false);
});

test('qué pide el paso "¿Cuándo?" según los servicios', () => {
  assert.deepEqual(N.ncNecesita(['Bath']), { huecos: true, hasta: false, entradaSalida: false, horaLibre: false, soloBoarding: false });
  assert.equal(N.ncNecesita(['Boarding']).hasta, true);
  assert.equal(N.ncNecesita(['Boarding']).huecos, false);
  assert.equal(N.ncNecesita(['Boarding']).soloBoarding, true);
  assert.equal(N.ncNecesita(['Boarding', 'Bath']).huecos, true);     // baño durante la estancia: hora de las libres
  assert.equal(N.ncNecesita(['Daycare']).entradaSalida, true);
  assert.equal(N.ncNecesita(['Visita al veterinario']).horaLibre, true);
  assert.equal(N.ncNecesita(['Visita al veterinario', 'Bath']).horaLibre, false);
});

test('paso 1: cliente de la lista o nuevo con nombre y teléfono', () => {
  assert.equal(N.ncFalta(base(), 1), null);
  assert.equal(N.ncFalta(base({ cliente: null }), 1), 'Elige un cliente');
  assert.equal(N.ncFalta(base({ cliente: null, clienteNuevo: { nombre: ' ', tel: '' } }), 1), 'Escribe el nombre del cliente');
  assert.equal(N.ncFalta(base({ cliente: null, clienteNuevo: { nombre: 'Eva', tel: '12' } }), 1), 'Escribe un teléfono válido');
  assert.equal(N.ncFalta(base({ cliente: null, clienteNuevo: { nombre: 'Eva', tel: '(305) 555-0101' } }), 1), null);
});

test('paso 2 y 3: mascotas y servicios de cada una', () => {
  assert.equal(N.ncFalta(base({ mascotas: [] }), 2), 'Elige al menos una mascota');
  const cinco = [1, 2, 3, 4, 5].map((i) => ({ key: 'k' + i, nombre: 'M' + i }));
  assert.match(N.ncFalta(base({ mascotas: cinco }), 2), /Como máximo 4/);
  assert.equal(N.ncFalta(base({ servicios: [] }), 3), 'Elige un servicio');
  const dos = base({ mascotas: [firu, luna], mismo: false, porMascota: { p1: ['Bath'] } });
  assert.equal(N.ncFalta(dos, 3), 'Elige el servicio de Luna');
  dos.porMascota.p2 = ['Boarding'];
  assert.equal(N.ncFalta(dos, 3), null);
  assert.deepEqual(N.ncTodos(dos), ['Bath', 'Boarding']);
});

test('paso 4: día, hora libre y salida del boarding', () => {
  assert.equal(N.ncFalta(base({ fecha: null }), 4), 'Elige el día');
  assert.equal(N.ncFalta(base({ hora: null }), 4), 'Elige la hora');
  const b = base({ servicios: ['Boarding'], hora: null });
  assert.equal(N.ncFalta(b, 4), 'Elige el día que se va');
  b.hasta = '2026-12-28';
  assert.equal(N.ncFalta(b, 4), 'El boarding necesita al menos una noche');
  b.hasta = '2026-12-30';
  assert.equal(N.ncFalta(b, 4), null);
  assert.equal(N.ncFalta(base({ servicios: ['Visita al veterinario'], hora: null }), 4), null);   // hora opcional
});

test('paso 5: hay que decir sí o no al transporte', () => {
  assert.equal(N.ncFalta(base({ transporte: null }), 5), 'Elige si hay transporte');
  assert.equal(N.ncFalta(base({ transporte: true }), 5), null);
});

test('horas libres: una consulta por combinación de grooming, contando las mascotas', () => {
  assert.deepEqual(N.ncConsultasHuecos(base()), ['/api/availability?servicios=Bath&desde=2026-12-28&mascotas=1&pequena=true']);
  const dos = base({ mascotas: [firu, luna], mismo: false, porMascota: { p1: ['Bath', 'Uñas'], p2: ['Full grooming', 'Boarding'] } });
  assert.deepEqual(N.ncConsultasHuecos(dos), [
    '/api/availability?servicios=Bath%2CU%C3%B1as&desde=2026-12-28&mascotas=2&pequena=true',
    '/api/availability?servicios=Full%20grooming&desde=2026-12-28&mascotas=2',
  ]);
  assert.deepEqual(N.ncConsultasHuecos(base({ servicios: ['Boarding'] })), []);
  assert.deepEqual(N.ncIntersectar([['08:00', '09:00', '10:00'], ['09:00', '10:00', '11:00']]), ['09:00', '10:00']);
  assert.deepEqual(N.ncIntersectar([]), []);
});

test('una mascota va a /api/appointments, sin dinero', () => {
  const p = N.ncCuerpo(base({ transporte: true, notas: '  ojo, muerde ' }));
  assert.equal(p.ruta, '/api/appointments');
  assert.deepEqual(p.body, {
    clientId: 'c1', cliente: 'Ana', telefono: '555-1234', fecha: '2026-12-28', hora: '09:00', hasta: null,
    horaEntrada: null, horaSalida: null, transporte: true, notas: 'ojo, muerde', forzar: false, estado: 'confirmed',
    servicios: ['Bath'], petId: 'p1', mascota: 'Firu', raza: 'Poodle', tamano: 'Small', pequena: true,
  });
  assert.ok(!/price|precio|monto|deposit|pack/i.test(JSON.stringify(p.body)));
});

test('varias mascotas van a /grupo, cada una con sus servicios', () => {
  const p = N.ncCuerpo(base({ mascotas: [firu, luna], mismo: false, porMascota: { p1: ['Bath'], p2: ['Boarding'] }, hasta: '2026-12-31', horaEntrada: '08:30' }));
  assert.equal(p.ruta, '/api/appointments/grupo');
  assert.deepEqual(p.body.servicios, ['Bath', 'Boarding']);
  assert.equal(p.body.hasta, '2026-12-31');
  assert.equal(p.body.horaEntrada, '08:30');
  assert.deepEqual(p.body.mascotas, [
    { petId: 'p1', mascota: 'Firu', raza: 'Poodle', tamano: 'Small', pequena: true, servicios: ['Bath'] },
    { petId: 'p2', mascota: 'Luna', raza: null, tamano: null, pequena: false, servicios: ['Boarding'] },
  ]);
  assert.equal(p.body.mascota, undefined);
});

test('cliente y mascota nuevos van sin id, con nombre y teléfono', () => {
  const p = N.ncCuerpo(base({ cliente: null, clienteNuevo: { nombre: ' Eva ', tel: '305 555 0101' },
    mascotas: [{ key: 'n1', petId: null, nombre: 'Coco', raza: null, pequena: false }], servicios: ['Visita al veterinario'], hora: null, horaLibre: '11:15' }));
  assert.equal(p.body.clientId, null);
  assert.equal(p.body.cliente, 'Eva');
  assert.equal(p.body.telefono, '305 555 0101');
  assert.equal(p.body.petId, null);
  assert.equal(p.body.hora, '11:15');
});

test('forzar solo viaja si se pidió', () => {
  assert.equal(N.ncCuerpo(base()).body.forzar, false);
  assert.equal(N.ncCuerpo(base({ forzar: true })).body.forzar, true);
});

test('marca de cupos en el calendario', () => {
  assert.equal(N.ncNivelCupo(null), null);
  assert.equal(N.ncNivelCupo({ estado: 'pasado', quedan: 0 }), null);
  assert.deepEqual(N.ncNivelCupo({ estado: 'cerrado', quedan: 0 }), { txt: '', cls: 'cerrado' });
  assert.deepEqual(N.ncNivelCupo({ estado: 'abierto', quedan: 0 }), { txt: 'lleno', cls: 'lleno' });
  assert.deepEqual(N.ncNivelCupo({ estado: 'abierto', quedan: 2 }), { txt: '2', cls: 'poco' });
  assert.deepEqual(N.ncNivelCupo({ estado: 'abierto', quedan: 12 }), { txt: '12', cls: 'ok' });
});

test('la app no pide la ficha completa del cliente (con dinero) para crear citas', () => {
  const ui = app.slice(app.indexOf('const NuevaCita = {'), app.indexOf('// 3 · TRANSPORTE'));
  assert.ok(ui.length > 1000);
  assert.doesNotMatch(ui, /\/api\/clients\/'/);          // la ficha con historial y saldo
  assert.match(ui, /\/api\/pets\?clientId=/);            // solo las mascotas
  assert.doesNotMatch(ui, /packService|fmtDinero|precio/);
});

test('el botón de nueva cita no es para el conductor', () => {
  const ui = app.slice(app.indexOf('const NuevaCita = {'));
  assert.match(ui, /puede: function \(\) \{ const r = \(Auth\.usuario && Auth\.usuario\.rol\) \|\| ''; return r === 'owner' \|\| r === 'staff'; \}/);
  assert.match(app, /if \(NuevaCita\.puede\(\)\) h \+= '<button class="nc-fab"/);
});

test('día terminado (pasada la última hora de inicio): sin marca en el calendario', () => {
  assert.equal(N.ncNivelCupo({ estado: 'terminado', quedan: 0 }), null);
});

test('onclick del asistente: ids con idSeguro y horas por índice, nunca esc()', () => {
  const ui = app.slice(app.indexOf('const NuevaCita = {'), app.indexOf('// 3 · TRANSPORTE'));
  assert.doesNotMatch(ui, /onclick="[^"]*\\'' \+ esc\(/);
  assert.match(ui, /NuevaCita\.elegirHora\(' \+ i \+ '\)/);
});

test('crear: solo "sin_hueco" ofrece crearla igual, y no hay doble envío', () => {
  const ui = app.slice(app.indexOf('  crear: async function (forzar) {'));
  assert.match(ui.slice(0, 1500), /r\.body\.code === 'sin_hueco'/);
  assert.match(ui.slice(0, 300), /if \(!e \|\| this\.guardando\) return;/);
  assert.match(app, /if \(this\.guardando\) return toast\('Guardando la cita anterior…'\);/);
});

test('lo que llega tarde no reabre el asistente si se cerró u otra hoja está encima', () => {
  const ui = app.slice(app.indexOf('const NuevaCita = {'), app.indexOf('// 3 · TRANSPORTE'));
  assert.match(ui, /repintar: function \(\) \{ if \(this\.e && this\.visible\(\)\) this\.pintar\(\); \}/);
  // Fichas, horas y cupos repintan con repintar(), no con pintar().
  for (const f of ['cargarFichas', 'cargarCuposDe', 'cargarHuecos']) {
    const cuerpo = ui.slice(ui.indexOf('  ' + f + ': async function'), ui.indexOf('\n  },', ui.indexOf('  ' + f + ': async function')));
    assert.match(cuerpo, /this\.repintar\(\)/, f);
    assert.doesNotMatch(cuerpo, /this\.pintar\(\)/, f);
  }
  assert.match(app, /\$\('hoja'\)\.dataset\.dueno = '';/);   // cualquier otra hoja le quita la marca
});

test('cambiar cliente o mascotas suelta la hora elegida', () => {
  const ui = app.slice(app.indexOf('const NuevaCita = {'), app.indexOf('// 3 · TRANSPORTE'));
  for (const f of ['nuevoCliente', 'elegirCliente', 'anadirMascota', 'alternarMascota', 'mismo']) {
    const i = ui.indexOf('  ' + f + ': function');
    assert.ok(i !== -1, f);
    assert.match(ui.slice(i, ui.indexOf('\n  },', i) + 4 > i ? ui.indexOf('\n  },', i) : i + 400), /e\.hora = null/, f);
  }
  assert.match(ui, /this\.huecos\.indexOf\(e\.hora\) === -1\) e\.hora = null/);
});

test('cerrar desde el paso 3 pide confirmar, y el fondo pasa por ahí', () => {
  const ui = app.slice(app.indexOf('const NuevaCita = {'), app.indexOf('// 3 · TRANSPORTE'));
  assert.match(ui, /if \(!seguro && this\.e && this\.e\.paso >= 3\) \{ this\.salir = true;/);
  assert.match(ui, /NuevaCita\.cerrar\(true\)">Descartar/);
  assert.match(app, /else if \(\$\('hoja'\)\.dataset\.dueno === 'nc' && NuevaCita\.e\) NuevaCita\.cerrar\(\);/);
  // "Crearla igual" no es el botón principal.
  assert.doesNotMatch(ui, /btn-solido[^"]*" onclick="NuevaCita\.crear\(true\)"/);
});
