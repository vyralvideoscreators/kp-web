'use strict';
// ══════════════════════════════════════════════════════════════
// Kisses and Paws — app móvil del dueño (Capacitor/Android)
// Consume la API existente de kissesandpaws. No modifica el backend.
// 3 secciones: Citas, Clientes (directorio), Transporte.
// ══════════════════════════════════════════════════════════════

// El backend por defecto es el local. En un teléfono real se cambia por la IP
// de la red (p. ej. http://192.168.1.20:3100) desde "Servidor" en el login.
const backendGuardado = (() => { try { return localStorage.getItem('kp_backend'); } catch (e) { return null; } })();

// ¿La app corre en una PC local (desarrollo) o publicada en internet?
const APP_LOCAL = (function () {
  const h = location.hostname || '';
  return h === 'localhost' || h === '127.0.0.1' ||
    h.startsWith('192.168.') || h.startsWith('10.') || h.startsWith('172.');
})();

const RAILWAY = 'https://kissesandpaws-production.up.railway.app';

// A qué backend habla la app:
//  · Publicada en internet (para Christian) → SIEMPRE producción (Railway).
//    Ignora y borra cualquier dirección guardada, para que una dirección vieja
//    o local no rompa el acceso.
//  · En desarrollo (PC de Carlos) → respeta lo guardado, o usa el backend local.
let BACKEND;
if (!APP_LOCAL) {
  BACKEND = RAILWAY;
  try { localStorage.removeItem('kp_backend'); } catch (e) {}
} else {
  BACKEND = backendGuardado || 'http://192.168.0.106:3100';
}

const getToken = () => { try { return localStorage.getItem('kp_token') || ''; } catch (e) { return ''; } };
const setToken = t => { try { t ? localStorage.setItem('kp_token', t) : localStorage.removeItem('kp_token'); } catch (e) {} };

// ── Utilidades ────────────────────────────────────────────────
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ymd = f => String(f == null ? '' : f).slice(0, 10);
const fmtDinero = n => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function diaBonito(y) {
  if (!y) return '';
  const d = new Date(y + 'T12:00:00');
  const s = d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function hoyYmd() {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
  return f.format(new Date());
}
function sumarDias(y, n) {          // en UTC: sin desfases por la zona del teléfono
  const p = String(y).split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10);
}

// ── Calendario propio (reglas puras) ──────────────────────────
// Sustituye al selector nativo de fecha, que no sigue el estilo de la app.
// Semana de lunes a domingo; fechas como 'AAAA-MM-DD' (sin horas ni zonas).
// <calendario>
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS_CORTOS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const dos = (n) => String(n).padStart(2, '0');

// Las 6 semanas (42 días) que pinta el mes: arranca el lunes de la semana del día 1.
function rejillaMes(anio, mes) {          // mes: 0-11
  const primero = new Date(Date.UTC(anio, mes, 1));
  const desde = (primero.getUTCDay() + 6) % 7;           // lunes = 0
  const out = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(Date.UTC(anio, mes, 1 - desde + i));
    out.push({ ymd: d.getUTCFullYear() + '-' + dos(d.getUTCMonth() + 1) + '-' + dos(d.getUTCDate()), dia: d.getUTCDate(), delMes: d.getUTCMonth() === mes });
  }
  return out;
}

function enRango(y, min, max) { return !!y && (!min || y >= min) && (!max || y <= max); }

// Mes anterior/siguiente como {anio, mes}.
function moverMes(anio, mes, delta) {
  const t = anio * 12 + mes + delta;
  return { anio: Math.floor(t / 12), mes: ((t % 12) + 12) % 12 };
}

// Texto corto del botón de fecha: «Hoy · vie 18 dic», «Mañana · …», «lun 21 dic».
function etiquetaDia(y, hoy) {
  if (!y) return 'Elegir día';
  const p = y.split('-').map(Number);
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  let t = DIAS_CORTOS[d.getUTCDay()] + ' ' + p[2] + ' ' + MESES[p[1] - 1].slice(0, 3);
  if (hoy && p[0] !== Number(hoy.slice(0, 4))) t += ' ' + p[0];
  const rel = !hoy ? '' : y === hoy ? 'Hoy' : y === sumarDias(hoy, 1) ? 'Mañana' : y === sumarDias(hoy, -1) ? 'Ayer' : '';
  return rel ? rel + ' · ' + t : t;
}
// </calendario>

// ── Nueva cita (reglas puras) ─────────────────────────────────
// El paso a paso para crear una cita desde el móvil. Sin dinero: ni precios, ni
// depósitos, ni packs. Las reglas de servicios son las mismas que las del
// servidor (motor1.js): si aquí algo se deja pasar, el servidor lo para igual.
// <nueva-cita>
const NC_PASOS = ['¿Para quién?', '¿Qué mascotas?', '¿Qué servicio?', '¿Cuándo?', '¿Hay que recogerlo?', 'Revisa y crea'];
const NC_MAX_MASCOTAS = 4;
const NC_SERVICIOS = [
  { s: 'Full grooming', d: 'Baño y corte completo' },
  { s: 'Bath & Tidy', d: 'Baño y retoque' },
  { s: 'Bath', d: 'Solo baño' },
  { s: 'Uñas', d: 'Corte de uñas' },
  { s: 'NATS', d: 'Limpieza dental' },
  { s: 'Puppy groom', d: 'Grooming de cachorro' },
  { s: 'Daycare', d: 'Guardería de día' },
  { s: 'Boarding', d: 'Hospedaje con noches' },
  { s: 'Visita al veterinario', d: 'Lo llevamos al vet' },
  { s: 'Meet & Greet', d: 'Primera visita' },
];
const NC_GRUPO = ['Full grooming', 'Bath & Tidy', 'Bath', 'Uñas', 'NATS', 'Puppy groom'];
const NC_SOLO = ['Meet & Greet'];
const NC_INCOMPATIBLES = [
  ['Full grooming', 'Bath & Tidy'], ['Full grooming', 'Bath'], ['Bath & Tidy', 'Bath'],
  ['Puppy groom', 'Full grooming'], ['Puppy groom', 'Bath & Tidy'], ['Puppy groom', 'Bath'],
  ['Uñas', 'Full grooming'], ['Uñas', 'Bath & Tidy'], ['Uñas', 'Puppy groom'],
];

// ¿Se puede añadir `s` a lo ya elegido?
function ncChoca(s, elegidos) {
  const otros = (elegidos || []).filter((x) => x !== s);
  if (!otros.length) return false;
  if (NC_SOLO.indexOf(s) !== -1 || otros.some((x) => NC_SOLO.indexOf(x) !== -1)) return true;
  return NC_INCOMPATIBLES.some((p) => (p[0] === s && otros.indexOf(p[1]) !== -1) || (p[1] === s && otros.indexOf(p[0]) !== -1));
}

// Tocar un servicio: lo quita si estaba; lo añade si no choca; si choca, nada.
function ncAlternar(elegidos, s) {
  const l = (elegidos || []).slice();
  const i = l.indexOf(s);
  if (i !== -1) { l.splice(i, 1); return l; }
  if (ncChoca(s, l)) return l;
  l.push(s);
  return l;
}

// "small", "Pequeña"… → true. Igual que el CRM.
function ncEsPequena(size) {
  const t = String(size || '').toLowerCase();
  return t.indexOf('peque') !== -1 || t === 'small' || t === 's';
}

// Los servicios de cada mascota (iguales para todas o uno por una).
function ncServiciosDe(e, m) {
  return e.mismo ? (e.servicios || []) : ((e.porMascota || {})[m.key] || []);
}
function ncTodos(e) {
  const out = [];
  (e.mascotas || []).forEach((m) => ncServiciosDe(e, m).forEach((s) => { if (out.indexOf(s) === -1) out.push(s); }));
  return out;
}

// Qué pide el paso "¿Cuándo?" según los servicios.
function ncNecesita(servicios) {
  const l = servicios || [];
  const grupo = l.some((s) => NC_GRUPO.indexOf(s) !== -1);
  const boarding = l.indexOf('Boarding') !== -1;
  const daycare = l.indexOf('Daycare') !== -1;
  return {
    huecos: grupo,                                   // hora de las libres
    hasta: boarding,                                 // día que se va
    entradaSalida: boarding || daycare,              // horas de llegada y salida
    horaLibre: !grupo && (l.indexOf('Visita al veterinario') !== -1 || l.indexOf('Meet & Greet') !== -1),
    soloBoarding: l.length > 0 && l.every((s) => s === 'Boarding'),
  };
}

// Qué falta para pasar del paso `p` (1–6). null = se puede seguir.
function ncFalta(e, p) {
  if (p === 1) {
    if (e.cliente) return null;
    if (!e.clienteNuevo) return 'Elige un cliente';
    if (!String(e.clienteNuevo.nombre || '').trim()) return 'Escribe el nombre del cliente';
    if (String(e.clienteNuevo.tel || '').replace(/\D/g, '').length < 7) return 'Escribe un teléfono válido';
    return null;
  }
  if (p === 2) {
    if (!(e.mascotas || []).length) return 'Elige al menos una mascota';
    if (e.mascotas.length > NC_MAX_MASCOTAS) return 'Como máximo ' + NC_MAX_MASCOTAS + ' mascotas';
    if (e.mascotas.some((m) => !String(m.nombre || '').trim())) return 'Falta el nombre de una mascota';
    return null;
  }
  if (p === 3) {
    const sin = e.mascotas.filter((m) => !ncServiciosDe(e, m).length)[0];
    if (sin) return e.mismo ? 'Elige un servicio' : 'Elige el servicio de ' + sin.nombre;
    return null;
  }
  if (p === 4) {
    const n = ncNecesita(ncTodos(e));
    if (!e.fecha) return 'Elige el día';
    if (n.huecos && !e.hora) return 'Elige la hora';
    if (n.hasta && !e.hasta) return 'Elige el día que se va';
    if (n.hasta && e.hasta <= e.fecha) return 'El boarding necesita al menos una noche';
    return null;
  }
  if (p === 5) return e.transporte === true || e.transporte === false ? null : 'Elige si hay transporte';
  return null;
}

// Las consultas de horas libres: una por cada combinación de grooming distinta.
// Cuentan las mascotas que van a grooming (ocupan un sitio cada una).
function ncConsultasHuecos(e) {
  const grupos = {};
  (e.mascotas || []).forEach((m) => {
    const g = ncServiciosDe(e, m).filter((s) => NC_GRUPO.indexOf(s) !== -1);
    if (!g.length) return;
    const k = g.slice().sort().join(',');
    (grupos[k] = grupos[k] || []).push(m);
  });
  const conGrooming = Object.keys(grupos).reduce((t, k) => t + grupos[k].length, 0);
  return Object.keys(grupos).map((k) => {
    const pequenas = grupos[k].every((m) => m.pequena);
    return '/api/availability?servicios=' + encodeURIComponent(k) + '&desde=' + e.fecha +
      '&mascotas=' + conGrooming + (pequenas ? '&pequena=true' : '');
  });
}

// Solo valen las horas que sirven a todas las consultas.
function ncIntersectar(listas) {
  if (!listas.length) return [];
  return listas[0].filter((h) => listas.every((l) => l.indexOf(h) !== -1));
}

// Lo que se manda al servidor: una mascota → /api/appointments; varias → /grupo.
function ncCuerpo(e) {
  const n = ncNecesita(ncTodos(e));
  const cliente = e.cliente
    ? { clientId: e.cliente.id, cliente: e.cliente.name || null, telefono: e.cliente.phone || null }
    : { clientId: null, cliente: String(e.clienteNuevo.nombre).trim(), telefono: String(e.clienteNuevo.tel).trim() };
  const comun = Object.assign(cliente, {
    fecha: e.fecha,
    hora: n.huecos ? e.hora : (n.horaLibre ? (e.horaLibre || null) : null),
    hasta: n.hasta ? e.hasta : null,
    horaEntrada: n.entradaSalida ? (e.horaEntrada || null) : null,
    horaSalida: n.entradaSalida ? (e.horaSalida || null) : null,
    transporte: e.transporte === true,
    notas: String(e.notas || '').trim() || null,
    forzar: e.forzar === true,
    estado: 'confirmed',
  });
  const ms = e.mascotas;
  if (ms.length === 1) {
    const m = ms[0];
    return { ruta: '/api/appointments', body: Object.assign(comun, {
      servicios: ncServiciosDe(e, m), petId: m.petId || null, mascota: m.nombre, raza: m.raza || null, tamano: m.size || null, pequena: !!m.pequena,
    }) };
  }
  return { ruta: '/api/appointments/grupo', body: Object.assign(comun, {
    servicios: ncTodos(e),
    mascotas: ms.map((m) => ({ petId: m.petId || null, mascota: m.nombre, raza: m.raza || null, tamano: m.size || null, pequena: !!m.pequena, servicios: ncServiciosDe(e, m) })),
  }) };
}

// Cómo se pinta un día en el calendario según sus cupos.
function ncNivelCupo(dia) {
  if (!dia) return null;
  if (dia.estado === 'cerrado' || dia.estado === 'bloqueado') return { txt: '', cls: 'cerrado' };
  if (dia.estado === 'pasado' || dia.estado === 'terminado') return null;
  if (dia.quedan <= 0) return { txt: 'lleno', cls: 'lleno' };
  return { txt: String(dia.quedan), cls: dia.quedan <= 3 ? 'poco' : 'ok' };
}
// </nueva-cita>

let toastTimer = null;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 2500);
}

async function api(ruta, opciones) {
  const o = opciones || {};
  const res = await fetch(BACKEND + ruta, {
    method: o.method || 'GET',
    headers: Object.assign({ 'Authorization': 'Bearer ' + getToken() }, o.body ? { 'Content-Type': 'application/json' } : {}),
    body: o.body ? JSON.stringify(o.body) : undefined,
  });
  // 401 = el token no vale (sin sesión, expiró o se cerró desde otro sitio):
  // ahí sí hay que mandar a la pantalla de entrar. 403 = sí está autenticada,
  // solo que esta ruta no es para su rol (p. ej. un driver topando con algo
  // fuera de su alcance, como /api/appointments) — no es que "se cerró la
  // sesión", así que no debe desconectarla ni borrarle el token.
  if (res.status === 401) { setToken(''); Auth.mostrarLogin(); throw new Error('Sesión terminada'); }
  const cuerpo = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(cuerpo.error || 'No se pudo completar');
  return cuerpo;
}

// Como api(), pero devuelve {code, body} sin lanzar por el código HTTP: solo lanza si no hay red.
// La cola de la revisión del vehículo lo necesita para distinguir "ya existe" de "sin conexión".
async function apiRaw(ruta, opciones) {
  const o = opciones || {};
  const res = await fetch(BACKEND + ruta, {
    method: o.method || 'GET',
    headers: Object.assign({ 'Authorization': 'Bearer ' + getToken() }, o.body ? { 'Content-Type': 'application/json' } : {}),
    body: o.body ? JSON.stringify(o.body) : undefined,
  });
  if (res.status === 401) { setToken(''); Auth.mostrarLogin(); return { code: 401, body: {} }; }
  return { code: res.status, body: await res.json().catch(() => ({})) };
}

// ── Hoja de confirmación (un paso, para lo irreversible) ──────
const Hoja = {
  // `delCalendario`: solo el calendario lo pasa; cualquier otra hoja que se abra
  // encima lo descarta, para que no quede a medias.
  abrir: function (html, delCalendario) { if (!delCalendario) Calendario.op = null; $('hoja').dataset.dueno = ''; $('hoja').innerHTML = html; $('velo').classList.add('on'); $('hoja').classList.add('on'); },
  cerrar: function () { $('velo').classList.remove('on'); $('hoja').classList.remove('on'); },
  // Tocar el fondo: con el calendario abierto equivale a Cancelar (vuelve a la hoja de origen).
  fondo: function () { if (Calendario.op) Calendario.cancelar(); else if ($('hoja').dataset.dueno === 'nc' && NuevaCita.e) NuevaCita.cerrar(); else this.cerrar(); },
};

// Calendario en la hoja inferior. Calendario.abrir({ valor, min, max, titulo,
// elegir(ymd), volver() }). `volver` (opcional) reabre la hoja de la que se vino
// si se cancela; sin él, cancelar solo cierra.
const Calendario = {
  op: null, anio: 0, mes: 0,
  abrir: function (op) {
    this.op = op || {};
    const base = this.op.valor || hoyYmd();
    this.anio = Number(base.slice(0, 4)); this.mes = Number(base.slice(5, 7)) - 1;
    this.pintar();
  },
  // Botón de fecha que abre el calendario (sustituye al selector nativo).
  boton: function (valor, accion, clase) {
    return '<button type="button" class="cal-campo' + (clase ? ' ' + clase : '') + '" onclick="' + accion + '">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg>' +
      '<span>' + esc(etiquetaDia(valor, hoyYmd())) + '</span></button>';
  },
  pintar: function () {
    const o = this.op, hoy = hoyYmd();
    const ant = moverMes(this.anio, this.mes, -1), sig = moverMes(this.anio, this.mes, 1);
    const ultimoAnt = sumarDias(this.anio + '-' + dos(this.mes + 1) + '-01', -1);
    const primeroSig = sig.anio + '-' + dos(sig.mes + 1) + '-01';
    const puedeAnt = !o.min || ultimoAnt >= o.min, puedeSig = !o.max || primeroSig <= o.max;
    let h = (o.titulo ? '<h3>' + esc(o.titulo) + '</h3>' : '') + (o.leyenda ? '<p class="aj-hint cal-leyenda">' + esc(o.leyenda) + '</p>' : '') +
      '<div class="cal-cab"><b>' + MESES[this.mes].charAt(0).toUpperCase() + MESES[this.mes].slice(1) + ' ' + this.anio + '</b>' +
      '<button class="cal-flecha" aria-label="Mes anterior"' + (puedeAnt ? ' onclick="Calendario.mover(-1)"' : ' disabled') + '>‹</button>' +
      '<button class="cal-flecha" aria-label="Mes siguiente"' + (puedeSig ? ' onclick="Calendario.mover(1)"' : ' disabled') + '>›</button></div>' +
      '<div class="cal-rejilla">' + ['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((d) => '<span class="cal-sem">' + d + '</span>').join('') +
      rejillaMes(this.anio, this.mes).map((c) => {
        const ok = enRango(c.ymd, o.min, o.max) && !(o.desactivar && o.desactivar(c.ymd));
        // Marca opcional bajo el número (p. ej. los cupos que quedan ese día).
        const mk = (o.marca && c.delMes && ok) ? o.marca(c.ymd) : null;
        const cls = 'cal-dia' + (c.delMes ? '' : ' fuera') + (c.ymd === o.valor ? ' sel' : '') + (c.ymd === hoy ? ' hoy' : '') + (mk ? ' con-marca m-' + mk.cls : '');
        return '<button class="' + cls + '"' + (ok ? ' onclick="Calendario.elegir(\'' + c.ymd + '\')"' : ' disabled') + ' aria-label="' + esc(diaBonito(c.ymd)) + (mk && mk.txt ? ', ' + esc(mk.txt === 'lleno' ? 'lleno' : mk.txt + ' cupos') : '') + '">' + c.dia +
          (mk && mk.txt ? '<small class="cal-marca">' + esc(mk.txt) + '</small>' : '') + '</button>';
      }).join('') + '</div>' +
      '<div class="fila-botones"><button class="btn-linea" onclick="Calendario.cancelar()">Cancelar</button>' +
      (enRango(hoy, o.min, o.max) ? '<button class="btn-linea btn-solido" onclick="Calendario.elegir(\'' + hoy + '\')">Hoy</button>' : '') + '</div>';
    Hoja.abrir(h, true);
  },
  mover: function (d) {
    const m = moverMes(this.anio, this.mes, d); this.anio = m.anio; this.mes = m.mes; this.pintar();
    if (this.op && this.op.alMover) this.op.alMover(m.anio, m.mes);
  },
  elegir: function (y) {
    const o = this.op || {};
    if (!enRango(y, o.min, o.max)) return;
    Hoja.cerrar(); this.op = null;
    if (o.elegir) o.elegir(y);
  },
  cancelar: function () {
    const o = this.op || {}; this.op = null;
    if (o.volver) o.volver(); else Hoja.cerrar();
  },
};

// ── Notificaciones ────────────────────────────────────────────
// Núcleo central de avisos (FASE 2). Fuente ÚNICA de verdad para los EVENTOS
// de notificación. Ante el ping `appointment_update` del WebSocket (que no trae
// payload) consulta las fuentes ya auditadas, construye una IDENTIDAD por evento
// y la compara contra un `seen-set` PERSISTIDO en localStorage (aislado por
// negocio+usuario): solo es NUEVO lo que no estuviera ya registrado. NO usa
// contadores. El primer arranque sin historial SIEMBRA el seen-set sin avisar
// (baseline). Emite un CustomEvent `kp:aviso` que las fases 4/5 pintarán; aquí
// todavía NO hay UI nueva. Los ESTADOS (transporte pendiente) NO pasan por el
// seen-set: su futuro badge (FASE 3) se calculará del estado real, nunca de aquí.
// <avis>
const Avis = {
  seen: {}, tieneBase: false, usuario: null, ocupado: false, pendiente: false,
  epoca: 0, syncTimer: null,               // epoca = guardia de sesión (logout/cambio de usuario)
  propias: {},                             // citas aceptadas en ESTE dispositivo: id → cuándo
  PROPIA_MS: 2 * 60 * 1000,                // cuánto vale esa marca (el ping llega en segundos)
  VENTANA_MS: 90 * 24 * 60 * 60 * 1000,    // poda del seen-set (90 días)
  DEBOUNCE_SYNC_MS: 400,                   // agrupa señales de ciclo de vida cercanas

  // ── Preferencias de notificación: las usa Push para saber qué avisos pide
  //    al servidor. La DETECCIÓN in-app no depende de ellas,
  //    solo del rol. ──
  activa:  function (tipo) { try { return localStorage.getItem('kp_notif_' + tipo) === '1'; } catch (e) { return false; } },
  guardar: function (tipo, on) { try { on ? localStorage.setItem('kp_notif_' + tipo, '1') : localStorage.removeItem('kp_notif_' + tipo); } catch (e) {} },

  // ── Identidad de cada evento (cerrada en FASE 1.B). ──
  idAprobada:  function (c) { return 'appt-confirmed:' + c.id + ':' + (c.confirmadaEl || ''); },
  idPendiente: function (c) { return 'appt-pending:' + c.id; },
  idTrayecto:  function (p) { return 'transport:' + p.id; },

  // ── Lo que hace uno mismo no se le avisa: quien acepta una cita en este
  //    dispositivo no recibe "Nueva cita" de esa misma cita. Se marca ANTES de
  //    pedirlo al servidor (el ping del WebSocket puede llegar antes que la
  //    respuesta) y se olvida si falla. Los demás dispositivos sí la avisan. ──
  aceptadaAqui:  function (id) { this.propias[id] = Date.now(); },
  olvidarPropia: function (id) { delete this.propias[id]; },
  esPropia: function (id) {
    const t = this.propias[id];
    if (t === undefined) return false;
    if (Date.now() - t > this.PROPIA_MS) { delete this.propias[id]; return false; }
    return true;
  },

  // ── seen-set persistido, aislado por negocio+usuario. El negocio y el usuario
  //    salen del JWT (businessId, userId); si no se puede decodificar, se cae al
  //    email. Así el set de un usuario/negocio nunca se mezcla con el de otro. ──
  clave: function () {
    let biz = 'sin-negocio', uid = 'anon';
    try {
      const p = JSON.parse(atob(getToken().split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      if (p.businessId) biz = String(p.businessId);
      if (p.userId) uid = String(p.userId);
    } catch (e) {}
    if (uid === 'anon' && this.usuario && this.usuario.email) uid = this.usuario.email;
    return 'kp_seen:' + biz + ':' + uid;
  },
  cargar: function () {
    this.seen = {}; this.tieneBase = false;
    try {
      const raw = localStorage.getItem(this.clave());
      if (raw) { const o = JSON.parse(raw); this.seen = (o && o.ids) || {}; this.tieneBase = true; this.podar(); }
    } catch (e) { this.seen = {}; this.tieneBase = false; }
  },
  persistir: function () {
    try { localStorage.setItem(this.clave(), JSON.stringify({ v: 1, ids: this.seen })); } catch (e) {}
  },
  podar: function () {
    const corte = Date.now() - this.VENTANA_MS;
    for (const k in this.seen) { if (this.seen[k] < corte) delete this.seen[k]; }
  },
  visto:  function (id) { return Object.prototype.hasOwnProperty.call(this.seen, id); },
  marcar: function (id) { this.seen[id] = Date.now(); },

  // ── Emisión: un evento interno que la UI (fases 4/5) consumirá. Aquí NO se
  //    pinta nada todavía. ──
  emitir: function (tipo, payload) {
    if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(new CustomEvent('kp:aviso', { detail: { tipo: tipo, payload: payload } }));
    }
  },

  // ── Candidatos desde las fuentes ya auditadas. Filtra por ROL: un DRIVER no
  //    puede consultar citas (/api/appointments → 403), así que ni se le piden,
  //    pero SÍ recibe trayectos (tiene acceso a Transporte).
  //
  //    TRANSPORTE como EVENTO (FASE 5): cada parada de /api/transport?date=hoy es
  //    un candidato con identidad `transport:<parada.id>`. Como van por el MISMO
  //    seen-set y el MISMO baseline que las citas, solo se emite "nuevo trayecto"
  //    cuando aparece una parada con id NUNCA visto: un cambio de estado de una
  //    parada existente NO cambia su id (no reemite), y las paradas presentes en
  //    el primer arranque se siembran sin avisar (baseline). Esto es un EVENTO,
  //    distinto del ESTADO "transporte pendiente" (badge, FASE 3), que se calcula
  //    aparte del estado real y NUNCA usa el seen-set.
  //    Si la consulta de transporte falla, se aísla: ni se fabrica un trayecto ni
  //    se abortan los eventos de cita (§17). ──
  recolectar: async function () {
    const esDriver = this.usuario && this.usuario.rol === 'driver';
    const out = [];
    if (!esDriver) {
      const pend = await api('/api/appointments?estado=por_aprobar');
      (pend || []).forEach(c => out.push({ id: this.idPendiente(c), tipo: 'cita_por_aprobar', payload: c }));
      const vivas = await api('/api/appointments?desde=' + hoyYmd() + '&estado=vivas');
      (vivas || []).forEach(c => { if (c.estado === 'confirmed' && c.confirmadaEl) out.push({ id: this.idAprobada(c), tipo: 'cita_aprobada', payload: c }); });
    }
    try {
      const hoy = hoyYmd();
      const tr = await api('/api/transport?date=' + hoy);
      ((tr && tr.paradas) || []).forEach(p => out.push({ id: this.idTrayecto(p), tipo: 'nuevo_trayecto', payload: { id: p.id, fecha: hoy } }));
    } catch (e) { if (typeof console !== 'undefined') console.warn('[Avis] no se pudo revisar transporte', e); }
    return out;
  },

  // ── Núcleo: identificar → comprobar → registrar de forma segura → emitir. La
  //    identidad se registra ANTES de emitir (para que una nueva evaluación no
  //    vuelva a producir el mismo evento); un fallo al emitir se controla y se
  //    loguea, nunca tumba la pasada ni pierde el registro. `emitir=false` =
  //    baseline (sembrar sin avisar). Un cerrojo evita pasadas solapadas
  //    (varios pings seguidos); si llega otra mientras corre, se encola una. ──
  procesar: async function (emitir) {
    if (this.ocupado) { this.pendiente = true; return; }
    this.ocupado = true;
    const ep = this.epoca;
    try {
      const cand = await this.recolectar();
      // Si la sesión cambió durante los fetch (logout / cambio de usuario), se
      // DESCARTA la respuesta: ni se marca, ni se persiste, ni se emite. Así una
      // respuesta tardía del usuario A nunca contamina al usuario B.
      if (ep !== this.epoca) return;
      for (const c of cand) {
        if (this.visto(c.id)) continue;
        this.marcar(c.id);
        if (c.tipo === 'cita_aprobada' && c.payload && this.esPropia(c.payload.id)) { this.olvidarPropia(c.payload.id); continue; }
        if (emitir) {
          try { this.emitir(c.tipo, c.payload); }
          catch (e) { if (typeof console !== 'undefined') console.warn('[Avis] fallo al emitir', c.tipo, e); }
        }
      }
      this.persistir();
    } catch (e) {
      if (typeof console !== 'undefined') console.warn('[Avis] fallo al revisar', e);
    } finally {
      this.ocupado = false;
      if (this.pendiente && ep === this.epoca) { this.pendiente = false; this.procesar(emitir); }
      else { this.pendiente = false; }
    }
  },

  // ── Arranque: carga el seen-set del usuario actual. Si NO había historial
  //    (instalación nueva, storage vacío, usuario nuevo), siembra SIN avisar
  //    (baseline). Si ya lo había, revisa y emite lo nuevo desde la última vez
  //    (cubre citas llegadas con la app cerrada). ──
  iniciar: async function () {
    this.usuario = (typeof Auth !== 'undefined') ? Auth.usuario : null;
    this.epoca++;                      // nueva sesión: invalida cualquier pasada anterior en vuelo
    this.cargar();
    const emitir = this.tieneBase;
    this.tieneBase = true;
    await this.procesar(emitir);
  },

  // ── Entrada desde el WebSocket: una pasada que SÍ emite, más el refresco de
  //    las pantallas vivas (eso último es cosa de cada pantalla, no del núcleo). ──
  alRecibirPing: function () {
    this.procesar(true).catch(function () {});
    if (typeof Citas !== 'undefined') Citas.refrescarPorEvento();
  },

  // ── Resincronización (FASE 6): ÚNICA vía ante reconexión de WebSocket, vuelta
  //    online o la app volviéndose visible. No es un segundo sistema: reutiliza
  //    el MISMO pipeline (recolectar → diff contra seen-set → emitir), así que
  //    recupera lo perdido mientras estuvo suspendida sin duplicar lo ya visto.
  //    No consulta si no hay usuario o si el dispositivo está offline (se esperará
  //    al evento 'online'). Agrupa señales cercanas con un pequeño debounce para
  //    no lanzar varios GET por un mismo retorno. ──
  sincronizar: function (motivo) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;   // offline → esperar 'online'
    if (!this.usuario) return;                                                     // sin sesión → nada que sincronizar
    if (typeof getToken === 'function' && !getToken()) return;
    if (this.syncTimer) return;        // ya hay una sincronización agrupando señales
    const ep = this.epoca;
    this.syncTimer = setTimeout(() => {
      this.syncTimer = null;
      if (ep !== this.epoca) return;   // la sesión cambió durante el debounce
      this.procesar(true);             // emite solo lo nuevo (el seen-set deduplica)
    }, this.DEBOUNCE_SYNC_MS);
  },

  // ── Cierre de sesión: olvida el estado EN MEMORIA para que el próximo login
  //    cargue el suyo. Incrementa la época e invalida el debounce pendiente, de
  //    modo que ninguna respuesta/sincronización en vuelo del usuario anterior
  //    emita ni toque el seen-set del nuevo. NO borra el seen-set de localStorage
  //    (si el mismo usuario vuelve, no debe recibir de golpe lo antiguo). ──
  alCerrarSesion: function () {
    this.epoca++;
    if (this.syncTimer) { clearTimeout(this.syncTimer); this.syncTimer = null; }
    this.seen = {}; this.tieneBase = false; this.usuario = null; this.ocupado = false; this.pendiente = false;
    this.propias = {};
  },
};
// </avis>

// ── Notificaciones push (llegan con la app cerrada) ───────────
// Avis/AvisosUI solo avisan DENTRO de la app abierta. Para que el aviso salte en
// el teléfono con la app cerrada o la pantalla bloqueada hace falta Web Push:
// el servidor manda el aviso al servicio de push (Apple/Google) y el service
// worker lo muestra. Aquí solo se SUSCRIBE el teléfono y se le dice al servidor
// qué tipos quiere; quién y cuándo se envía lo decide el backend
// (contrato: pruebas/CONTRATO-push.md). En iPhone solo funciona con la app
// añadida a la pantalla de inicio (iOS 16.4 o posterior).
// <push>
// Clave pública VAPID (base64url) → bytes para pushManager.subscribe.
function b64urlABytes(s) {
  const b64 = String(s || '').replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s || '').length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesAB64url(buf) {
  if (!buf) return '';
  const u = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < u.length; i++) bin += String.fromCharCode(u[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Por qué este teléfono no puede recibir push (texto para el usuario), o null si puede.
function diagnosticoPush(e) {
  if (e.ios && !e.instalada) return 'En iPhone, añade primero la app a la pantalla de inicio (Compartir → Añadir a pantalla de inicio) y ábrela desde ese icono.';
  if (!e.soporta) return e.ios ? 'Actualiza el iPhone a iOS 16.4 o posterior para recibir avisos.' : 'Este teléfono o navegador no admite notificaciones.';
  if (e.permiso === 'denied') return e.ios
    ? 'Las notificaciones están bloqueadas. Actívalas en Ajustes del iPhone → Notificaciones → Kisses and Paws.'
    : 'Las notificaciones están bloqueadas. Actívalas en los permisos del navegador para este sitio.';
  return null;
}

// Qué tipos pide este usuario al servidor (el conductor no recibe citas).
function tiposPush(prefs, rol) {
  return { citas: !!prefs.citas && rol !== 'driver', traslados: !!prefs.traslados };
}

// Qué guía mostrar al entrar, o null. Solo si el servidor ya envía avisos, si
// no los tiene activados y si no la descartó hace poco.
//  'instalar': iPhone en Safari → explicar cómo añadirla a la pantalla de inicio.
//  'activar' : ya se puede → ofrecer activarlos con un toque (el permiso exige un toque).
function pasoPush(e, o) {
  if (!o.servidor || o.algunaActiva) return null;
  if (o.descartadaHasta && o.ahora < o.descartadaHasta) return null;
  if (e.ios && !e.instalada) return 'instalar';
  // 'granted' sin avisos activos: p. ej. otra persona entra en un iPhone ya con permiso.
  if (e.soporta && (e.permiso === 'default' || e.permiso === 'granted')) return 'activar';
  return null;
}

// Número del icono de la app (iPhone instalada, Android, escritorio): entero >= 0.
function numeroIcono(n) {
  const v = Math.floor(Number(n));
  return Number.isFinite(v) && v > 0 ? Math.min(v, 99) : 0;
}

// A qué pantalla lleva tocar una notificación, respetando el rol.
function pantallaDePush(pantalla, rol) {
  if (pantalla === 'transporte') return 'transporte';
  if (pantalla === 'citas') return rol === 'driver' ? 'transporte' : 'citas';
  return null;
}
// </push>

const Push = {
  servidor: null,     // null = sin comprobar · false = el backend aún no admite push

  entorno: function () {
    const n = typeof navigator !== 'undefined' ? navigator : {};
    const ua = n.userAgent || '';
    const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && n.maxTouchPoints > 1);
    const instalada = n.standalone === true || (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches);
    return {
      ios, instalada,
      soporta: 'serviceWorker' in n && typeof PushManager !== 'undefined' && typeof Notification !== 'undefined' && !!window.isSecureContext,
      permiso: typeof Notification !== 'undefined' ? Notification.permission : 'no',
    };
  },
  diagnostico: function () { return diagnosticoPush(this.entorno()); },
  rol: function () { return (Auth.usuario && Auth.usuario.rol) || ''; },

  registro: function () {
    return Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error('El service worker no está listo')), 6000))]);
  },

  // Interruptor de Ajustes. Pide permiso (tiene que ser desde el toque), guarda
  // la preferencia y la sincroniza con el servidor. Devuelve si quedó como se pidió.
  cambiar: async function (tipo, on) {
    if (on) {
      const diag = this.diagnostico();
      if (diag) { toast(diag); return false; }
      let p = Notification.permission;
      if (p === 'default') { try { p = await Notification.requestPermission(); } catch (e) {} }
      if (p !== 'granted') { toast('Sin permiso, el teléfono no puede mostrar avisos'); return false; }
    }
    const antes = Avis.activa(tipo);
    Avis.guardar(tipo, on);
    const r = await this.sincronizar();
    if (!r.ok) { Avis.guardar(tipo, antes); toast(r.motivo); return false; }
    return true;
  },

  // Deja el servidor al día con las preferencias: alta (o renovación) si hay
  // algún tipo activo, baja si no queda ninguno.
  sincronizar: async function () {
    const tipos = tiposPush({ citas: Avis.activa('citas'), traslados: Avis.activa('traslados') }, this.rol());
    try {
      if (!tipos.citas && !tipos.traslados) { await this.baja(); return { ok: true }; }
      if (this.diagnostico()) return { ok: false, motivo: this.diagnostico() };
      const c = await apiRaw('/api/push/clave');
      if (c.code === 404) { this.servidor = false; return { ok: false, motivo: 'El servidor todavía no envía notificaciones. Se podrán activar en cuanto esté listo.' }; }
      if (c.code !== 200 || !c.body.clave) return { ok: false, motivo: 'No se pudieron activar las notificaciones' };
      this.servidor = true;
      const reg = await this.registro();
      let sub = await reg.pushManager.getSubscription();
      // Si el servidor cambió de clave, la suscripción vieja ya no le sirve.
      if (sub && sub.options && sub.options.applicationServerKey && bytesAB64url(sub.options.applicationServerKey) !== c.body.clave) {
        await sub.unsubscribe().catch(() => {}); sub = null;
      }
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlABytes(c.body.clave) });
      await api('/api/push/suscripcion', { method: 'PUT', body: { suscripcion: sub.toJSON(), tipos } });
      return { ok: true };
    } catch (e) {
      return { ok: false, motivo: 'No se pudieron activar las notificaciones: ' + (e && e.message || 'error') };
    }
  },

  // Este teléfono deja de recibir avisos (preferencias apagadas o cierre de sesión).
  // El token se toma al empezar: al cerrar sesión se borra justo después.
  baja: async function () {
    if (!this.entorno().soporta) return;
    const token = getToken();
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    if (!sub) return;
    if (token) await fetch(BACKEND + '/api/push/suscripcion', {
      method: 'DELETE', headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  },

  // Al entrar: si ya tenía avisos activados y permiso, renueva la suscripción en
  // silencio (el servicio de push puede cambiarla). Si no, y el servidor ya los
  // admite, ofrece la guía (instalar en iPhone o activar con un toque).
  alIniciar: async function () {
    // Las preferencias solo cuentan con permiso: las de la versión anterior (avisos
    // dentro de la app) pueden estar encendidas en un iPhone que nunca dio permiso.
    const activa = (Avis.activa('citas') || Avis.activa('traslados')) && !this.diagnostico() && Notification.permission === 'granted';
    if (activa) { this.sincronizar().catch(() => {}); return; }
    try {
      const c = await apiRaw('/api/push/clave');
      if (c.code === 404) this.servidor = false;            // el backend aún no lo tiene
      else if (c.code === 200 && c.body && c.body.clave) this.servidor = true;
      else return;                                          // error pasajero: no concluir nada
    } catch (e) { return; }
    let hasta = 0; try { hasta = Number(localStorage.getItem('kp_push_guia_hasta')) || 0; } catch (e) {}
    const paso = pasoPush(this.entorno(), { servidor: this.servidor, algunaActiva: false, descartadaHasta: hasta, ahora: Date.now() });
    const hojaAbierta = $('hoja') && $('hoja').classList.contains('on');   // no tapar lo que esté haciendo
    if (paso && Auth.usuario && !hojaAbierta) this.guia(paso);
  },

  guia: function (paso) {
    const compartir = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7"/></svg>';
    const mas = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8v8M8 12h8"/></svg>';
    if (paso === 'instalar') {
      Hoja.abrir('<h3>Recibe los avisos en tu iPhone</h3>' +
        '<p>Para que te lleguen las citas y los traslados aunque la app esté cerrada, añádela a la pantalla de inicio:</p>' +
        '<ol class="guia-pasos">' +
          '<li><span class="guia-ico">' + compartir + '</span><span>Toca <b>Compartir</b> en la barra de Safari.</span></li>' +
          '<li><span class="guia-ico">' + mas + '</span><span>Elige <b>Añadir a pantalla de inicio</b> y pulsa <b>Añadir</b>.</span></li>' +
          '<li><span class="guia-ico guia-app">K</span><span>Abre <b>Kisses &amp; Paws</b> desde el icono nuevo y activa los avisos.</span></li>' +
        '</ol>' +
        '<div class="fila-botones"><button class="btn-linea btn-solido" style="flex:1" onclick="Push.descartarGuia(1)">Entendido</button></div>');
      return;
    }
    Hoja.abrir('<h3>¿Activar los avisos?</h3>' +
      '<p>' + (this.rol() === 'driver' ? 'Te avisamos en el teléfono cuando haya un traslado nuevo' : 'Te avisamos en el teléfono cuando entre una cita por aprobar o un traslado nuevo') + ', aunque la app esté cerrada. Puedes cambiarlo en Ajustes.</p>' +
      '<div class="fila-botones"><button class="btn-linea" onclick="Push.descartarGuia(7)">Ahora no</button>' +
      '<button class="btn-linea btn-solido" onclick="Push.activarTodo()">Activar avisos</button></div>');
  },
  descartarGuia: function (dias) {
    try { localStorage.setItem('kp_push_guia_hasta', String(Date.now() + dias * 864e5)); } catch (e) {}
    Hoja.cerrar();
  },

  // Botón de la guía: pide permiso desde este toque y activa los tipos de su rol.
  activarTodo: async function () {
    const diag = this.diagnostico();
    if (diag) { Hoja.cerrar(); toast(diag); return; }
    let p = Notification.permission;
    if (p === 'default') { try { p = await Notification.requestPermission(); } catch (e) {} }
    Hoja.cerrar();
    if (p !== 'granted') { this.descartarGuia(7); toast('Sin permiso no se pueden mostrar avisos. Puedes activarlos en Ajustes.'); return; }
    if (this.rol() !== 'driver') Avis.guardar('citas', true);
    Avis.guardar('traslados', true);
    const r = await this.sincronizar();
    if (!r.ok) { Avis.guardar('citas', false); Avis.guardar('traslados', false); toast(r.motivo); return; }
    toast('Avisos activados');
    if (App.actual === 'ajustes') Ajustes.abrir();
  },

  // Número sobre el icono de la app (citas por aprobar). Donde no existe, nada.
  numero: function (n) {
    try {
      if (typeof navigator === 'undefined' || !navigator.setAppBadge) return;
      const v = numeroIcono(n);
      (v ? navigator.setAppBadge(v) : navigator.clearAppBadge()).catch(() => {});
    } catch (e) {}
  },

  // Al salir: que este teléfono no siga recibiendo avisos de la cuenta, y que
  // quien entre después no herede las preferencias (tendrá que activarlas él).
  alCerrarSesion: function () {
    this.numero(0);
    return this.baja().catch(() => {}).then(() => { Avis.guardar('citas', false); Avis.guardar('traslados', false); });
  },

  // Tocar una notificación: el service worker avisa a la app (o la abre con ?abrir=).
  abrirPantalla: function (pantalla) {
    const sec = pantallaDePush(pantalla, this.rol());
    if (sec && Auth.usuario) App.ir(sec);
  },
  escuchar: function () {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data && e.data.tipo === 'kp-abrir') this.abrirPantalla(e.data.pantalla);
    });
  },
};

// ── UI de avisos in-app (FASE 4) ──────────────────────────────
// Presenta los EVENTOS de cita que emite Avis (`kp:aviso`). NO decide si algo es
// nuevo, NO consulta datos, NO toca el seen-set, NO vuelve a emitir: solo pinta.
//   Avis = ¿es nuevo?   ·   AvisosUI = ¿cómo lo muestro?
// Un único elemento #aviso reutilizado (nunca una pila); texto por textContent
// (sin innerHTML, sin PII). Defensa de rol EXTRA: el driver nunca ve avisos de
// cita, aunque llegara el evento por error. No usa Notification API ni Push.
// <avisos-ui>
const AvisosUI = {
  cola: [], timer: null, DURACION_MS: 6000,

  init: function () {
    if (typeof window === 'undefined') return;
    window.addEventListener('kp:aviso', (e) => {
      try { this.alAviso(e && e.detail); }
      catch (x) { if (typeof console !== 'undefined') console.warn('[AvisosUI] fallo al presentar', x); }
    });
  },

  // Tipos soportados. Defensa de rol SOLO para citas (el driver no las ve). El
  // evento de transporte "nuevo_trayecto" sí es para cualquier rol con acceso a
  // Transporte (incluido el driver): no se le aplica la restricción de citas.
  permitido: function (tipo) {
    if (tipo === 'nuevo_trayecto') return true;
    if (tipo !== 'cita_aprobada' && tipo !== 'cita_por_aprobar') return false;
    const rol = (typeof Auth !== 'undefined' && Auth.usuario && Auth.usuario.rol) || '';
    return rol !== 'driver';
  },

  alAviso: function (detalle) {
    if (!detalle || !this.permitido(detalle.tipo)) return;
    this.cola.push(detalle);          // coalescencia: un único elemento, no una pila
    this.pintar();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.ocultar(), this.DURACION_MS);
  },

  textos: function () {
    const n = this.cola.length;
    if (n === 1) {
      const t = this.cola[0].tipo;
      if (t === 'cita_aprobada')    return { t: 'Nueva cita', s: 'Toca para verla' };
      if (t === 'cita_por_aprobar') return { t: 'Nueva cita por aprobar', s: 'Toca para revisarla' };
      return { t: 'Nuevo trayecto', s: 'Toca para verlo' };
    }
    const unico = this.cola.every((e) => e.tipo === this.cola[0].tipo) ? this.cola[0].tipo : null;
    if (unico === 'cita_por_aprobar') return { t: n + ' citas por aprobar', s: 'Toca para revisarlas' };
    if (unico === 'cita_aprobada')    return { t: n + ' citas nuevas', s: 'Toca para verlas' };
    if (unico === 'nuevo_trayecto')   return { t: n + ' trayectos nuevos', s: 'Toca para verlos' };
    return { t: n + ' avisos nuevos', s: 'Toca para verlos' };   // mezcla de tipos
  },

  pintar: function () {
    const el = $('aviso'); if (!el) return;
    const tx = this.textos();
    const t = el.querySelector('.aviso-t'), s = el.querySelector('.aviso-s');
    if (t) t.textContent = tx.t;        // textContent: sin innerHTML, sin datos del backend
    if (s) s.textContent = tx.s;
    el.classList.add('on');
  },

  alTocar: function () {
    const cola = this.cola.slice();
    this.ocultar();
    if (!cola.length) return;
    // Solo trayectos → Transporte (cualquier rol). Mínimo aceptable: abrir la
    // pantalla y dejar que cargue su estado; el payload.fecha queda reservado
    // para una mejora futura de navegación (§12).
    if (cola.every((e) => e.tipo === 'nuevo_trayecto')) { App.ir('transporte'); return; }
    // Citas (o mezcla): defensa de rol + navegación de citas existente.
    if (typeof Auth !== 'undefined' && Auth.usuario && Auth.usuario.rol === 'driver') return;
    App.ir('citas');
    if (cola.length === 1 && cola[0].tipo === 'cita_aprobada') {
      Citas.cambiar('agenda');          // las confirmadas viven en la Agenda
      const id = cola[0].payload && cola[0].payload.id;
      if (id && typeof Citas.ver === 'function') { try { Citas.ver(id); } catch (e) {} }
    } else {
      Citas.cambiar('aprobar');         // pendientes o varias → Por aprobar
    }
  },

  ocultar: function () {
    clearTimeout(this.timer); this.timer = null;
    this.cola = [];
    const el = $('aviso'); if (el) el.classList.remove('on');
  },
};
// </avisos-ui>

// ══════════════════════════════════════════════════════════════
// Autenticación (reutiliza el JWT existente)
// ══════════════════════════════════════════════════════════════
const Auth = {
  usuario: null,

  init: function () {
    const g = $('liBackend'); if (g) g.value = backendGuardado || '';
    // En la versión publicada, el campo "Servidor" sobra y solo confunde: se oculta.
    if (!APP_LOCAL) { const s = document.querySelector('.login-avanzado'); if (s) s.style.display = 'none'; }
    $('liVer').addEventListener('click', () => {
      const i = $('liPass'); i.type = i.type === 'password' ? 'text' : 'password';
    });
    $('loginForm').addEventListener('submit', e => { e.preventDefault(); this.entrar(); });
    if (getToken()) this.arrancar(); else this.mostrarLogin();
  },

  entrar: async function () {
    const email = $('liEmail').value.trim();
    const pass = $('liPass').value;
    const srv = $('liBackend').value.trim();
    if (srv) { BACKEND = srv.replace(/\/+$/, ''); try { localStorage.setItem('kp_backend', BACKEND); } catch (e) {} }
    $('liError').textContent = '';
    $('liEntrar').disabled = true; $('liEntrar').textContent = 'Entrando…';
    try {
      const r = await fetch(BACKEND + '/api/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: pass }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'No se pudo entrar');
      setToken(d.token);
      this.usuario = d.usuario || null;
      this.arrancar();
    } catch (e) {
      $('liError').textContent = e.message === 'Failed to fetch' ? 'No se pudo conectar con el servidor' : e.message;
    } finally {
      $('liEntrar').disabled = false; $('liEntrar').textContent = 'Entrar';
    }
  },

  arrancar: async function () {
    if (!this.usuario) {
      try { this.usuario = await api('/api/auth/me'); } catch (e) { return; }
    }
    $('pantallaLogin').style.display = 'none';
    $('app').classList.add('on');
    // Rol driver (Fase 1): solo ve Transporte, Clientes y Ajustes en la
    // navegación — Citas se oculta. Las restricciones dentro de
    // Ajustes quedan para una fase aparte, todavía sin definir; aquí no se
    // toca nada de Ajustes.
    // La navegación se pinta según el rol ACTUAL, partiendo siempre de la nav
    // completa: así un login anterior de driver (sin recargar la página) no deja
    // botones ocultos para el owner que entra después.
    document.querySelectorAll('#nav button[data-sec]').forEach(b => { b.style.display = ''; });
    const esDriver = this.usuario && this.usuario.rol === 'driver';
    if (esDriver) {
      ['citas'].forEach(sec => {
        const b = document.querySelector('#nav button[data-sec="' + sec + '"]');
        if (b) b.style.display = 'none';
      });
    }
    Vivo.huboReady = false;   // el primer 'ready' de esta sesión no debe resincronizar (baseline lo cubre)
    Vivo.conectar();
    App.ir(esDriver ? 'transporte' : 'citas');
    Avis.iniciar();   // carga el seen-set del usuario y siembra el baseline (el primer arranque no avisa)
    actualizarBadgeTransporte(Transporte.fecha);   // estado inicial del punto rojo de Transporte (ESTADO, no evento)
    Revision.iniciar();   // cola sin conexión de la revisión del vehículo + indicador de pendientes
    Push.alIniciar();     // renueva en silencio la suscripción push si ya estaba activada
    // Se abrió desde una notificación con la app cerrada: ir a esa pantalla.
    try {
      const abrir = new URLSearchParams(location.search).get('abrir');
      if (abrir) { Push.abrirPantalla(abrir); history.replaceState(null, '', location.pathname); }
    } catch (e) {}
  },

  mostrarLogin: function () {
    $('app').classList.remove('on');
    $('pantallaLogin').style.display = 'flex';
    $('liPass').value = '';
  },
};

// ══════════════════════════════════════════════════════════════
// Conexión en vivo (WebSocket) — el pulso de la app
// ══════════════════════════════════════════════════════════════
const Vivo = {
  ws: null, reintento: null, huboReady: false,

  conectar: function () {
    try {
      const url = BACKEND.replace(/^http/, 'ws') + '/ws';
      this.ws = new WebSocket(url);
      this.ws.onopen = () => this.ws.send(JSON.stringify({ type: 'auth', token: getToken() }));
      this.ws.onmessage = e => {
        let m = {}; try { m = JSON.parse(e.data); } catch (x) {}
        if (m.type === 'ready') {
          this.estado(true);
          // Un 'ready' posterior al primero es una RECONEXIÓN: pudieron perderse
          // eventos mientras estuvo caído → resincronizar (una sola vía, Avis).
          // El primer 'ready' de la sesión no sincroniza: el baseline de iniciar
          // ya dejó el estado al día.
          if (this.huboReady) Avis.sincronizar('ws-reconnect');
          if (this.huboReady) Revision.alVolver();   // reintenta la cola de la revisión del vehículo
          this.huboReady = true;
        }
        // appointment_update también cubre cambios de transporte: Avis detecta
        // los EVENTOS de cita y, por separado, se reconsulta el ESTADO del badge
        // de Transporte (ruta independiente, no pasa por Avis ni por el seen-set).
        if (m.type === 'appointment_update') { Avis.alRecibirPing(); actualizarBadgeTransporte(Transporte.fecha); Revision.refrescarIndicador(); }
        // La revisión del vehículo: un mensaje sin datos; cada cliente reconsulta su estado.
        if (m.type === 'vehicle_check_update') Revision.alRecibirPing();
      };
      this.ws.onclose = () => { this.estado(false); this.programarReintento(); };
      this.ws.onerror = () => { try { this.ws.close(); } catch (x) {} };
    } catch (e) { this.estado(false); }
  },

  programarReintento: function () {
    clearTimeout(this.reintento);
    this.reintento = setTimeout(() => { if (getToken()) this.conectar(); }, 5000);
  },

  estado: function (ok) {
    const v = $('vivo'), p = v.querySelector('.punto');
    v.classList.toggle('on', ok);
    p.classList.toggle('off', !ok);
    $('vivoTxt').textContent = ok ? 'En vivo' : 'Reconectando…';
  },
};

// ══════════════════════════════════════════════════════════════
// Navegación entre las 4 secciones
// ══════════════════════════════════════════════════════════════
const App = {
  actual: null,
  titulos: { citas: 'Citas', clientes: 'Clientes', transporte: 'Transporte', ajustes: 'Ajustes', revision: 'Revisión' },

  ir: function (sec) {
    if (!this.titulos[sec]) sec = 'citas';   // pantalla que ya no existe (p. ej. la antigua de Informes)
    this.actual = sec;
    $('tituloPantalla').textContent = this.titulos[sec];
    document.querySelectorAll('.pantalla').forEach(p => p.classList.toggle('activa', p.id === 'p-' + sec));
    document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.sec === sec));
    // La hamburguesa se marca cuando estamos en Ajustes (no es una pestaña del nav).
    $('btnAjustes').classList.toggle('on', sec === 'ajustes');
    ({ citas: Citas, clientes: Clientes, transporte: Transporte, ajustes: Ajustes, revision: Revision })[sec].abrir();
  },
};

const skeletons = n => Array.from({ length: n }, () => '<div class="sk sk-tarjeta"></div>').join('');

// ══════════════════════════════════════════════════════════════
// 1 · CITAS  — por aprobar / agenda, aprobar-rechazar, en vivo
// ══════════════════════════════════════════════════════════════
const Citas = {
  vista: 'aprobar', citas: [], cargado: false,
  fechaAgenda: null, agendaCitas: [], agendaCargando: false, agendaError: null,

  abrir: function () {
    if (!this.fechaAgenda) this.fechaAgenda = hoyYmd();
    if (!this.cargado) this.cargar();
    else { this.pintar(); if (this.vista === 'agenda') this.cargarAgenda(); }
  },

  // Refresco de la PANTALLA de citas cuando llega un cambio. La detección de
  // EVENTOS de notificación ya no vive aquí: la hace Avis (fuente única) antes
  // de llamar a esto desde Avis.alRecibirPing.
  refrescarPorEvento: function () {
    Cupos.olvidar();   // otra cita entró o salió: los cupos ya no valen
    if (App.actual === 'citas') { this.cargar(true); if (this.vista === 'agenda') this.cargarAgenda(); }
    else this.contarPendientes();
  },

  cargar: async function (silencioso) {
    this.cargado = true;
    if (!silencioso && this.vista === 'aprobar') $('p-citas').innerHTML = '<div class="seg-hueco"></div>' + skeletons(4);
    try {
      // Lo vivo (pendiente + confirmado) de hoy en adelante: de aquí salen los
      // pendientes y el número del badge. La agenda por día se pide aparte.
      this.citas = await api('/api/appointments?desde=' + hoyYmd() + '&estado=vivas');
    } catch (e) {
      $('p-citas').innerHTML = '<div class="vacio"><div class="vt">No se pudo cargar</div><div class="vs">' + esc(e.message) + '</div></div>';
      return;
    }
    this.pintar();
  },

  // La agenda se busca por día (como Transporte): confirmadas de esa fecha.
  cargarAgenda: async function () {
    const f = this.fechaAgenda;
    this.agendaCargando = true; this.agendaError = null;
    if (App.actual === 'citas' && this.vista === 'agenda') this.pintar();
    try {
      const [citas] = await Promise.all([
        api('/api/appointments?desde=' + f + '&hasta=' + f + '&estado=confirmed'),
        Cupos.cargar(f, f),   // nunca falla: sin cupos, la agenda se ve igual
      ]);
      if (this.fechaAgenda !== f) return;   // ya se pidió otro día
      this.agendaCitas = citas;
    } catch (e) { if (this.fechaAgenda !== f) return; this.agendaError = e.message; this.agendaCitas = []; }
    this.agendaCargando = false;
    if (App.actual === 'citas' && this.vista === 'agenda') this.pintar();
  },

  pendientes: function () { return this.citas.filter(c => c.estado === 'pending'); },

  contarPendientes: function () {
    const n = this.pendientes().length;
    const b = $('badgeCitas'); b.textContent = n; b.classList.toggle('on', n > 0);
    Push.numero(n);   // el mismo número sobre el icono de la app
  },

  pintar: function () {
    const pend = this.pendientes();
    this.contarPendientes();
    let h = '<div class="seg">' +
      '<button class="' + (this.vista === 'aprobar' ? 'on' : '') + '" onclick="Citas.cambiar(\'aprobar\')">Por aprobar' +
        (pend.length ? '<span class="cuenta">' + pend.length + '</span>' : '') + '</button>' +
      '<button class="' + (this.vista === 'agenda' ? 'on' : '') + '" onclick="Citas.cambiar(\'agenda\')">Agenda</button>' +
      '</div>';
    h += this.vista === 'aprobar' ? this.pintarAprobar(pend) : this.pintarAgenda();
    if (NuevaCita.puede()) h += '<button class="nc-fab" onclick="NuevaCita.abrir()" aria-label="Nueva cita"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Nueva cita</button>';
    $('p-citas').innerHTML = h;
  },

  cambiar: function (v) { this.vista = v; this.pintar(); if (v === 'agenda') this.cargarAgenda(); },

  // Tras crear una cita desde la app: se enseña la agenda de ese día.
  trasCrear: function (fecha) {
    this.fechaAgenda = fecha; this.vista = 'agenda';
    this.cargar(true);
    if (App.actual === 'citas') { this.pintar(); this.cargarAgenda(); }
  },

  pintarAprobar: function (pend) {
    if (!pend.length) return '<div class="vacio"><div class="vt">Nada por aprobar</div><div class="vs">Las solicitudes nuevas aparecen aquí en cuanto entran.</div></div>';
    return pend.map(c => this.tarjetaAprobar(c)).join('');
  },

  tarjetaAprobar: function (c) {
    const serv = (c.servicios && c.servicios.length ? c.servicios.join(' + ') : c.servicio) || 'Cita';
    return '<div class="tarjeta entrando" onclick="Citas.ver(\'' + c.id + '\')">' +
      '<div class="cita-cab"><span class="cli-nombre">' + esc(c.cliente || 'Sin nombre') + '</span>' +
        (c.transporte ? '<span class="chip suave">Transporte</span>' : '') + '</div>' +
      '<div class="cita-serv">' + (c.mascota ? esc(c.mascota) + ' · ' : '') + '<b>' + esc(serv) + '</b></div>' +
      '<div class="cli-linea"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg>' +
        esc(diaBonito(ymd(c.fecha))) + (c.hora ? ' · ' + esc(c.hora) : '') + '</div>' +
      '<div class="fila-botones decidir">' +
        '<button class="btn-linea" data-rechazar="' + esc(c.id) + '">Rechazar</button>' +
        '<button class="btn-linea btn-solido" onclick="event.stopPropagation();Citas.aceptar(\'' + c.id + '\')">Aceptar</button>' +
      '</div></div>';
  },

  pintarAgenda: function () {
    const esHoy = this.fechaAgenda === hoyYmd();
    let h = '<div class="tr-fecha">' +
      '<button class="tr-nav" onclick="Citas.agDia(-1)" aria-label="Día anterior">‹</button>' +
      Calendario.boton(this.fechaAgenda, 'Citas.abrirCalendario()') +
      '<button class="tr-nav" onclick="Citas.agDia(1)" aria-label="Día siguiente">›</button>' +
      (esHoy ? '' : '<button class="tr-hoy" onclick="Citas.agHoy()">Hoy</button>') +
      '</div>';
    h += Cupos.tarjeta(this.fechaAgenda);
    if (this.agendaCargando) return h + skeletons(3);
    if (this.agendaError) return h + '<div class="vacio"><div class="vt">No se pudo cargar</div><div class="vs">' + esc(this.agendaError) + '</div></div>';
    const ag = this.agendaCitas.slice().sort((a, b) => (a.hora || '').localeCompare(b.hora || ''));
    if (!ag.length) return h + '<div class="vacio"><div class="vt">Sin citas ese día</div><div class="vs">Cambia de día con las flechas o el calendario.</div></div>';
    h += '<div class="titulo-dia">' + esc(diaBonito(this.fechaAgenda)) + '</div>';
    h += ag.map(c => this.tarjetaAgenda(c)).join('');
    return h;
  },

  tarjetaAgenda: function (c) {
    const serv = (c.servicios && c.servicios.length ? c.servicios.join(' + ') : c.servicio) || 'Cita';
    // Fila compacta: hora a la izquierda, quién y qué servicio al centro.
    return '<div class="tarjeta cita-fila" onclick="Citas.ver(\'' + idSeguro(c.id) + '\')">' +
      '<span class="cita-hora">' + esc(c.hora || 'Día') + '</span>' +
      '<div class="cita-cuerpo"><div class="cita-cliente">' + esc(c.cliente || 'Sin nombre') + (c.mascota ? ' · ' + esc(c.mascota) : '') + '</div>' +
      '<div class="cita-serv">' + esc(serv) + '</div></div>' +
      (c.transporte ? '<span class="chip suave">Transporte</span>' : '') + '</div>';
  },

  agDia:   function (delta) { this.fechaAgenda = sumarDias(this.fechaAgenda, delta); this.cargarAgenda(); },
  agFecha: function (v) { if (v) { this.fechaAgenda = v; this.cargarAgenda(); } },
  abrirCalendario: function () { Calendario.abrir({ valor: this.fechaAgenda, elegir: (v) => this.agFecha(v) }); },
  agHoy:   function () { this.fechaAgenda = hoyYmd(); this.cargarAgenda(); },

  // Detalle de una cita en una hoja (no pantalla completa).
  ver: function (id) {
    const c = this.citas.concat(this.agendaCitas).find(x => x.id === id);
    if (!c) return;
    const serv = (c.servicios && c.servicios.length ? c.servicios.join(' + ') : c.servicio) || 'Cita';
    const tel = (c.telefono || '').replace(/[^\d+]/g, '');
    const wa = tel.replace(/^\+?1?/, '');
    const est = { pending: 'Por aprobar', confirmed: 'Confirmada', completed: 'Completada', cancelled: 'Cancelada', no_show: 'No vino' }[c.estado] || c.estado;
    const fila = (l, v) => v ? '<div class="det-fila"><span>' + esc(l) + '</span><b>' + esc(v) + '</b></div>' : '';
    let h = '<h3>' + esc(c.cliente || 'Sin nombre') + '</h3>' +
      '<div class="det">' +
        fila('Estado', est) +
        fila('Mascota', c.mascota) +
        fila('Raza', c.raza) +
        fila('Servicio', serv) +
        fila('Día', diaBonito(ymd(c.fecha)) + (c.hora ? ' · ' + c.hora : '')) +
        (c.hasta ? fila('Se va', diaBonito(ymd(c.hasta))) : '') +
        (c.transporte ? fila('Transporte', 'Sí') : '') +
        fila('Teléfono', c.telefono) +
        fila('Referencia', c.codigoReserva) +
        fila('Notas', c.notas) +
      '</div>';
    if (c.telefono) h += '<div class="fila-botones">' +
      '<a class="btn-linea btn-tinta" href="tel:' + esc(tel) + '"><svg viewBox="0 0 24 24" stroke="currentColor" fill="none"><path d="M5 4h4l2 5-3 2a11 11 0 005 5l2-3 5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z"/></svg>Llamar</a>' +
      '<a class="btn-linea btn-wa" href="https://wa.me/1' + esc(wa) + '" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" stroke="currentColor" fill="none"><path d="M12 3a9 9 0 00-8 13l-1 5 5-1a9 9 0 103.9-17z"/></svg>WhatsApp</a>' +
      '</div>';
    if (c.estado === 'pending') h += '<div class="fila-botones">' +
      '<button class="btn-linea" data-rechazar="' + esc(c.id) + '">Rechazar</button>' +
      '<button class="btn-linea btn-solido" onclick="Hoja.cerrar();Citas.aceptar(\'' + c.id + '\')">Aceptar</button>' +
      '</div>';
    h += '<button class="btn-linea" style="width:100%;margin-top:9px" onclick="Hoja.cerrar()">Cerrar</button>';
    Hoja.abrir(h);
  },

  aceptando: {},   // ids con la aceptación en vuelo: un doble toque no manda dos peticiones
  aceptar: async function (id) {
    if (this.aceptando[id]) return;
    this.aceptando[id] = true;
    Avis.aceptadaAqui(id);   // así este dispositivo no se avisa a sí mismo de la cita que acaba de aceptar
    try { await api('/api/appointments/' + id + '/estado', { method: 'POST', body: { estado: 'confirmed' } }); toast('Cita aceptada'); await this.cargar(true); if (this.vista === 'agenda') this.cargarAgenda(); }
    catch (e) { Avis.olvidarPropia(id); toast(e.message); }
    finally { delete this.aceptando[id]; }
  },

  // Solo recibe el id. El nombre se busca en las citas ya cargadas: viene del
  // formulario público de reservas, así que nunca viaja dentro de un onclick
  // (ahí el navegador deshace el escape antes de ejecutarlo y un nombre con
  // comillas se convertía en código).
  rechazar: function (id) {
    const c = this.citas.concat(this.agendaCitas).find(x => x.id === id);
    const nombre = c ? c.cliente : '';
    Hoja.abrir(
      '<h3>Rechazar la cita</h3>' +
      '<p>La de ' + esc(nombre || 'este cliente') + ' se cancelará. Es una acción que no se deshace.</p>' +
      '<textarea id="rzMotivo" rows="2" placeholder="Motivo (opcional)"></textarea>' +
      '<div class="fila-botones">' +
        '<button class="btn-linea" onclick="Hoja.cerrar()">No</button>' +
        '<button class="btn-linea" style="background:var(--rojo);border-color:transparent;color:#fff" data-confirmar-rechazo="' + esc(id) + '">Sí, rechazar</button>' +
      '</div>'
    );
  },

  confirmarRechazo: async function (id) {
    const motivo = ($('rzMotivo') || {}).value || '';
    Hoja.cerrar();
    try { await api('/api/appointments/' + id + '/estado', { method: 'POST', body: { estado: 'cancelled', motivo } }); toast('Cita rechazada'); await this.cargar(true); if (this.vista === 'agenda') this.cargarAgenda(); }
    catch (e) { toast(e.message); }
  },
};

// Los botones de rechazar llevan el id de la cita como dato (data-*), no como
// código. Se escucha en fase de captura para cortar el clic antes de que llegue
// a la tarjeta, que si no abriría también su detalle (lo que antes hacía el
// event.stopPropagation() del onclick).
document.addEventListener('click', function (e) {
  const b = e.target && e.target.closest && e.target.closest('[data-rechazar],[data-confirmar-rechazo]');
  if (!b) return;
  e.stopPropagation();
  if (b.hasAttribute('data-rechazar')) Citas.rechazar(b.getAttribute('data-rechazar'));
  else Citas.confirmarRechazo(b.getAttribute('data-confirmar-rechazo'));
}, true);

// ══════════════════════════════════════════════════════════════
// 2 · CLIENTES — solo directorio de contacto (buscar, llamar, WhatsApp)
// ══════════════════════════════════════════════════════════════
const Clientes = {
  lista: [], cargado: false, filtro: '',

  abrir: function () { if (!this.cargado) this.cargar(); else this.pintar(); },

  cargar: async function () {
    this.cargado = true;
    $('p-clientes').innerHTML = '<input class="buscar" disabled placeholder="Buscar…">' + skeletons(5);
    try { this.lista = await api('/api/clients'); }
    catch (e) { $('p-clientes').innerHTML = '<div class="vacio"><div class="vt">No se pudo cargar</div><div class="vs">' + esc(e.message) + '</div></div>'; return; }
    this.pintar();
  },

  pintar: function () {
    const h = '<input class="buscar" id="cliBuscar" placeholder="Buscar por nombre, teléfono o mascota" value="' + esc(this.filtro) + '" oninput="Clientes.buscar(this.value)">' +
      '<div id="cliLista">' + this.filas() + '</div>';
    $('p-clientes').innerHTML = h;
    const b = $('cliBuscar'); if (b && this.filtro) { b.focus(); b.setSelectionRange(b.value.length, b.value.length); }
  },

  buscar: function (v) { this.filtro = v; $('cliLista').innerHTML = this.filas(); },

  filas: function () {
    const q = this.filtro.trim().toLowerCase();
    const r = !q ? this.lista : this.lista.filter(c =>
      (c.name || '').toLowerCase().includes(q) ||
      (c.phone || '').toLowerCase().includes(q) ||
      (c.mascotas || '').toLowerCase().includes(q));
    if (!r.length) return '<div class="vacio"><div class="vt">Sin resultados</div><div class="vs">Nadie coincide con «' + esc(this.filtro) + '».</div></div>';
    return r.slice(0, 200).map(c => this.tarjeta(c)).join('');
  },

  tarjeta: function (c) {
    const tel = (c.phone || '').replace(/[^\d+]/g, '');
    const wa = tel.replace(/^\+?1?/, '');
    const nombre = esc(c.name || 'Sin nombre') + (c.mascotas ? ' · ' + esc(c.mascotas) : '');
    return '<div class="cli-card">' +
      '<div class="cli-info">' +
        '<div class="nom">' + nombre + '</div>' +
        '<div class="tel">' + (c.phone ? esc(c.phone) : 'Sin teléfono') + '</div>' +
      '</div>' +
      (c.phone ? '<div class="cli-acciones">' +
        '<a class="cli-icono llamar" href="tel:' + esc(tel) + '" aria-label="Llamar">' +
          '<svg viewBox="0 0 24 24" stroke="currentColor"><path d="M5 4h4l2 5-3 2a11 11 0 005 5l2-3 5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z"/></svg></a>' +
        '<a class="cli-icono wa" href="https://wa.me/1' + esc(wa) + '" target="_blank" rel="noopener" aria-label="WhatsApp">' +
          '<svg viewBox="0 0 24 24" stroke="currentColor"><path d="M12 3a9 9 0 00-8 13l-1 5 5-1a9 9 0 103.9-17z"/><path d="M8.5 9c0 4 3 6.5 6.5 6.5" stroke-width="1.6"/></svg></a>' +
      '</div>' : '') +
    '</div>';
  },
};

// ══════════════════════════════════════════════════════════════
// CUPOS DEL DÍA — cuántas mascotas más caben en grooming
// ══════════════════════════════════════════════════════════════
// Lo calcula el servidor con el mismo algoritmo que da las horas libres. Si el
// servidor aún no lo ofrece (404), el indicador simplemente no aparece.
const Cupos = {
  dias: {}, noDisponible: false, gen: 0,

  // Pide [desde, hasta] (≤ 31 días) y guarda cada día. Devuelve true si cargó.
  cargar: async function (desde, hasta) {
    if (this.noDisponible) return false;
    const g = this.gen;
    try {
      const r = await apiRaw('/api/availability/cupos?desde=' + desde + '&hasta=' + hasta);
      // 404: este servidor aún no lo ofrece; no se insiste en toda la sesión.
      if (r.code === 404) { this.noDisponible = true; return false; }
      if (r.code !== 200 || g !== this.gen) return false;   // error, o los datos ya caducaron
      (r.body.dias || []).forEach((d) => { this.dias[d.fecha] = d; });
      return true;
    } catch (e) { return false; }
  },
  // El mes que pinta el calendario (42 días, en dos tandas de ≤ 31).
  cargarMes: async function (anio, mes) {
    const r = rejillaMes(anio, mes);
    const ok = await this.cargar(r[0].ymd, r[29].ymd);
    if (ok) await this.cargar(r[30].ymd, r[41].ymd);
    return ok;
  },
  olvidar: function () { this.dias = {}; this.gen++; },

  // La tarjeta de la agenda. soloVer: sin abrir el detalle (dentro de otra hoja).
  tarjeta: function (y, soloVer) {
    const d = this.dias[y];
    if (!d) return '';
    if (d.estado === 'cerrado' || d.estado === 'bloqueado') {
      return '<div class="tarjeta cupo-tarjeta"><div class="cupo-num">—</div><div class="cupo-txt"><b>' +
        (d.estado === 'cerrado' ? 'Cerrado para grooming' : 'Día bloqueado') + '</b>' + this.extras(d) + '</div></div>';
    }
    if (d.estado === 'pasado') return '';
    if (d.estado === 'terminado') return '<div class="tarjeta cupo-tarjeta"><div class="cupo-num">—</div><div class="cupo-txt"><b>Hoy ya no se empieza grooming</b>' +
      '<span class="cupo-sub">Pasó la última hora de inicio' + this.extras(d, true) + '</span></div></div>';
    const nivel = d.quedan <= 0 ? 'lleno' : d.quedan <= 3 ? 'poco' : 'ok';
    return '<div class="tarjeta cupo-tarjeta"' + (soloVer ? '' : ' onclick="Cupos.detalle(\'' + y + '\')"') + '>' +
      '<div class="cupo-num ' + nivel + '">' + (d.quedan <= 0 ? '0' : '≈' + d.quedan) + '</div>' +
      '<div class="cupo-txt"><b>' + (d.quedan <= 0 ? 'Grooming lleno' : (d.quedan === 1 ? 'Queda 1 cupo' : 'Quedan ' + d.quedan + ' cupos')) + '</b>' +
        '<div class="cupo-barra"><span style="width:' + Math.max(0, Math.min(100, Number(d.ocupado) || 0)) + '%"></span></div>' +
        '<span class="cupo-sub">' + (Number(d.ocupado) || 0) + ' % ocupado' + this.extras(d, true) + '</span></div>' +
      (soloVer ? '' : '<span class="cupo-mas" aria-hidden="true">›</span>') + '</div>';
  },
  extras: function (d, enLinea) {
    const t = [];
    if (d.boarding) t.push(d.boarding + ' en boarding');
    if (d.daycare) t.push(d.daycare + ' en daycare');
    if (!t.length) return '';
    return enLinea ? ' · ' + t.join(' · ') : '<span class="cupo-sub">' + t.join(' · ') + '</span>';
  },

  // Detalle: cuántas caben si todas fueran de un mismo servicio.
  detalle: function (y) {
    const d = this.dias[y];
    if (!d) return;
    const fila = (l, v) => '<div class="det-fila"><span>' + esc(l) + '</span><b>' + esc(v) + '</b></div>';
    const ps = d.porServicio || {};
    const orden = ['Full grooming', 'NATS', 'Puppy groom', 'Bath & Tidy', 'Bath', 'Uñas'];
    Hoja.abrir('<h3>Cupos del día</h3><p><b>' + esc(diaBonito(y)) + '</b></p>' +
      '<p>Mascotas que aún caben en grooming, con las citas que ya hay. El número principal usa la duración media de vuestras citas (' + (Number(d.tipica) || 0) + ' min).</p>' +
      '<div class="det">' + fila('Ocupado ahora', (Number(d.ocupado) || 0) + ' %') + fila('Mascotas en grooming', String(d.enGrupo || 0)) + '</div>' +
      '<div class="gtitulo">Si todas fueran…</div><div class="det">' +
      orden.filter((s) => ps[s] !== undefined).map((s) => fila(s, ps[s] + (ps[s] === 1 ? ' mascota' : ' mascotas'))).join('') + '</div>' +
      ((d.boarding || d.daycare) ? '<div class="gtitulo">Sin tope (solo se cuentan)</div><div class="det">' +
        (d.boarding ? fila('En boarding esa noche', String(d.boarding)) : '') + (d.daycare ? fila('En daycare', String(d.daycare)) : '') + '</div>' : '') +
      '<div class="fila-botones"><button class="btn-linea btn-solido" onclick="Hoja.cerrar()">Entendido</button></div>');
  },
};

// ══════════════════════════════════════════════════════════════
// NUEVA CITA — paso a paso en la hoja inferior
// ══════════════════════════════════════════════════════════════
const NuevaCita = {
  e: null, clientes: [], filtro: '', huecos: null, huecosError: null, guardando: false, sinHueco: false,

  puede: function () { const r = (Auth.usuario && Auth.usuario.rol) || ''; return r === 'owner' || r === 'staff'; },
  esDueno: function () { return ((Auth.usuario && Auth.usuario.rol) || '') === 'owner'; },
  // ¿La hoja que se ve es la del asistente? (ni cerrada, ni otra encima, ni el calendario)
  visible: function () { const h = $('hoja'); return !!h && h.classList.contains('on') && h.dataset.dueno === 'nc' && !Calendario.op; },
  // Lo que llega tarde (fichas, horas, cupos) solo repinta si el asistente sigue a la vista.
  repintar: function () { if (this.e && this.visible()) this.pintar(); },

  abrir: async function () {
    if (!this.puede()) return;
    if (this.guardando) return toast('Guardando la cita anterior…');
    this.e = { paso: 1, cliente: null, clienteNuevo: null, fichas: null, mascotas: [], mismo: true, servicios: [], porMascota: {}, mascotaActiva: null,
      fecha: null, hora: null, hasta: null, horaEntrada: '', horaSalida: '', horaLibre: '', transporte: null, notas: '', forzar: false };
    this.salir = false; this.ultimoPaso = null;
    this.filtro = ''; this.huecos = null; this.huecosError = null; this.huecosClave = null; this.sinHueco = false;
    this.clientes = Clientes.cargado ? Clientes.lista : [];
    this.pintar();
    if (!Clientes.cargado) {
      try { this.clientes = await api('/api/clients'); Clientes.lista = this.clientes; Clientes.cargado = true; }
      catch (e) { this.clientes = []; }
      if (this.e && this.e.paso === 1) this.repintar();
    }
  },

  cerrar: function (seguro) {
    if (this.guardando) return toast('Guardando la cita…');
    if (!seguro && this.e && this.e.paso >= 3) { this.salir = true; this.pintar(); return; }
    this.e = null; this.salir = false; Hoja.cerrar();
  },
  seguir: function () { this.salir = false; this.pintar(); },

  // Marco común: progreso, título, contenido y botones.
  pintar: function () {
    const e = this.e; if (!e) return;
    const p = e.paso;
    const cuerpo = this.salir
      ? '<div class="nc-aviso"><b>¿Descartar esta cita?</b><span>Se pierde lo que has elegido.</span>' +
        '<div class="fila-botones"><button class="btn-linea" onclick="NuevaCita.seguir()">Seguir con la cita</button>' +
        '<button class="btn-linea nc-rojo" onclick="NuevaCita.cerrar(true)">Descartar</button></div></div>'
      : [null, this.paso1, this.paso2, this.paso3, this.paso4, this.paso5, this.paso6][p].call(this);
    const sigTexto = p === 6 ? (this.guardando ? 'Creando…' : 'Crear cita') : 'Siguiente';
    const mostrarSig = !(p === 1 && !e.clienteNuevo) && p !== 5 && !this.salir;
    Hoja.abrir(
      '<div class="nc-prog" aria-label="Paso ' + p + ' de 6">' + [1, 2, 3, 4, 5, 6].map((i) => '<span class="' + (i <= p ? 'on' : '') + '"></span>').join('') + '</div>' +
      '<div class="nc-cab"><span class="nc-paso">Paso ' + p + ' de 6</span><button class="nc-x" onclick="NuevaCita.cerrar()" aria-label="Cerrar">×</button></div>' +
      '<h3>' + esc(NC_PASOS[p - 1]) + '</h3>' +
      '<div class="nc-cuerpo">' + cuerpo + '</div>' +
      '<div class="nc-error" id="ncError"></div>' +
      (this.salir ? '' : '<div class="fila-botones nc-pie">' +
        (p > 1 ? '<button class="btn-linea" onclick="NuevaCita.atras()"' + (this.guardando ? ' disabled' : '') + '>Atrás</button>' : '<button class="btn-linea" onclick="NuevaCita.cerrar()">Cancelar</button>') +
        (mostrarSig ? '<button class="btn-linea btn-solido" id="ncSig" onclick="NuevaCita.siguiente()"' + (this.guardando ? ' disabled' : '') + '>' + sigTexto + '</button>' : '') +
      '</div>'));
    $('hoja').dataset.dueno = 'nc';
    // Paso nuevo: la vista vuelve arriba (dentro del mismo paso se queda donde está).
    if (this.ultimoPaso !== p) { $('hoja').scrollTop = 0; this.ultimoPaso = p; }
  },

  error: function (t) { const el = $('ncError'); if (el) el.textContent = t || ''; },

  siguiente: function () {
    const e = this.e; if (!e) return;
    // Una mascota nueva escrita pero sin pulsar "Añadir" se añade sola.
    if (e.paso === 2 && e.nuevaMascota && String(e.nuevaMascota.nombre || '').trim()) { this.anadirMascota(); if (e.nuevaMascota) return; }
    const falta = ncFalta(e, e.paso);
    if (falta) return this.error(falta);
    if (e.paso === 6) return this.crear();
    this.ir(e.paso + 1);
  },
  atras: function () { if (this.e && this.e.paso > 1 && !this.guardando) this.ir(this.e.paso - 1); },
  ir: function (p) {
    const e = this.e; e.paso = p; this.sinHueco = false; e.forzar = false;
    this.pintar();
    if (p === 2 && e.cliente && !e.fichas) this.cargarFichas();
    if (p === 4) { this.cargarCuposDe(e.fecha || hoyYmd()); if (e.fecha) this.cargarHuecos(); }
  },

  // ── Paso 1 · cliente ──
  paso1: function () {
    const e = this.e;
    if (e.clienteNuevo) {
      return '<label class="aj-lab" for="ncNom">Nombre del cliente</label>' +
        '<input class="aj-input" id="ncNom" autocomplete="off" value="' + esc(e.clienteNuevo.nombre) + '" oninput="NuevaCita.e.clienteNuevo.nombre=this.value">' +
        '<label class="aj-lab" for="ncTel">Teléfono</label>' +
        '<input class="aj-input" id="ncTel" type="tel" inputmode="tel" autocomplete="off" value="' + esc(e.clienteNuevo.tel) + '" oninput="NuevaCita.e.clienteNuevo.tel=this.value">' +
        '<p class="aj-hint">Se guarda solo en esta cita, sin ficha. Si quieres su ficha, créala luego en el CRM.</p>' +
        '<button class="btn-linea nc-ancho" onclick="NuevaCita.e.clienteNuevo=null;NuevaCita.pintar()">Buscar un cliente que ya existe</button>';
    }
    return '<input class="buscar" id="ncBuscar" placeholder="Nombre, teléfono o mascota" autocomplete="off" value="' + esc(this.filtro) + '" oninput="NuevaCita.buscar(this.value)">' +
      '<div id="ncClientes" class="nc-lista">' + this.filasClientes() + '</div>' +
      '<button class="btn-linea nc-ancho" onclick="NuevaCita.nuevoCliente()">+ Cliente nuevo</button>';
  },
  filasClientes: function () {
    const q = this.filtro.trim().toLowerCase();
    if (!this.clientes.length) return Clientes.cargado ? '<div class="vacio"><div class="vs">Aún no hay clientes.</div></div>' : skeletons(3);
    const r = (!q ? this.clientes : this.clientes.filter((c) => (c.name || '').toLowerCase().includes(q) ||
      (c.phone || '').toLowerCase().includes(q) || (c.mascotas || '').toLowerCase().includes(q))).slice(0, 40);
    if (!r.length) return '<div class="vacio"><div class="vs">Nadie coincide. Puedes crearlo como cliente nuevo.</div></div>';
    return r.map((c) => '<button class="nc-op nc-cli" onclick="NuevaCita.elegirCliente(\'' + idSeguro(c.id) + '\')">' +
      '<b>' + esc(c.name || 'Sin nombre') + '</b><span>' + esc([c.mascotas, c.phone].filter(Boolean).join(' · ') || 'Sin mascotas') + '</span></button>').join('');
  },
  buscar: function (v) { this.filtro = v; const l = $('ncClientes'); if (l) l.innerHTML = this.filasClientes(); },
  nuevoCliente: function () {
    const e = this.e; e.cliente = null; e.fichas = []; e.mascotas = []; e.hora = null; this.huecos = null;
    e.clienteNuevo = { nombre: /\d/.test(this.filtro) ? '' : this.filtro.trim(), tel: /\d/.test(this.filtro) ? this.filtro.trim() : '' };
    this.pintar();
  },
  elegirCliente: function (id) {
    const c = this.clientes.find((x) => x.id === id); if (!c) return;
    const e = this.e;
    if (!e.cliente || e.cliente.id !== c.id) { e.fichas = null; e.mascotas = []; e.porMascota = {}; e.hora = null; this.huecos = null; }
    e.cliente = c; e.clienteNuevo = null;
    this.ir(2);
  },

  // ── Paso 2 · mascotas ──
  cargarFichas: async function () {
    const e = this.e, id = e.cliente && e.cliente.id;
    try {
      const l = await api('/api/pets?clientId=' + encodeURIComponent(id));
      if (this.e !== e || !e.cliente || e.cliente.id !== id) return;
      e.fichas = l.map((p) => ({ key: p.id, petId: p.id, nombre: p.name, raza: p.breed || null, pequena: ncEsPequena(p.size), size: p.size }));
      if (e.fichas.length === 1 && !e.mascotas.length) e.mascotas = [e.fichas[0]];
    } catch (err) { e.fichas = []; }
    if (this.e === e && e.paso === 2) this.repintar();
  },
  paso2: function () {
    const e = this.e;
    if (e.cliente && !e.fichas) return skeletons(2);
    const marcada = (k) => e.mascotas.some((m) => m.key === k);
    let h = '<p class="nc-ayuda">' + (e.cliente ? esc(e.cliente.name || '') + ' · ' : '') + 'Toca una o varias (máx. ' + NC_MAX_MASCOTAS + ').</p>';
    const todas = (e.fichas || []).concat(e.mascotas.filter((m) => !m.petId));
    h += todas.map((m) => '<button class="nc-op' + (marcada(m.key) ? ' on' : '') + '" onclick="NuevaCita.alternarMascota(\'' + idSeguro(m.key) + '\')">' +
      '<b>' + esc(m.nombre) + '</b><span>' + esc([m.raza, m.pequena ? 'Pequeña' : (m.size || '')].filter(Boolean).join(' · ') || (m.petId ? 'En su ficha' : 'Nueva')) + '</span>' +
      '<i class="nc-check" aria-hidden="true"></i></button>').join('');
    if (e.nuevaMascota) {
      h += '<div class="nc-nueva"><label class="aj-lab" for="ncMasc">Nombre de la mascota</label>' +
        '<input class="aj-input" id="ncMasc" autocomplete="off" value="' + esc(e.nuevaMascota.nombre) + '" oninput="NuevaCita.e.nuevaMascota.nombre=this.value">' +
        '<div class="nc-dos"><button class="nc-op nc-mini' + (e.nuevaMascota.pequena ? ' on' : '') + '" onclick="NuevaCita.e.nuevaMascota.pequena=true;NuevaCita.pintar()">Pequeña</button>' +
        '<button class="nc-op nc-mini' + (!e.nuevaMascota.pequena ? ' on' : '') + '" onclick="NuevaCita.e.nuevaMascota.pequena=false;NuevaCita.pintar()">Mediana o grande</button></div>' +
        '<button class="btn-linea btn-solido nc-ancho" onclick="NuevaCita.anadirMascota()">Añadir</button></div>';
    } else if (e.mascotas.length < NC_MAX_MASCOTAS) {
      h += '<button class="btn-linea nc-ancho" onclick="NuevaCita.e.nuevaMascota={nombre:\'\',pequena:false};NuevaCita.pintar()">+ Otra mascota</button>';
    }
    return h;
  },
  alternarMascota: function (k) {
    const e = this.e;
    const i = e.mascotas.findIndex((m) => m.key === k);
    e.hora = null; this.huecos = null;
    if (i !== -1) e.mascotas.splice(i, 1);
    else {
      if (e.mascotas.length >= NC_MAX_MASCOTAS) return this.error('Como máximo ' + NC_MAX_MASCOTAS + ' mascotas');
      const m = (e.fichas || []).find((x) => x.key === k); if (m) e.mascotas.push(m);
    }
    this.pintar();
  },
  anadirMascota: function () {
    const e = this.e, n = e.nuevaMascota;
    if (!n || !String(n.nombre).trim()) return this.error('Escribe el nombre de la mascota');
    if (e.mascotas.length >= NC_MAX_MASCOTAS) return this.error('Como máximo ' + NC_MAX_MASCOTAS + ' mascotas');
    e.hora = null; this.huecos = null;
    e.mascotas.push({ key: 'n' + Date.now(), petId: null, nombre: String(n.nombre).trim(), raza: null, pequena: !!n.pequena });
    e.nuevaMascota = null;
    this.pintar();
  },

  // ── Paso 3 · servicios ──
  paso3: function () {
    const e = this.e;
    let h = '';
    if (e.mascotas.length > 1) {
      h += '<div class="seg nc-seg"><button class="' + (e.mismo ? 'on' : '') + '" onclick="NuevaCita.mismo(true)">Lo mismo para todas</button>' +
        '<button class="' + (!e.mismo ? 'on' : '') + '" onclick="NuevaCita.mismo(false)">Cada una lo suyo</button></div>';
      if (!e.mismo) {
        if (!e.mascotaActiva || !e.mascotas.some((m) => m.key === e.mascotaActiva)) e.mascotaActiva = e.mascotas[0].key;
        h += '<div class="seg nc-seg">' + e.mascotas.map((m) => '<button class="' + (m.key === e.mascotaActiva ? 'on' : '') + ((e.porMascota[m.key] || []).length ? ' hecho' : '') + '" onclick="NuevaCita.activa(\'' + idSeguro(m.key) + '\')"' + ((e.porMascota[m.key] || []).length ? ' aria-label="' + esc(m.nombre) + ', con servicios"' : '') + '>' +
          esc(m.nombre) + '</button>').join('') + '</div>';
      }
    }
    const elegidos = e.mismo ? e.servicios : (e.porMascota[e.mascotaActiva] || []);
    const hayApagados = NC_SERVICIOS.some((x) => elegidos.indexOf(x.s) === -1 && ncChoca(x.s, elegidos));
    h += '<div class="nc-grid">' + NC_SERVICIOS.map((x) => {
      const on = elegidos.indexOf(x.s) !== -1;
      const off = !on && ncChoca(x.s, elegidos);
      return '<button class="nc-op nc-serv' + (on ? ' on' : '') + '"' + (off ? ' disabled' : '') + ' onclick="NuevaCita.alternarServicio(' + NC_SERVICIOS.indexOf(x) + ')">' +
        '<b>' + esc(x.s) + '</b><span>' + esc(x.d) + '</span></button>';
    }).join('') + '</div>' +
      (hayApagados ? '<p class="aj-hint">Los apagados no se pueden juntar con ' + esc(elegidos.join(' + ')) + '. Quítalo para elegirlos.</p>' : '');
    return h;
  },
  mismo: function (v) { this.e.mismo = v; this.e.hora = null; this.huecos = null; this.pintar(); },
  activa: function (k) { this.e.mascotaActiva = k; this.pintar(); },
  alternarServicio: function (i) {
    const e = this.e, s = NC_SERVICIOS[i].s;
    if (e.mismo) e.servicios = ncAlternar(e.servicios, s);
    else e.porMascota[e.mascotaActiva] = ncAlternar(e.porMascota[e.mascotaActiva] || [], s);
    e.hora = null; this.huecos = null;
    this.pintar();
  },

  // ── Paso 4 · cuándo ──
  paso4: function () {
    const e = this.e, n = ncNecesita(ncTodos(e));
    let h = '<label class="aj-lab">' + (n.hasta ? 'Día que llega' : 'Día') + '</label>' +
      Calendario.boton(e.fecha, 'NuevaCita.elegirDia()', 'cal-ancho');
    if (e.fecha) h += Cupos.tarjeta(e.fecha, true);
    if (e.fecha && n.huecos) {
      h += '<label class="aj-lab">Hora</label>';
      if (this.huecosError) h += '<p class="nc-ayuda">' + esc(this.huecosError) + '</p>';
      else if (!this.huecos) h += '<div class="nc-horas">' + '<span class="sk nc-sk"></span>'.repeat(6) + '</div>';
      else if (!this.huecos.length) h += '<p class="nc-ayuda">No queda hora libre ese día. Prueba otro día' + (this.esDueno() ? ' o crea la cita por encima del cupo en el último paso.' : '.') + '</p>';
      else h += '<div class="nc-horas">' + this.huecos.map((x, i) => '<button class="nc-hora' + (x === e.hora ? ' on' : '') + '" onclick="NuevaCita.elegirHora(' + i + ')">' + esc(x) + '</button>').join('') + '</div>';
      if (this.huecos && !this.huecos.length && this.esDueno()) {
        h += '<label class="aj-lab" for="ncHoraF">Hora (por encima del cupo)</label><input class="aj-input" id="ncHoraF" type="time" value="' + esc(e.hora || '') + '" onchange="NuevaCita.e.hora=this.value||null">';
      }
    }
    if (e.fecha && n.hasta) h += '<label class="aj-lab">Día que se va</label>' + Calendario.boton(e.hasta, 'NuevaCita.elegirHasta()', 'cal-ancho');
    if (e.fecha && n.entradaSalida) {
      h += '<div class="nc-dos"><div><label class="aj-lab" for="ncEnt">Llega a las</label><input class="aj-input" id="ncEnt" type="time" value="' + esc(e.horaEntrada) + '" onchange="NuevaCita.e.horaEntrada=this.value"></div>' +
        '<div><label class="aj-lab" for="ncSal">Se va a las</label><input class="aj-input" id="ncSal" type="time" value="' + esc(e.horaSalida) + '" onchange="NuevaCita.e.horaSalida=this.value"></div></div>' +
        '<p class="aj-hint">Opcional.</p>';
    }
    if (e.fecha && n.horaLibre) {
      h += '<label class="aj-lab" for="ncHoraL">Hora</label><input class="aj-input" id="ncHoraL" type="time" value="' + esc(e.horaLibre) + '" onchange="NuevaCita.e.horaLibre=this.value"><p class="aj-hint">Opcional: no ocupa cupo de grooming.</p>';
    }
    return h;
  },
  // Calendario con los cupos de cada día debajo del número.
  elegirDia: function () {
    const e = this.e, n = ncNecesita(ncTodos(e)), yo = this;
    Calendario.abrir({
      valor: e.fecha, min: hoyYmd(), titulo: 'Elige el día',
      leyenda: Cupos.noDisponible ? '' : 'El número bajo cada día son los cupos que quedan.',
      marca: (y) => ncNivelCupo(Cupos.dias[y]),
      // Día cerrado: solo boarding (regla del servidor).
      desactivar: (y) => { const d = Cupos.dias[y]; return !!d && d.estado === 'cerrado' && !n.soloBoarding; },
      alMover: (anio, mes) => Cupos.cargarMes(anio, mes).then(() => { if (Calendario.op) Calendario.pintar(); }),
      elegir: (y) => { e.fecha = y; e.hora = null; if (e.hasta && e.hasta <= y) e.hasta = null; yo.huecos = null; yo.pintar(); yo.cargarCuposDe(y); yo.cargarHuecos(); },
      volver: () => yo.pintar(),
    });
    const base = e.fecha || hoyYmd();
    Cupos.cargarMes(Number(base.slice(0, 4)), Number(base.slice(5, 7)) - 1).then(() => { if (Calendario.op) Calendario.pintar(); });
  },
  elegirHasta: function () {
    const e = this.e, yo = this;
    Calendario.abrir({ valor: e.hasta || sumarDias(e.fecha, 1), min: sumarDias(e.fecha, 1), titulo: 'Día que se va',
      elegir: (y) => { e.hasta = y; yo.pintar(); }, volver: () => yo.pintar() });
  },
  elegirHora: function (i) { const h = this.huecos && this.huecos[i]; if (!h) return; this.e.hora = h; this.pintar(); },
  cargarCuposDe: async function (y) {
    if (Cupos.dias[y]) return;
    const ok = await Cupos.cargar(y, sumarDias(y, 6));
    if (ok && this.e && this.e.paso === 4) this.repintar();
  },
  cargarHuecos: async function () {
    const e = this.e;
    if (!e || !e.fecha || !ncNecesita(ncTodos(e)).huecos) return;
    const clave = e.fecha + '|' + JSON.stringify(ncConsultasHuecos(e));
    this.huecosClave = clave; this.huecos = null; this.huecosError = null;
    try {
      const rs = await Promise.all(ncConsultasHuecos(e).map((q) => api(q)));
      if (this.huecosClave !== clave) return;
      this.huecos = ncIntersectar(rs.map((r) => ((r.dias && r.dias[0] && r.dias[0].huecos) || [])));
      // Una hora elegida antes que ya no está libre se suelta (con horas libres que elegir).
      if (e.hora && this.huecos.length && this.huecos.indexOf(e.hora) === -1) e.hora = null;
    } catch (err) { if (this.huecosClave === clave) this.huecosError = 'No se pudieron cargar las horas: ' + err.message; }
    if (this.e === e && e.paso === 4) this.repintar();
  },

  // ── Paso 5 · transporte ──
  paso5: function () {
    const t = this.e.transporte;
    return '<div class="nc-dos nc-grande">' +
      '<button class="nc-op' + (t === true ? ' on' : '') + '" onclick="NuevaCita.transporte(true)"><b>Sí, con transporte</b><span>Se crean la ida y la vuelta para el conductor</span></button>' +
      '<button class="nc-op' + (t === false ? ' on' : '') + '" onclick="NuevaCita.transporte(false)"><b>No, lo traen</b><span>El cliente lo trae y lo recoge</span></button></div>';
  },
  transporte: function (v) { this.e.transporte = v; this.ir(6); },

  // ── Paso 6 · resumen ──
  paso6: function () {
    const e = this.e, n = ncNecesita(ncTodos(e));
    const fila = (l, v) => v ? '<div class="det-fila"><span>' + esc(l) + '</span><b>' + esc(v).replace(/\n/g, '<br>') + '</b></div>' : '';
    const cli = e.cliente ? (e.cliente.name || 'Sin nombre') : String(e.clienteNuevo.nombre).trim() + ' (nuevo)';
    const masc = e.mascotas.map((m) => m.nombre + (e.mismo ? '' : ': ' + ncServiciosDe(e, m).join(' + '))).join(e.mismo ? ', ' : '\n');
    let cuando = diaBonito(e.fecha);
    if (n.huecos && e.hora) cuando += ' · ' + e.hora;
    else if (n.horaLibre && e.horaLibre) cuando += ' · ' + e.horaLibre;
    let h = '<div class="det">' + fila('Cliente', cli) + fila(e.mascotas.length > 1 ? 'Mascotas' : 'Mascota', masc) +
      (e.mismo ? fila('Servicio', e.servicios.join(' + ')) : '') +
      fila(n.hasta ? 'Llega' : 'Día', cuando) + (n.hasta ? fila('Se va', diaBonito(e.hasta)) : '') +
      (n.entradaSalida && (e.horaEntrada || e.horaSalida) ? fila('Horario', (e.horaEntrada || '—') + ' a ' + (e.horaSalida || '—')) : '') +
      fila('Transporte', e.transporte ? 'Sí, ida y vuelta' : 'No') + '</div>' +
      '<label class="aj-lab" for="ncNotas">Nota (opcional)</label>' +
      '<textarea id="ncNotas" rows="2" oninput="NuevaCita.e.notas=this.value">' + esc(e.notas) + '</textarea>';
    if (this.sinHueco) {
      h += '<div class="nc-aviso"><b>' + esc(this.sinHueco) + '</b>' +
        (this.esDueno() ? '<button class="btn-linea nc-ancho nc-rojo" onclick="NuevaCita.crear(true)">Crearla igual</button>' : '<span>Vuelve atrás y elige otra hora.</span>') + '</div>';
    }
    return h;
  },
  crear: async function (forzar) {
    const e = this.e; if (!e || this.guardando) return;
    e.forzar = forzar === true && this.esDueno();
    const p = ncCuerpo(e);
    this.guardando = true; this.sinHueco = false; this.pintar();
    let r;
    try { r = await apiRaw(p.ruta, { method: 'POST', body: p.body }); }
    catch (err) { r = { code: 0, body: { error: 'No se pudo confirmar si la cita se creó. Mira la agenda antes de repetirla.' } }; }
    this.guardando = false;
    const sigue = this.e === e && this.visible();
    if (r.code !== 200) {
      if (r.code === 401) return;                 // la sesión terminó: ya se muestra el login
      if (r.code === 0) { Cupos.olvidar(); }   // pudo llegar: los cupos se vuelven a pedir
      const msg = (r.body && r.body.error) || 'No se pudo crear la cita';
      if (!sigue) return toast(msg);
      // Solo "no hay sitio" se puede pasar por encima (lo decide el servidor con su código).
      this.sinHueco = r.body && r.body.code === 'sin_hueco' ? msg : false;
      this.pintar();
      if (!this.sinHueco) this.error(msg);
      return;
    }
    const n = e.mascotas.length, fecha = e.fecha;
    if (this.e === e) { this.e = null; if (sigue) Hoja.cerrar(); }
    toast(n > 1 ? n + ' citas creadas' : 'Cita creada');
    Cupos.olvidar();
    Citas.trasCrear(fecha);
  },
};

// ══════════════════════════════════════════════════════════════
// 3 · TRANSPORTE — vista del dueño/despachador (rutas del día)
// ══════════════════════════════════════════════════════════════
// La etiqueta y el color del tipo de traslado. "casa" = domicilio del cliente.
function tipoTraslado(t) {
  const N = { local: 'Local', boarding: 'Hospedaje', vet: 'Vet', casa: 'Casa' };
  const p = String(t || 'casa_local').split('_');
  const clase = p[0] === 'casa' ? 'recogida' : (p[1] === 'casa' ? 'entrega' : 'suave');
  return { label: (N[p[0]] || p[0]) + ' → ' + (N[p[1]] || p[1]), clase: clase };
}

// Un traslado es interno si ninguno de sus dos extremos es la casa del
// cliente (mismo criterio que el backend: server.js, función tipoInterno()).
function esInterno(t) {
  return String(t || 'casa_local').indexOf('casa') === -1;
}

// La consigna de 4 etapas del backend (server.js, ESTADOS_TRASLADO).
// <aviso-sms>
// Lo que el servidor cuenta del SMS al cliente tras pulsar «Ir». Es solo informativo: el traslado
// ya cambió de estado y el conductor no tiene que hacer nada. Lo que no le aporta nada (internos,
// otro toque, problemas de configuración o de Twilio) no se le muestra.
const AVISO_SMS_SIN_TEXTO = ['sin_consentimiento', 'sin_telefono', 'baja', 'tope_mensual'];
function textoAvisoSms(sms) {
  if (!sms) return null;
  if (sms.enviado) return 'Aviso enviado';
  return AVISO_SMS_SIN_TEXTO.indexOf(sms.motivo) !== -1 ? 'El cliente no recibe avisos por texto' : null;
}
// </aviso-sms>

const ESTADOS_TRASLADO_TXT = { pendiente: 'Pendiente', en_camino: 'En camino', recogida: 'Recogida', entregado: 'Entregado' };

// <cadena-traslados>
// Los traslados de una misma mascota forman una CADENA (contrato en
// pruebas/CONTRATO-cadenas.md). El servidor manda en cada parada `bloqueo` (el
// traslado anterior de su cadena que sigue abierto) y `resolucion` (cómo se
// cerró uno que se quedó sin terminar), y aparte `sinCerrar` (abiertos de días
// anteriores). Aquí solo hay reglas puras: qué falta, qué se puede elegir y
// qué se manda. La autoridad es el servidor; esto solo guía al conductor.
const PASOS_TRASLADO = ['pendiente', 'en_camino', 'recogida', 'entregado'];

// Lo que se le pide confirmar a quien cierra un traslado que se quedó a medias,
// en orden y sin saltos: los pasos que faltan desde el estado actual.
function pasosQueFaltan(estado) {
  const i = PASOS_TRASLADO.indexOf(estado);
  return PASOS_TRASLADO.slice((i === -1 ? 0 : i) + 1);
}

// Abierto: ni entregado, ni cerrado con una resolución.
function trasladoAbierto(p) {
  return !!p && p.estado !== 'entregado' && !p.resolucion;
}

// Los motivos de "No se pudo hacer". `soloVuelta`: solo tienen sentido si el
// traslado devuelve la mascota a casa. `pideFecha` / `pideNota`: datos obligatorios.
const MOTIVOS_NO_HECHO = [
  { clave: 'cliente_ausente',   txt: 'El cliente no estaba',          efecto: 'Se cancela este traslado y los siguientes de esta mascota.' },
  { clave: 'cliente_cancelo',   txt: 'El cliente canceló',            efecto: 'Se cancela este traslado y los siguientes de esta mascota.' },
  { clave: 'recogido_en_local', txt: 'El cliente la recogió en el local', efecto: 'Queda como entregado por el cliente.', soloVuelta: true },
  { clave: 'se_queda',          txt: 'La mascota se queda más días',  efecto: 'El traslado pasa al día que elijas.', soloVuelta: true, pideFecha: true },
  { clave: 'otro',              txt: 'Otro motivo',                   efecto: 'Se cancela solo este traslado.', pideNota: true },
];
function motivosPara(tipo) {
  const vuelta = /_casa$/.test(String(tipo || ''));
  return MOTIVOS_NO_HECHO.filter((m) => vuelta || !m.soloVuelta);
}

// El cuerpo de POST /api/transport/:id/resolver, o un error para mostrar.
// `hoy` = AAAA-MM-DD del negocio (la fecha nueva de "se queda" debe ser posterior).
function cuerpoResolucion(sel, hoy) {
  if (!sel || !sel.resultado) return { error: 'Elige qué pasó' };
  if (sel.resultado === 'hecho') {
    if (!sel.pasosOk) return { error: 'Confirma cada paso' };
    return { cuerpo: { resultado: 'hecho' } };
  }
  const m = MOTIVOS_NO_HECHO.find((x) => x.clave === sel.motivo);
  if (!m) return { error: 'Elige un motivo' };
  const c = { resultado: 'no_hecho', motivo: m.clave };
  if (m.pideFecha) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(sel.fecha || '') || !(sel.fecha > hoy)) return { error: 'Elige una fecha a partir de mañana' };
    c.fecha = sel.fecha;
  }
  const nota = String(sel.nota || '').trim();
  if (m.pideNota && !nota) return { error: 'Escribe qué pasó' };
  if (nota) c.nota = nota;
  return { cuerpo: c };
}

// El texto corto de una resolución, para la tarjeta y el historial.
function textoResolucion(r) {
  if (!r) return '';
  if (r.resultado === 'hecho') return r.tarde ? 'Cerrado tarde' : 'Hecho';
  if (r.resultado === 'cancelado_por_cadena') return 'Cancelado';
  const m = MOTIVOS_NO_HECHO.find((x) => x.clave === r.motivo);
  return m ? m.txt : 'No se hizo';
}

// Los abiertos de una ruta (para no dejar cerrar el día con traslados a medias).
function trasladosAbiertos(datos) {
  return ((datos && datos.paradas) || []).filter(trasladoAbierto);
}

// ¿El servidor ya aplica las cadenas? Solo el backend nuevo manda `sinCerrar`
// (aunque sea vacío). Con el backend anterior nada de esto se activa: sin
// /resolver, bloquear la revisión dejaría al conductor sin salida.
let cadenasActivas = false;
function hablaCadenas(datos) {
  if (datos && Array.isArray(datos.sinCerrar)) cadenasActivas = true;
  return !!datos && Array.isArray(datos.sinCerrar);
}

// Id apto para ir dentro de un onclick="…('id')": esc() no basta ahí, porque
// el navegador decodifica &#39; antes de ejecutar el JS del atributo.
function idSeguro(id) {
  const t = String(id == null ? '' : id);
  return /^[\w-]+$/.test(t) ? t : '';
}
// </cadena-traslados>

// ── Badge de Transporte (FASE 3) ──────────────────────────────
// Punto rojo en el icono de Transporte de la nav inferior. Es un ESTADO, NO un
// evento: refleja si en el día que mira Transporte quedan trayectos sin culminar.
// Por eso NO usa Avis, NO toca el seen-set, NO emite `kp:aviso` y NO desaparece
// por abrir la pantalla: solo se apaga cuando el estado real ya no lo requiere.
// Terminales: `entregado` y `cancelled` (el backend ya excluye los cancelados de
// /api/transport, así que ni llegan). Se usa el `resumen` del backend si viene;
// si no, se cuentan las paradas.
// <badge-transporte>
let badgeTransportePrevio = false;   // último estado conocido (no apagar por un fallo de red)

function hayTransportePendiente(datos) {
  if (!datos) return false;
  const r = datos.resumen;
  if (r && typeof r.total === 'number') return (r.total - (r.entregado || 0)) > 0;
  return (datos.paradas || []).some(p => p.estado !== 'entregado' && p.estado !== 'cancelled' && !p.resolucion);
}

function pintarBadgeTransporte(hay) {
  badgeTransportePrevio = hay;
  const b = $('badgeTransporte');
  if (b) b.classList.toggle('on', hay);
}

// Reconsulta el estado y actualiza el badge. Ante fallo de red CONSERVA el último
// estado conocido (no apaga un ON real); registra el error y no rompe nada.
async function actualizarBadgeTransporte(fecha) {
  try {
    const d = await api('/api/transport?date=' + (fecha || hoyYmd()));
    pintarBadgeTransporte(hayTransportePendiente(d));
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('[Transporte] no se pudo actualizar el badge', e);
  }
}
// </badge-transporte>

const Transporte = {
  datos: null, fecha: null, mapa: null, marcadores: [], scriptPuesto: false,

  abrir: function () { if (!this.fecha) this.fecha = hoyYmd(); this.cargar(); },

  dia:     function (delta) { this.fecha = sumarDias(this.fecha, delta); this.cargar(); },
  irFecha: function (v) { if (v) { this.fecha = v; this.cargar(); } },
  hoy:     function () { this.fecha = hoyYmd(); this.cargar(); },

  cargar: async function () {
    $('p-transporte').innerHTML = skeletons(4);
    try { this.datos = await api('/api/transport?date=' + this.fecha); hablaCadenas(this.datos); }
    catch (e) { $('p-transporte').innerHTML = '<div class="vacio"><div class="vt">No se pudo cargar</div><div class="vs">' + esc(e.message) + '</div></div>'; return; }
    this.pintar();
    // El estado del badge sale del dato que ya trajimos (no se vuelve a pedir).
    // Abrir la pantalla NO cambia el estado: si sigue habiendo pendientes, sigue ON.
    pintarBadgeTransporte(hayTransportePendiente(this.datos));
    this.actualizarMapa();
  },

  pintar: function () {
    const d = this.datos, paradas = d.paradas || [];
    const esHoy = this.fecha === hoyYmd();
    let h = '';

    // Selector de día: la ruta no es solo la de hoy.
    h += '<div class="tr-fecha">' +
      '<button class="tr-nav" onclick="Transporte.dia(-1)" aria-label="Día anterior">‹</button>' +
      Calendario.boton(this.fecha, 'Transporte.abrirCalendario()') +
      '<button class="tr-nav" onclick="Transporte.dia(1)" aria-label="Día siguiente">›</button>' +
      (esHoy ? '' : '<button class="tr-hoy" onclick="Transporte.hoy()">Hoy</button>') +
      '</div>';

    // Traslados de días anteriores que se quedaron abiertos: hasta cerrarlos no
    // se puede empezar ninguno nuevo (lo aplica el servidor; aquí se explica).
    h += this.htmlSinCerrar();

    // Revisión diaria del vehículo (todos los roles; el contenido depende del rol)
    h += Revision.tarjetaHtml(this.fecha);

    // Mapa
    h += '<div class="mapa-caja"><div class="mapa-barra">' +
      '<span class="info" id="trInfo">' + (paradas.length ? paradas.length + (paradas.length === 1 ? ' parada' : ' paradas') : 'Sin paradas') + '</span>' +
      '<button class="btn-linea" style="flex:0 0 auto;padding:8px 12px" onclick="Transporte.abrirEnMaps()">Ver en Maps</button>' +
      '</div><div class="mapa-zona"><div class="mapa-real" id="trMapa" style="display:none"></div>' +
      '<div class="mapa-vacio" id="trMapaVacio"><div class="t">Mapa no conectado</div><div class="s">Se activa con la clave de Google Maps del negocio.</div></div>' +
      '</div></div>';

    // Atajos a puntos fijos del negocio: cada botón solo si está configurado.
    const atajos = [['local', 'Local'], ['boarding', 'Hospedaje'], ['vet', 'Veterinario']].filter(a => d[a[0]]);
    if (atajos.length) {
      h += '<div class="tr-atajos">' + atajos.map(a =>
        '<button class="btn-linea" onclick="Transporte.irAtajo(\'' + a[0] + '\')">' +
        '<svg viewBox="0 0 24 24"><path d="M12 21s7-6 7-11a7 7 0 10-14 0c0 5 7 11 7 11z"/><circle cx="12" cy="10" r="2.4"/></svg>' +
        esc(a[1]) + '</button>').join('') + '</div>';
    }

    // Ruta del día
    h += '<div class="gtitulo">' + (esHoy ? 'Ruta de hoy' : 'Ruta · ' + esc(diaBonito(this.fecha))) + '</div>';
    if (!paradas.length) {
      h += '<div class="vacio"><div class="vt">Sin traslados este día</div><div class="vs">Usa las flechas para ver otros días. Cuando una cita pida transporte, aparece aquí.</div></div>';
    } else {
      h += paradas.map((p, i) => this.tarjetaParada(p, i)).join('');
    }
    // Historial de incidencias: solo para quien supervisa (no hace falta actuar).
    if (Revision.puedeLeer() && hablaCadenas(this.datos)) h += '<button class="btn-linea tr-incid" onclick="Incidencias.abrir()">Incidencias de transporte</button>';
    $('p-transporte').innerHTML = h;
    Revision.refrescarIndicador();   // repinta la tarjeta con el estado real del día
  },

  htmlSinCerrar: function () {
    const l = (this.datos && this.datos.sinCerrar) || [];
    if (!l.length) return '';
    return '<div class="tarjeta tr-sincerrar" id="trSinCerrar">' +
      '<div class="rt-t">' + (l.length === 1 ? '1 traslado sin cerrar' : l.length + ' traslados sin cerrar') + '</div>' +
      '<div class="rt-s">Son de días anteriores. Ciérralos para poder empezar la ruta.</div>' +
      l.map((x) => '<button class="tr-sc-fila" onclick="CierreTraslado.abrir(\'' + idSeguro(x.id) + '\')">' +
        '<span><b>' + esc(x.mascota || x.cliente || 'Sin nombre') + '</b> · ' + esc(tipoTraslado(x.tipo).label) +
        '<small>' + esc(diaBonito(x.fecha)) + ' · ' + esc(ESTADOS_TRASLADO_TXT[x.estado] || x.estado) + '</small></span><i>›</i></button>').join('') +
      '</div>';
  },
  irASinCerrar: function () {
    const el = $('trSinCerrar');
    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.classList.remove('atencion'); void el.offsetWidth; el.classList.add('atencion'); }
    toast('Primero cierra los traslados de días anteriores');
  },

  abrirCalendario: function () { Calendario.abrir({ valor: this.fecha, elegir: (v) => this.irFecha(v) }); },

  // Si el servidor rechaza un cambio (paso saltado, cadena o días sin cerrar),
  // se explica y se recarga: la tarjeta pasa a mostrar el candado real.
  errorDeCambio: async function (e) { toast(e.message); await this.cargar(); },

  // La única acción contextual que corresponde al estado actual de la parada
  // (misma consigna que el backend: pendiente→Ir, en_camino→Recogida,
  // recogida→Entregado, entregado→ninguna).
  accionDe: function (p) {
    return p.estado === 'pendiente'  ? { txt: 'Ir',        fn: "Transporte.ir('" + p.id + "')" }
      : p.estado === 'en_camino' ? { txt: 'Recogida',  fn: "Transporte.marcarRecogida('" + p.id + "')" }
      : p.estado === 'recogida'  ? { txt: 'Entregado', fn: "Transporte.marcarEntregado('" + p.id + "')" }
      : null;   // entregado: sin acción
  },

  // Toda la tarjeta abre el detalle en la Hoja al tocarla (mismo patrón que
  // Citas.tarjetaAgenda → Citas.ver); solo la acción corta la propagación
  // para no disparar ese detalle al usarla. El teléfono aquí es solo
  // informativo — no llama; para llamar está el botón dentro de la Hoja.
  tarjetaParada: function (p, i) {
    const t = tipoTraslado(p.tipo || p.dir);
    const estadoKey = ESTADOS_TRASLADO_TXT[p.estado] ? p.estado : 'pendiente';
    const estadoTxt = ESTADOS_TRASLADO_TXT[estadoKey];
    const accion = p.resolucion ? null : this.accionDe(p);
    // Bloqueos (los decide el servidor; aquí solo se explican): el traslado
    // anterior de la misma mascota sigue abierto, o quedan abiertos de días anteriores.
    const bloq = p.bloqueo || null;
    const porViejos = !bloq && p.estado === 'pendiente' && ((this.datos && this.datos.sinCerrar) || []).length > 0;
    const candado = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/></svg>';
    let boton = '';
    if (accion && bloq) boton = '<button class="btn-linea tr-accion tr-bloq" onclick="event.stopPropagation();CierreTraslado.abrirBloqueo(\'' + idSeguro(p.id) + '\')">' + candado + 'Bloqueado</button>';
    else if (accion && porViejos) boton = '<button class="btn-linea tr-accion tr-bloq" onclick="event.stopPropagation();Transporte.irASinCerrar()">' + candado + 'Bloqueado</button>';
    else if (accion) boton = '<button class="btn-linea btn-solido tr-accion" onclick="event.stopPropagation();' + accion.fn + '">' + accion.txt + '</button>';
    const estadoChip = p.resolucion
      ? '<span class="chip ' + (p.resolucion.resultado === 'hecho' ? 'est-entregado' : 'est-alerta') + '">' + esc(textoResolucion(p.resolucion)) + '</span>'
      : '<span class="chip est-' + estadoKey + '">' + estadoTxt + '</span>';
    const lineaBloqueo = bloq
      ? '<div class="tr-bloqueo">' + candado + '<span>Primero: ' + esc(tipoTraslado(bloq.tipo).label) + ' · ' + esc(ESTADOS_TRASLADO_TXT[bloq.estado] || bloq.estado) + (bloq.fecha && bloq.fecha !== this.fecha ? ' · ' + esc(diaBonito(bloq.fecha)) : '') + '</span></div>'
      : '';
    // Compacta, estilo lista de viajes: quién, cuándo y dónde en dos líneas,
    // tipo y estado en chips, y la acción a la derecha. Teléfono y raza, en el detalle.
    const hora = p.hora ? p.hora + (p.ventana ? ' (' + p.ventana + ')' : '') : (p.ventana || '');
    const meta = (hora ? '<b>' + esc(hora) + '</b>' : '') + (hora && p.direccion ? ' · ' : '') + esc(p.direccion || '');
    return '<div class="tarjeta tr-card" id="tr-' + esc(p.id) + '" onclick="Transporte.ver(\'' + idSeguro(p.id) + '\')">' +
      '<div class="tr-fila"><span class="tr-num">' + (i + 1) + '</span><div class="tr-cuerpo">' +
        '<div class="tr-nom">' + esc(p.mascota || p.cliente || 'Sin nombre') + (p.mascota && p.cliente ? '<small> · ' + esc(p.cliente) + '</small>' : '') + '</div>' +
        (meta ? '<div class="tr-meta">' + meta + '</div>' : '') +
        '<div class="tr-chips"><span class="chip ' + t.clase + '">' + esc(t.label) + '</span>' + estadoChip + '</div>' +
      '</div>' + boton + '</div>' +
      lineaBloqueo + '</div>';
  },

  // Detalle completo de una parada en la Hoja. La acción contextual ya está
  // en la tarjeta, así que aquí no se repite el mismo botón — pero el
  // teléfono, aquí sí, es un botón real para llamar.
  ver: function (id) {
    const p = (this.datos && this.datos.paradas || []).find(x => x.id === id);
    if (!p) return;
    const t = tipoTraslado(p.tipo || p.dir);
    const estadoKey = ESTADOS_TRASLADO_TXT[p.estado] ? p.estado : 'pendiente';
    const horaTxt = p.hora ? (p.hora + (p.ventana ? ' · ' + p.ventana : '')) : (p.ventana || '');
    const tel = (p.telefono || '').replace(/[^\d+]/g, '');
    const fila = (l, v) => v ? '<div class="det-fila"><span>' + esc(l) + '</span><b>' + esc(v) + '</b></div>' : '';
    let h = '<h3>' + esc(p.cliente || 'Sin nombre') + '</h3>' +
      '<div class="det">' +
        fila('Mascota', p.mascota) +
        fila('Raza', p.raza) +
        fila('Teléfono', p.telefono) +
        fila('Tipo de traslado', t.label) +
        fila('Servicio', p.servicio) +
        fila('Hora', horaTxt) +
        fila('Dirección', p.direccion) +
        fila('Estado', ESTADOS_TRASLADO_TXT[estadoKey]) +
      '</div>';
    if (p.telefono) h += '<div class="fila-botones">' +
      '<a class="btn-linea btn-tinta" href="tel:' + esc(tel) + '"><svg viewBox="0 0 24 24" stroke="currentColor" fill="none"><path d="M5 4h4l2 5-3 2a11 11 0 005 5l2-3 5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z"/></svg>Llamar</a>' +
      '</div>';
    h += '<button class="btn-linea" style="width:100%;margin-top:9px" onclick="Hoja.cerrar()">Cerrar</button>';
    Hoja.abrir(h);
  },

  // pendiente → en_camino: cambia el estado y abre Maps hacia el domicilio
  // del cliente de esta parada (nunca hacia Local/Boarding/Veterinario).
  ir: async function (id) {
    const p = (this.datos && this.datos.paradas || []).find(x => x.id === id);
    let respuesta = null;
    try { respuesta = await api('/api/transport/' + id, { method: 'PATCH', body: { estado: 'en_camino' } }); }
    catch (e) { await this.errorDeCambio(e); return; }
    const avisoSms = textoAvisoSms(respuesta && respuesta.sms);
    if (avisoSms) toast(avisoSms);
    if (p && p.direccion) {
      const params = new URLSearchParams({ api: '1', destination: p.direccion, travelmode: 'driving' });
      window.open('https://www.google.com/maps/dir/?' + params.toString(), '_blank', 'noopener');
    }
    Hoja.cerrar();
    await this.cargar();
  },

  // en_camino → recogida: el conductor ya tiene a la mascota. No abre Maps.
  marcarRecogida: async function (id) {
    try { await api('/api/transport/' + id, { method: 'PATCH', body: { estado: 'recogida' } }); }
    catch (e) { await this.errorDeCambio(e); return; }
    Hoja.cerrar();
    await this.cargar();
  },

  // recogida → entregado: estado final. No abre Maps.
  marcarEntregado: async function (id) {
    try { await api('/api/transport/' + id, { method: 'PATCH', body: { estado: 'entregado' } }); }
    catch (e) { await this.errorDeCambio(e); return; }
    Hoja.cerrar();
    await this.cargar();
  },

  abrirEnMaps: function () {
    const d = this.datos, puntos = (d.paradas || []).map(p => p.direccion).filter(Boolean);
    if (!puntos.length) { toast('No hay direcciones para el mapa'); return; }
    const local = d.local;
    const origin = local || puntos[0];
    const destination = local || puntos[puntos.length - 1];
    const wp = local ? puntos : puntos.slice(1);
    const params = new URLSearchParams({ api: '1', origin, destination, travelmode: 'driving' });
    if (wp.length) params.set('waypoints', wp.join('|'));
    window.open('https://www.google.com/maps/dir/?' + params.toString(), '_blank', 'noopener');
  },

  // Atajo "llévame ahí": navegación directa de Google Maps a un punto fijo del
  // negocio (local, boarding o veterinario), sin escribir la dirección. Igual que la web.
  irAtajo: function (cual) {
    const destino = this.datos && this.datos[cual];
    if (!destino) { toast('Ese punto no está configurado'); return; }
    const params = new URLSearchParams({ api: '1', destination: destino, travelmode: 'driving' });
    window.open('https://www.google.com/maps/dir/?' + params.toString(), '_blank', 'noopener');
  },

  actualizarMapa: function () {
    const key = this.datos && this.datos.mapsKey;
    if (!key) return;
    if (window.google && window.google.maps) { this.pintarMapa(); return; }
    if (this.scriptPuesto) return;
    this.scriptPuesto = true;
    window.kpMapaInit = () => Transporte.pintarMapa();
    const s = document.createElement('script');
    s.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(key) + '&loading=async&callback=kpMapaInit';
    s.async = true;
    s.onerror = () => { this.scriptPuesto = false; };
    document.head.appendChild(s);
  },

  pintarMapa: function () {
    if (!(window.google && window.google.maps)) return;
    const zona = $('trMapa'), vacio = $('trMapaVacio');
    if (!zona) return;
    vacio.style.display = 'none'; zona.style.display = 'block';
    // pintar() reconstruye #p-transporte (y con él, #trMapa) en cada cargar().
    // Si this.mapa sigue enganchado al contenedor viejo (ya fuera del DOM),
    // hay que crear uno nuevo sobre el contenedor actual.
    if (!this.mapa || this.mapa.getDiv() !== zona) this.mapa = new google.maps.Map(zona, { center: { lat: 25.782, lng: -80.193 }, zoom: 11, mapTypeControl: false, streetViewControl: false, fullscreenControl: false });
    this.marcadores.forEach(m => m.setMap(null)); this.marcadores = [];
    const geo = new google.maps.Geocoder(), lim = new google.maps.LatLngBounds();
    (this.datos.paradas || []).forEach((p, i) => {
      // Solo domicilios de clientes activos: fuera las internas (entre Local/
      // Boarding/Veterinario, sin casa) y las ya entregadas.
      if (esInterno(p.tipo) || p.estado === 'entregado') return;
      if (!p.direccion) return;
      geo.geocode({ address: p.direccion }, (r, st) => {
        if (st !== 'OK' || !r[0]) return;
        this.marcadores.push(new google.maps.Marker({ position: r[0].geometry.location, map: this.mapa }));
        lim.extend(r[0].geometry.location); this.mapa.fitBounds(lim);
      });
    });
  },
};

// ══════════════════════════════════════════════════════════════
// Cerrar un traslado que se quedó sin terminar (cadenas de traslados)
// ══════════════════════════════════════════════════════════════
// Solo dos salidas, y ninguna se salta nada: "Sí se hizo" obliga a confirmar
// cada paso que faltaba, en orden; "No se pudo hacer" obliga a dar un motivo,
// y el servidor decide qué pasa con el resto de la cadena. No envía SMS.
const CierreTraslado = {
  item: null, sel: null, contexto: '', despues: null,

  // Busca el traslado en lo que ya hay cargado (ruta del día, días anteriores
  // o una lista que se registre aparte, como la de la revisión del vehículo).
  extra: [],
  registrar: function (lista) { this.extra = lista || []; },
  buscar: function (id) {
    const d = Transporte.datos || {};
    return (d.paradas || []).concat(d.sinCerrar || [], this.extra).find((x) => x.id === id) || null;
  },

  abrir: function (id, contexto, despues) {
    const it = this.buscar(id);
    if (!it) { toast('No se encontró ese traslado'); return; }
    this.item = it; this.contexto = contexto || ''; this.despues = despues || null;
    this.sel = { resultado: null, pasos: 0, motivo: null, fecha: '', nota: '' };
    this.pintar();
  },

  // Desde una tarjeta con candado: se abre el traslado que la bloquea.
  abrirBloqueo: function (paradaId) {
    const p = this.buscar(paradaId);
    if (!p || !p.bloqueo) return;
    const b = p.bloqueo;
    if (!this.buscar(b.id)) this.extra = this.extra.concat([Object.assign({ cliente: p.cliente, mascota: p.mascota }, b)]);
    this.abrir(b.id, 'Antes de «' + tipoTraslado(p.tipo).label + '» de ' + (p.mascota || p.cliente || 'esta mascota') + ', cierra su traslado anterior.');
  },

  // Etiqueta de cada paso, con los sitios reales del traslado.
  etiquetaPaso: function (paso, it) {
    const N = { local: 'el local', boarding: 'el hospedaje', vet: 'el veterinario', casa: 'casa del cliente' };
    const par = String(it.tipo || 'casa_local').split('_');
    const quien = it.mascota || 'la mascota';
    if (paso === 'en_camino') return 'Fui a buscar a ' + quien + ' a ' + (N[par[0]] || par[0]);
    if (paso === 'recogida') return 'Recogí a ' + quien;
    return 'Dejé a ' + quien + ' en ' + (N[par[1]] || par[1]);
  },

  pintar: function () {
    const it = this.item, s = this.sel;
    let h = '<h3>Cierra el traslado de ' + esc(it.mascota || it.cliente || 'la mascota') + '</h3>' +
      '<p>' + esc(tipoTraslado(it.tipo).label) + (it.fecha ? ' · ' + esc(diaBonito(it.fecha)) : '') + ' · ahora: <b>' + esc(ESTADOS_TRASLADO_TXT[it.estado] || it.estado) + '</b></p>';
    if (this.contexto) h += '<div class="rev-banner espera">' + esc(this.contexto) + '</div>';
    if (App.actual === 'transporte' && $('tr-' + it.id)) h += '<button class="btn-linea cierre-ver" onclick="CierreTraslado.verEnRuta()">Ver ese traslado en la ruta</button>';
    h += '<div class="rev-et">¿Qué pasó con este traslado?</div><div class="rev-op">' +
      '<button class="rev-chip' + (s.resultado === 'hecho' ? ' on' : '') + '" onclick="CierreTraslado.elegir(\'hecho\')">Sí se hizo</button>' +
      '<button class="rev-chip' + (s.resultado === 'no_hecho' ? ' on' : '') + '" onclick="CierreTraslado.elegir(\'no_hecho\')">No se pudo hacer</button></div>';

    if (s.resultado === 'hecho') {
      const faltan = pasosQueFaltan(it.estado);
      h += '<div class="aj-hint" style="margin:12px 0 8px">Confirma cada paso, en orden:</div><div class="cierre-pasos">' +
        faltan.map((paso, i) => {
          const hecho = i < s.pasos, activo = i === s.pasos;
          return '<button class="cierre-paso' + (hecho ? ' ok' : '') + '"' + (activo ? ' onclick="CierreTraslado.marcarPaso(' + i + ')"' : ' disabled') + '>' +
            '<span class="cierre-check"></span><span>' + esc(this.etiquetaPaso(paso, it)) + '</span></button>';
        }).join('') + '</div>';
    } else if (s.resultado === 'no_hecho') {
      const motivos = motivosPara(it.tipo);
      h += '<div class="rev-et" style="margin-top:12px">Motivo</div><div class="cierre-motivos">' +
        motivos.map((m) => '<button class="cierre-motivo' + (s.motivo === m.clave ? ' on' : '') + '" onclick="CierreTraslado.motivo(\'' + m.clave + '\')"><b>' + esc(m.txt) + '</b><small>' + esc(m.efecto) + '</small></button>').join('') + '</div>';
      const m = MOTIVOS_NO_HECHO.find((x) => x.clave === s.motivo);
      if (m && m.pideFecha) h += '<div class="aj-lab" style="margin-top:12px">Nuevo día del traslado</div>' + Calendario.boton(s.fecha, 'CierreTraslado.elegirFecha()', 'cal-ancho');
      if (m) h += '<label class="aj-lab" for="ctNota" style="margin-top:12px">' + (m.pideNota ? 'Qué pasó (obligatorio)' : 'Nota (opcional)') + '</label><textarea id="ctNota" rows="2" oninput="CierreTraslado.sel.nota=this.value">' + esc(s.nota) + '</textarea>';
    }
    h += '<div class="fila-botones"><button class="btn-linea" onclick="Hoja.cerrar()">Ahora no</button>' +
      '<button class="btn-linea btn-solido" id="ctConfirmar" onclick="CierreTraslado.confirmar()">Cerrar traslado</button></div>';
    Hoja.abrir(h);
  },

  elegir: function (r) { this.sel.resultado = r; this.pintar(); },
  marcarPaso: function (i) { if (i === this.sel.pasos) { this.sel.pasos++; this.pintar(); } },
  motivo: function (m) { this.sel.motivo = m; this.pintar(); },
  elegirFecha: function () {
    Calendario.abrir({ valor: this.sel.fecha, min: sumarDias(hoyYmd(), 1), titulo: 'Nuevo día del traslado',
      elegir: (v) => { this.sel.fecha = v; this.pintar(); }, volver: () => this.pintar() });
  },
  verEnRuta: function () {
    const el = $('tr-' + this.item.id); Hoja.cerrar();
    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.remove('atencion'); void el.offsetWidth; el.classList.add('atencion'); }
  },

  confirmar: async function () {
    const it = this.item, s = this.sel;
    const r = cuerpoResolucion(Object.assign({}, s, { pasosOk: s.pasos >= pasosQueFaltan(it.estado).length }), hoyYmd());
    if (r.error) { toast(r.error); return; }
    const b = $('ctConfirmar'); if (b) { b.disabled = true; b.textContent = 'Cerrando…'; }
    try { await api('/api/transport/' + encodeURIComponent(it.id) + '/resolver', { method: 'POST', body: r.cuerpo }); }
    catch (e) { toast(e.message); if (b) { b.disabled = false; b.textContent = 'Cerrar traslado'; } return; }
    Hoja.cerrar();
    toast('Traslado cerrado');
    const despues = this.despues; this.despues = null;
    if (App.actual === 'transporte') await Transporte.cargar(); else actualizarBadgeTransporte(Transporte.fecha);
    if (despues) despues();
  },
};

// Historial de incidencias de transporte (propietario y personal). Solo lectura:
// el conductor ya resolvió cada caso; aquí se consulta qué pasó.
const Incidencias = {
  abrir: async function () {
    Hoja.abrir('<h3>Incidencias de transporte</h3><p>Últimos 30 días</p>' + skeletons(3));
    let l = [];
    try { l = (await api('/api/transport/incidencias?from=' + sumarDias(hoyYmd(), -30))).incidencias || []; }
    catch (e) { Hoja.abrir('<h3>Incidencias de transporte</h3><div class="vacio"><div class="vt">No se pudo cargar</div><div class="vs">' + esc(e.message) + '</div></div><button class="btn-linea" style="width:100%" onclick="Hoja.cerrar()">Cerrar</button>'); return; }
    let h = '<h3>Incidencias de transporte</h3><p>Últimos 30 días. Las resolvió el conductor; no tienes que hacer nada.</p>';
    if (!l.length) h += '<div class="vacio"><div class="vt">Sin incidencias</div><div class="vs">Todos los traslados se cerraron a tiempo.</div></div>';
    else h += '<div class="det">' + l.map((x) => '<div class="det-fila inc-fila"><span><b>' + esc(x.mascota || x.cliente || '—') + '</b> · ' + esc(tipoTraslado(x.tipo).label) +
      '<small>' + esc(diaBonito(x.fecha)) + (x.por ? ' · ' + esc(x.por) : '') + (x.nota ? ' · ' + esc(x.nota) : '') + '</small></span>' +
      '<b class="chip ' + (x.resultado === 'hecho' ? 'est-en_camino' : 'est-alerta') + '">' + esc(textoResolucion(x)) + '</b></div>').join('') + '</div>';
    h += '<button class="btn-linea" style="width:100%" onclick="Hoja.cerrar()">Cerrar</button>';
    Hoja.abrir(h);
  },
};

// ══════════════════════════════════════════════════════════════
// AJUSTES — cuenta, servidor y cerrar sesión (se abre con la hamburguesa)
// ══════════════════════════════════════════════════════════════
const Ajustes = {
  abrir: function () {
    const u = Auth.usuario || {};
    const nombre = u.nombre || u.name || '—';
    const inicial = (nombre.trim().charAt(0) || '?').toUpperCase();
    // Fase 2 del rol driver: el aviso de "citas por aprobar" no sirve de nada
    // para un driver (el dato que necesita, /api/appointments, sigue
    // bloqueado desde Fase 1) — se oculta el interruptor para no ofrecer algo
    // que nunca podrá avisarle. El resto de Ajustes no cambia para nadie.
    const esDriver = u.rol === 'driver';
    $('p-ajustes').innerHTML =
      '<div class="aj-grupo">Cuenta</div>' +
      '<div class="cli-card aj-cuenta">' +
        '<div class="aj-avatar">' + esc(inicial) + '</div>' +
        '<div style="min-width:0">' +
          '<div class="aj-nombre">' + esc(nombre) + '</div>' +
          (u.email ? '<div class="aj-sub">' + esc(u.email) + '</div>' : '') +
          (u.negocio ? '<div class="aj-sub">' + esc(u.negocio) + '</div>' : '') +
        '</div>' +
      '</div>' +

      (APP_LOCAL ?
        '<div class="aj-grupo">Conexión</div>' +
        '<div class="tarjeta">' +
          '<label class="aj-lab" for="ajServidor">Servidor (backend)</label>' +
          '<input class="aj-input" id="ajServidor" type="url" autocomplete="off" value="' + esc(BACKEND) + '">' +
          '<div class="aj-hint">La dirección de tu backend. Cámbiala si tu PC tomó otra IP en la red.</div>' +
          '<button class="btn-linea btn-solido aj-btn" onclick="Ajustes.guardarServidor()">Guardar y reconectar</button>' +
        '</div>'
        : '') +

      '<div class="aj-grupo">Notificaciones</div>' +
      '<div class="tarjeta">' +
        (esDriver ? '' :
          '<label class="aj-toggle"><span>Citas por aprobar</span>' +
            '<span class="sw"><input type="checkbox" ' + (Avis.activa('citas') ? 'checked' : '') + ' onchange="Ajustes.toggleNotif(\'citas\', this.checked)"><i></i></span></label>' +
          '<div class="aj-sep"></div>') +
        '<label class="aj-toggle"><span>Traslados</span>' +
          '<span class="sw"><input type="checkbox" ' + (Avis.activa('traslados') ? 'checked' : '') + ' onchange="Ajustes.toggleNotif(\'traslados\', this.checked)"><i></i></span></label>' +
        (Push.diagnostico()
          ? '<div class="aj-hint" style="color:var(--rojo)">' + esc(Push.diagnostico()) + '</div>'
          : Push.servidor === false
            ? '<div class="aj-hint">El servidor todavía no envía notificaciones.</div>'
            : '<div class="aj-hint">Te avisa en el teléfono cuando entra una cita por aprobar o un traslado nuevo, aunque la app esté cerrada.</div>') +
      '</div>' +

      '<div class="aj-grupo">Revisión del vehículo</div>' +
      '<div class="tarjeta">' +
        '<button class="btn-linea aj-btn" style="width:100%;margin-top:0" onclick="App.ir(\'revision\')">' + (esDriver ? 'Hacer la revisión del día' : 'Ver las revisiones') + '</button>' +
        (u.rol === 'owner' ?
          '<div class="aj-sep"></div>' +
          '<label class="aj-toggle"><span>Fotos en la revisión</span><span class="sw"><input type="checkbox" id="ajRevFotos" onchange="Revision.guardarAjusteFotos(this.checked)"><i></i></span></label>' +
          '<div class="aj-hint">Desactivado por defecto. Cuando se activa, el conductor puede añadir hasta 4 fotos a la revisión.</div>' : '') +
      '</div>' +

      '<div class="aj-grupo">Aplicación</div>' +
      '<button class="btn-linea btn-solido aj-btn" style="margin-top:0" onclick="Ajustes.actualizar()">Actualizar la app</button>' +
      '<div class="aj-hint" style="text-align:center">Trae la última versión desde el servidor. También se actualiza sola cada vez que abres la app.</div>' +

      '<div class="aj-grupo">Sesión</div>' +
      '<button class="aj-salir" onclick="Ajustes.cerrarSesion()">Cerrar sesión</button>' +

      '<div class="aj-pie">Kisses and Paws · Huashu — v0.1</div>';
    if (u.rol === 'owner') Revision.cargarAjusteFotos();
  },

  toggleNotif: async function (tipo, on) {
    const ok = await Push.cambiar(tipo, on);
    this.abrir();   // re-dibuja para reflejar el estado real (por si se negó el permiso)
    if (ok && on) toast('Notificaciones activadas');
  },

  actualizar: function () {
    toast('Actualizando…');
    setTimeout(function () { location.reload(); }, 250);
  },

  guardarServidor: function () {
    const v = ($('ajServidor').value || '').trim().replace(/\/+$/, '');
    if (!v) { toast('Escribe la dirección del servidor'); return; }
    BACKEND = v;
    try { localStorage.setItem('kp_backend', v); } catch (e) {}
    try { if (Vivo.ws) Vivo.ws.close(); } catch (e) {}
    Vivo.conectar();
    // Que las pantallas vuelvan a pedir datos al nuevo servidor.
    Cupos.olvidar(); Cupos.noDisponible = false;
    Citas.cargado = Clientes.cargado = Transporte.cargado = false;
    toast('Servidor guardado');
  },

  cerrarSesion: function () {
    Hoja.abrir(
      '<h3>Cerrar sesión</h3>' +
      '<p>Tendrás que entrar de nuevo con tu correo y contraseña.</p>' +
      '<div class="fila-botones">' +
        '<button class="btn-linea" onclick="Hoja.cerrar()">No</button>' +
        '<button class="btn-linea" style="background:var(--rojo);border-color:transparent;color:#fff" onclick="Ajustes.confirmarSalir()">Cerrar sesión</button>' +
      '</div>'
    );
  },

  confirmarSalir: async function () {
    Hoja.cerrar();
    // Primero que el servidor olvide este teléfono (con el token aún válido);
    // como mucho 3 s, para que salir nunca se quede colgado sin red.
    await Promise.race([Push.alCerrarSesion(), new Promise((ok) => setTimeout(ok, 3000))]);
    api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setToken('');
    try { if (Vivo.ws) Vivo.ws.close(); } catch (e) {}
    Auth.usuario = null;
    // Dejar la app en limpio para el próximo login: restaurar la navegación
    // completa (por si este era un driver) y olvidar los contadores del rol.
    document.querySelectorAll('#nav button[data-sec]').forEach(b => { b.style.display = ''; });
    Avis.alCerrarSesion();
    Revision.alCerrarSesion();
    Citas.cargado = Clientes.cargado = Transporte.cargado = false;
    Clientes.lista = []; Cupos.olvidar(); Cupos.noDisponible = false; NuevaCita.e = null;
    App.ir('citas');   // deja lista la primera pestaña para el próximo login
    Auth.mostrarLogin();
  },
};

// ══════════════════════════════════════════════════════════════
// REVISIÓN DIARIA DEL VEHÍCULO
// El conductor registra una revisión al cerrar la jornada de transporte. Funciona
// con y sin conexión: el envío pasa por una cola persistente (IndexedDB) con un
// identificador estable por revisión (client_uuid), así un reintento NUNCA crea una
// segunda revisión. Estados visibles: borrador → pendiente de envío → enviando →
// confirmada (o conflicto / rechazada). Nunca bloquea las rutas.
// Dos bloques:  <revision-logica> (sin DOM ni red propia, probado con node --test)
//               <revision-ui>     (pantallas, croquis, historial, indicador).
// ══════════════════════════════════════════════════════════════

// <revision-logica>
const REV_LIMPIEZA  = [['limpio', 'Limpio'], ['aceptable', 'Aceptable'], ['necesita_limpieza', 'Necesita limpieza']];
const REV_ESTADO    = [['ok', 'OK'], ['revisar', 'Revisar'], ['defectuoso', 'Defectuoso']];
const REV_ESTADO_NA = REV_ESTADO.concat([['na', 'N/A']]);
const REV_SI_NO     = [['si', 'Sí'], ['no', 'No'], ['na', 'N/A']];
const REV_GRUPOS = [
  { t: 'Combustible y limpieza', c: [
    { k: 'combustible', t: 'Combustible', op: [['vacio', 'Vacío'], ['1/4', '¼'], ['1/2', '½'], ['3/4', '¾'], ['lleno', 'Lleno']] },
    { k: 'limpieza_interior', t: 'Limpieza interior', op: REV_LIMPIEZA },
    { k: 'limpieza_exterior', t: 'Limpieza exterior', op: REV_LIMPIEZA },
  ] },
  { t: 'Estado del vehículo', c: [
    { k: 'neumaticos', t: 'Neumáticos', op: REV_ESTADO },
    { k: 'luces', t: 'Luces', op: REV_ESTADO },
    { k: 'frenos', t: 'Frenos', op: REV_ESTADO },
    { k: 'limpiaparabrisas', t: 'Limpiaparabrisas', op: REV_ESTADO_NA },
    { k: 'aire_acondicionado', t: 'Aire acondicionado', op: REV_ESTADO_NA },
  ] },
  { t: 'Equipamiento', c: [
    { k: 'jaulas_sujeciones', t: 'Jaulas y sujeciones', op: REV_SI_NO },
    { k: 'botiquin', t: 'Botiquín', op: REV_SI_NO },
    { k: 'agua', t: 'Agua para las mascotas', op: REV_SI_NO },
    { k: 'documentos', t: 'Documentos del vehículo', op: REV_SI_NO },
  ] },
];
const REV_VISTAS = [['frontal', 'Frontal'], ['trasera', 'Trasera'], ['lateral_izq', 'Lateral izq.'], ['lateral_der', 'Lateral der.'], ['techo', 'Techo']];
const REV_TIPOS  = [['rayon', 'Rayón'], ['abolladura', 'Abolladura'], ['golpe', 'Golpe'], ['cristal', 'Cristal'], ['otro', 'Otro']];
const REV_MAX_FOTOS = 4;
const REV_MAX_DANOS = 20;
const REV_ESTADOS_COLA = { borrador: 'Borrador', pendiente: 'Pendiente de envío', enviando: 'Enviando…', confirmada: 'Confirmada', conflicto: 'Conflicto', rechazada: 'No aceptada' };

function revFormVacio() {
  return { controles: {}, odometro: '', danos_nuevos: null, danos: [], ruta_incompleta: null, motivo_ruta: '', observaciones: '', confirmacion: false, fotos: [] };
}

// Punto tocado en el croquis, como fracción (0–1) del dibujo. El <svg> puede ser más ancho que el dibujo
// (alto máximo + preserveAspectRatio dejan bandas laterales), así que no vale dividir por el ancho de la caja:
// se pasa de pantalla a coordenadas del viewBox con la matriz real del elemento.
function revPuntoEnCroquis(svg, clientX, clientY) {
  const vb = svg.viewBox && svg.viewBox.baseVal;
  const W = vb && vb.width ? vb.width : 300, H = vb && vb.height ? vb.height : 170;
  const m = svg.getScreenCTM && svg.getScreenCTM();
  if (!m || !svg.createSVGPoint) return null;
  const q = svg.createSVGPoint(); q.x = clientX; q.y = clientY;
  const d = q.matrixTransform(m.inverse());
  return { x: Math.min(1, Math.max(0, d.x / W)), y: Math.min(1, Math.max(0, d.y / H)) };
}

// Etiqueta legible de un valor de un control (para el historial).
function revEtiqueta(clave, valor) {
  for (const g of REV_GRUPOS) for (const c of g.c) if (c.k === clave) { const o = c.op.find((x) => x[0] === valor); return o ? o[1] : String(valor); }
  return String(valor);
}

// Kilometraje opcional: vacío vale; si hay algo, solo dígitos (como el servidor: nada de "0x10" ni "1e3").
function revOdometroValido(v) {
  if (v === '' || v === null || v === undefined) return true;
  const t = String(v).trim();
  return /^\d{1,7}$/.test(t) && Number(t) <= 2000000;
}

// Validación previa al envío (el servidor vuelve a validar todo). Devuelve '' si es válida.
function revValidarLocal(f) {
  if (!f) return 'Falta el formulario';
  for (const g of REV_GRUPOS) for (const c of g.c) {
    if (!f.controles || !c.op.some((o) => o[0] === f.controles[c.k])) return 'Falta responder: ' + c.t;
  }
  if (!revOdometroValido(f.odometro)) return 'El kilometraje no es válido';
  if (typeof f.danos_nuevos !== 'boolean') return 'Indica si hay daños nuevos';
  if (f.danos_nuevos && !(f.danos && f.danos.length)) return 'Marca dónde está el daño en el croquis';
  if (f.danos && f.danos.length > REV_MAX_DANOS) return 'Demasiados daños marcados';
  if (typeof f.ruta_incompleta !== 'boolean') return 'Indica si completaste todos los pasos de las rutas';
  if (f.ruta_incompleta && String(f.motivo_ruta || '').trim().length < 3) return 'Escribe el motivo de la ruta incompleta';
  if (f.fotos && f.fotos.length > REV_MAX_FOTOS) return 'Máximo ' + REV_MAX_FOTOS + ' fotos';
  if (f.confirmacion !== true) return 'Confirma que revisaste el vehículo';
  return '';
}

// Cuerpo exacto que espera POST/PUT /api/vehicle-checks (las fotos van aparte, una por petición).
function revCuerpo(f, extra) {
  return Object.assign({
    controles: f.controles,
    odometro: f.odometro === '' || f.odometro === null || f.odometro === undefined ? null : Number(f.odometro),
    danos_nuevos: f.danos_nuevos === true,
    danos: f.danos_nuevos === true ? f.danos : [],
    ruta_incompleta: f.ruta_incompleta === true,
    motivo_ruta: f.ruta_incompleta === true ? String(f.motivo_ruta || '').trim() : '',
    observaciones: String(f.observaciones || '').trim(),
    confirmacion: f.confirmacion === true,
  }, extra || {});
}

// Cola persistente. Todas las dependencias se inyectan (almacén, red, reloj), así se prueba sin navegador.
//   dep.almacen: { todos(dueno) -> items, guardar(item), borrar(id) }
//   dep.enviar(item) -> {code, body}   (lanza si no hay red)
//   dep.subirFoto(item, foto) -> {code, body}
//   dep.dueno() -> clave negocio:usuario;  dep.uuid();  dep.ahora() -> ISO;  dep.enLinea();  dep.alCambiar()
function crearColaRevision(dep) {
  let ocupado = false;
  let repetir = false;
  const avisar = () => { try { if (dep.alCambiar) dep.alCambiar(); } catch (e) {} };
  const guardar = async (it) => { it.actualizado = dep.ahora(); await dep.almacen.guardar(it); avisar(); };
  const todos = async () => (await dep.almacen.todos(dep.dueno())).sort((a, b) => (a.creado < b.creado ? -1 : 1));

  // Las escrituras de borrador y de encolado van EN SERIE: el autoguardado (temporizador) no puede
  // cruzarse con el envío y dejar un segundo borrador o dos elementos para la misma jornada.
  let cadena = Promise.resolve();
  const enSerie = (fn) => { const p = cadena.then(fn, fn); cadena = p.catch(() => {}); return p; };
  const enCamino = (i, jornada) => i.jornada === jornada && ['pendiente', 'enviando', 'confirmada'].includes(i.estado);

  async function _guardarBorrador(jornada, form) {
    const lista = await todos();
    if (lista.some((i) => enCamino(i, jornada))) return null;     // ya enviada o en camino: no hay borrador que guardar
    const prev = lista.find((i) => i.jornada === jornada && i.estado === 'borrador');
    const it = prev || { id: dep.uuid(), dueno: dep.dueno(), jornada, estado: 'borrador', intentos: 0, error: null, creado: dep.ahora(), revision_id: null };
    it.form = form;
    await guardar(it);
    return it;
  }
  const guardarBorrador = (jornada, form) => enSerie(() => _guardarBorrador(jornada, form));

  // De borrador (o nuevo) a pendiente de envío. Conserva el mismo id: es la client_uuid del servidor.
  const encolar = (jornada, form) => enSerie(async () => {
    const motivo = revValidarLocal(form);
    if (motivo) { const e = new Error(motivo); e.validacion = true; throw e; }
    const ya = (await todos()).find((i) => enCamino(i, jornada));
    if (ya) return ya;     // ya hay una en camino o enviada: no se crea otra
    const it = await _guardarBorrador(jornada, form);
    it.estado = 'pendiente'; it.error = null;
    it.creado_en_dispositivo = dep.ahora();
    it.fotos = (form.fotos || []).map((f) => ({ uuid: f.uuid, b64: f.b64, subida: false }));
    it.form = Object.assign({}, form, { fotos: [] });   // las fotos viven solo en it.fotos
    await guardar(it);
    return it;
  });

  async function subirFotos(it) {
    let cambio = false;
    for (const f of it.fotos || []) {
      if (f.subida) continue;
      let r;
      try { r = await dep.subirFoto(it, f); } catch (e) { break; }          // sin red: se reintenta luego
      if (r.code === 200 || r.code === 201) { f.subida = true; delete f.b64; cambio = true; }
      else if (r.code === 403 || r.code === 409 || r.code === 400 || r.code === 404) { f.subida = 'descartada'; delete f.b64; cambio = true; }   // apagadas, tope o inválida: no se insiste
      else break;                                                            // 5xx / 401: más tarde
    }
    if (cambio) await guardar(it);
  }

  async function enviarUno(it) {
    if (it.estado === 'pendiente') {
      it.estado = 'enviando'; await guardar(it);
      let r;
      try { r = await dep.enviar(it); }
      catch (e) { it.estado = 'pendiente'; it.intentos++; it.error = 'Sin conexión'; await guardar(it); return; }
      const b = (r && r.body) || {};
      if ((r.code === 200 || r.code === 201) && !(b.revision && b.revision.id)) {
        // El servidor dijo "bien" pero sin el id de la revisión: no se da por confirmada (una respuesta rara de un proxy
        // o de otra cosa no debe parecer una confirmación). Se reintenta; el servidor reconoce la misma client_uuid.
        it.estado = 'pendiente'; it.intentos++; it.error = 'Respuesta inesperada del servidor; se reintentará';
      }
      else if (r.code === 200 || r.code === 201) { it.estado = 'confirmada'; it.error = null; it.revision_id = b.revision.id; it.enviado_en = dep.ahora(); }
      else if (r.code === 409 && b.code === 'jornada_ya_registrada') { it.estado = 'conflicto'; it.error = 'Ya hay una revisión de esa jornada' + (b.revision && b.revision.conductor ? ' (' + b.revision.conductor + ')' : ''); }
      else if (r.code === 401 || r.code === 429 || r.code >= 500) { it.estado = 'pendiente'; it.intentos++; it.error = 'No se pudo enviar; se reintentará'; }
      else { it.estado = 'rechazada'; it.error = b.error || 'El servidor no aceptó la revisión'; }
      await guardar(it);
    }
    if (it.estado === 'confirmada' && (it.fotos || []).some((f) => !f.subida)) await subirFotos(it);
  }

  // Envía lo pendiente. Un cerrojo evita dos pasadas a la vez.
  // Si alguien pide otra pasada mientras hay una en curso, se anota y se repite al terminar (si no, lo
  // encolado durante una pasada lenta quedaría sin enviar hasta el siguiente evento).
  async function procesar() {
    if (ocupado) { repetir = true; return; }
    if (!dep.enLinea()) return;
    ocupado = true;
    try {
      do {
        repetir = false;
        for (const it of await todos()) {
          if (it.estado === 'pendiente' || (it.estado === 'confirmada' && (it.fotos || []).some((f) => !f.subida))) await enviarUno(it);
        }
      } while (repetir && dep.enLinea());
    } finally { ocupado = false; repetir = false; }
  }

  // Al abrir la app: lo que se quedó "enviando" (la app se cerró a mitad) vuelve a pendiente. Es seguro
  // reenviarlo: el servidor reconoce la misma client_uuid.
  async function recuperar() {
    for (const it of await todos()) if (it.estado === 'enviando') { it.estado = 'pendiente'; await guardar(it); }
  }

  async function descartar(id) { await dep.almacen.borrar(id); avisar(); }

  // Limpia lo confirmado hace más de `dias` días (y sin fotos por subir), los borradores de jornadas ya
  // enviadas o en camino (restos) y los borradores de más de 7 días.
  async function limpiar(hoy, dias) {
    const lista = await todos();
    for (const it of lista) {
      const edad = it.jornada ? Date.parse(hoy + 'T12:00:00Z') - Date.parse(it.jornada + 'T12:00:00Z') : 0;
      if (it.estado === 'confirmada' && edad > dias * 86400000 && !(it.fotos || []).some((f) => !f.subida)) await dep.almacen.borrar(it.id);
      else if (it.estado === 'borrador' && (edad > 7 * 86400000 || lista.some((o) => enCamino(o, it.jornada)))) await dep.almacen.borrar(it.id);
    }
  }

  return { guardarBorrador, encolar, procesar, recuperar, descartar, limpiar, todos, subirFotos };
}

// Almacén en memoria (pruebas y último recurso si el navegador no permite IndexedDB).
function revAlmacenMemoria() {
  const m = new Map();
  return {
    volatil: true,
    todos: async (dueno) => Array.from(m.values()).filter((i) => i.dueno === dueno).map((i) => JSON.parse(JSON.stringify(i))),
    guardar: async (it) => { m.set(it.id, JSON.parse(JSON.stringify(it))); },
    borrar: async (id) => { m.delete(id); },
  };
}
// </revision-logica>

// <revision-ui>
function revUuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  const b = new Uint8Array(16); crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
}

// IndexedDB con respaldo en memoria. IndexedDB NO garantiza conservación permanente (el navegador puede
// vaciarla): por eso la pantalla siempre muestra "Pendiente de envío" hasta que el servidor confirma.
function revAlmacenIDB() {
  const mem = revAlmacenMemoria();
  let falla = typeof indexedDB === 'undefined';
  let dbp = null;
  const abrir = () => dbp || (dbp = new Promise((res, rej) => {
    const rq = indexedDB.open('kp_revision', 1);
    rq.onupgradeneeded = () => { if (!rq.result.objectStoreNames.contains('cola')) rq.result.createObjectStore('cola', { keyPath: 'id' }); };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
    rq.onblocked = () => rej(new Error('bloqueada'));
  }));
  const tx = async (modo, fn) => {
    const db = await abrir();
    return new Promise((res, rej) => {
      const t = db.transaction('cola', modo);
      const rq = fn(t.objectStore('cola'));
      t.oncomplete = () => res(rq && rq.result);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  };
  const alm = { volatil: falla };
  const intentar = async (accion, respaldo) => {
    if (!falla) { try { return await accion(); } catch (e) { falla = true; alm.volatil = true; } }
    return respaldo();
  };
  alm.todos = (dueno) => intentar(async () => (await tx('readonly', (st) => st.getAll())).filter((i) => i.dueno === dueno), () => mem.todos(dueno));
  alm.guardar = (it) => intentar(() => tx('readwrite', (st) => st.put(it)), () => mem.guardar(it));
  alm.borrar = (id) => intentar(() => tx('readwrite', (st) => st.delete(id)), () => mem.borrar(id));
  return alm;
}

// Reduce una foto en el teléfono: JPEG, lado largo 1280 px y menos de 250 KB. Devuelve base64 (sin cabecera).
function revComprimirFoto(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('No se pudo leer la foto')); };
    img.onload = () => {
      URL.revokeObjectURL(url);
      let escala = Math.min(1, 1280 / Math.max(img.width, img.height)), q = 0.72;
      for (let i = 0; i < 14; i++) {
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * escala)); c.height = Math.max(1, Math.round(img.height * escala));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        const b64 = c.toDataURL('image/jpeg', q).split(',')[1] || '';
        if (Math.floor(b64.length * 3 / 4) <= 245 * 1024) return res(b64);
        if (q > 0.4) q -= 0.1; else escala *= 0.8;
      }
      rej(new Error('La foto es demasiado grande'));
    };
    img.src = url;
  });
}

const Revision = {
  cola: null, items: [], estadoHoy: null, estadoDia: null, fechaTarjeta: null, estado: null, errorEstado: '', form: null, jornada: null, editando: null, formVisible: false,
  modo: 'conductor', historial: [], pend: [], puedeQuitar: false, quitarSel: null, filtro: { novedades: false, dias: 30 }, indN: 0,
  vistaSel: 'frontal', tipoSel: 'rayon', ajusteFotos: false, guardaT: null, alm: null, enviando: false, abiertas: {}, cierraModal: null,

  rol: function () { return (Auth.usuario && Auth.usuario.rol) || ''; },
  puedeLeer: function () { return this.rol() === 'owner' || this.rol() === 'staff'; },
  esDueno: function () { return this.rol() === 'owner'; },

  // Clave de la cola local: negocio + usuario (del JWT), para no mezclar cuentas en un mismo dispositivo.
  clave: function () {
    let biz = 'sin-negocio', uid = 'anon';
    try {
      const p = JSON.parse(atob(getToken().split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      if (p.businessId) biz = String(p.businessId);
      if (p.userId) uid = String(p.userId);
    } catch (e) {}
    return 'rev:' + biz + ':' + uid;
  },

  crearCola: function () {
    const self = this, alm = revAlmacenIDB();
    this.cola = crearColaRevision({
      almacen: alm, dueno: () => self.clave(), uuid: revUuid, ahora: () => new Date().toISOString(),
      enLinea: () => typeof navigator === 'undefined' || navigator.onLine !== false,
      alCambiar: () => self.alCambiarCola(),
      enviar: (it) => apiRaw('/api/vehicle-checks', { method: 'POST', body: revCuerpo(it.form, { client_uuid: it.id, jornada: it.jornada, creado_en_dispositivo: it.creado_en_dispositivo }) }),
      subirFoto: (it, f) => apiRaw('/api/vehicle-checks/' + it.revision_id + '/photos', { method: 'POST', body: { client_uuid: f.uuid, mime: 'image/jpeg', datos: f.b64 } }),
    });
    this.alm = alm;     // "volatil" puede cambiar más tarde (si IndexedDB falla): se consulta en vivo
  },
  esVolatil: function () { return !!(this.alm && this.alm.volatil); },

  // Arranque de sesión: recupera la cola, reintenta lo pendiente y calcula el indicador.
  iniciar: async function () {
    try {
      if (!this.cola) this.crearCola();
      await this.cola.recuperar();
      await this.cola.limpiar(hoyYmd(), 3);
      this.items = await this.cola.todos();
      this.cola.procesar().catch(() => {});
    } catch (e) { if (typeof console !== 'undefined') console.warn('[Revisión] no se pudo iniciar la cola', e); }
    this.refrescarIndicador();
  },
  alCerrarSesion: function () {
    clearTimeout(this.guardaT);
    if (this.cierraModal) this.cierraModal(false);
    this.items = []; this.estadoHoy = null; this.estadoDia = null; this.fechaTarjeta = null; this.estado = null; this.form = null; this.editando = null; this.abiertas = {}; this.historial = []; this.pend = []; this.puedeQuitar = false; this.quitarSel = null; this.indN = 0; this.jornada = null;
    this.pintarIndicador();
  },
  alVolver: function () {
    if (!Auth.usuario || !getToken() || !this.cola) return;
    this.cola.procesar().catch(() => {}).then(() => this.refrescarIndicador());
  },
  alRecibirPing: function () {
    this.refrescarIndicador();
    // Se repinta salvo que el conductor esté escribiendo el formulario.
    if (App.actual === 'revision' && !this.formVisible && !this.editando) this.abrir();
  },
  alCambiarCola: function () {
    if (!this.cola) return;
    this.cola.todos().then((l) => {
      this.items = l; this.pintarIndicador(); this.pintarTarjeta();
      // Si el conductor está mirando el estado de su revisión (no escribiendo), se actualiza solo:
      // p. ej. "Pendiente de envío" pasa a "Confirmada" cuando vuelve la conexión.
      if (App.actual === 'revision' && this.modo === 'conductor' && !this.formVisible) {
        this.cargarEstado(this.jornada).then(() => this.pintarConductor());
      }
    }).catch(() => {});
  },

  // ── Indicador visible (ESTADO, no evento): se apaga solo cuando ya no hay nada pendiente ──
  refrescarIndicador: async function () {
    if (!Auth.usuario || !getToken()) return;
    try {
      if (this.puedeLeer()) { const d = await api('/api/vehicle-checks/pendientes'); this.ponerPendientes(d); }
      else {
        this.estadoHoy = await api('/api/vehicle-checks/estado');
        await this.cargarEstadoDia();
      }
    } catch (e) { /* sin red: se conserva lo último conocido */ }
    this.pintarIndicador(); this.pintarTarjeta();
  },
  // Estado del día que muestra la tarjeta de Transporte (distinto de hoy cuando se mira otro día).
  cargarEstadoDia: async function () {
    const f = this.fechaTarjeta;
    if (!f || f === hoyYmd() || this.puedeLeer()) { this.estadoDia = null; return; }
    try { this.estadoDia = await api('/api/vehicle-checks/estado?date=' + f); } catch (e) { /* se conserva lo último conocido */ }
  },
  pendientesDeEnvio: function () { return (this.items || []).filter((i) => i.estado === 'pendiente' || i.estado === 'enviando').length; },
  textoEstado: function (fecha) {
    if (this.puedeLeer()) {
      if (this.indN > 0) return { t: this.indN === 1 ? '1 inspección del vehículo pendiente' : this.indN + ' inspecciones del vehículo pendientes', s: 'Toca para ver cuáles', clase: 'alerta' };
      return null;
    }
    // `fecha` = día que se mira (Transporte puede mostrar otro distinto de hoy); sin ella, hoy.
    const hoy = hoyYmd(), dia = fecha || hoy, esHoy = dia === hoy;
    const delDia = (this.items || []).filter((i) => i.jornada === dia);
    const mala = delDia.find((i) => i.estado === 'conflicto' || i.estado === 'rechazada');
    if (delDia.some((i) => i.estado === 'pendiente' || i.estado === 'enviando')) return { t: 'Revisión del vehículo pendiente de envío', s: 'Se enviará al tener conexión', clase: 'espera' };
    if (mala) return { t: 'La revisión del vehículo necesita atención', s: mala.error || '', clase: 'alerta' };
    const e = esHoy ? this.estadoHoy : (this.estadoDia && this.estadoDia.jornada === dia ? this.estadoDia : null);
    if (e && e.requerida && e.lista && !e.existe) return { t: esHoy ? 'Falta la revisión del vehículo de hoy' : 'Falta la revisión del vehículo de este día', s: 'Toca para completarla', clase: 'alerta' };
    if (e && e.requerida && e.existe) return { t: 'Revisión del vehículo enviada', s: '', clase: 'ok' };
    if (e && e.requerida && !e.lista) return { t: 'Revisión del vehículo', s: 'Se completa al terminar la ruta', clase: 'suave' };
    return null;
  },
  pintarIndicador: function () {
    const el = $('revInd'); if (!el) return;
    const t = this.textoEstado();
    // Solo se muestra de forma persistente lo que requiere acción (alerta o espera).
    const mostrar = t && (t.clase === 'alerta' || t.clase === 'espera');
    el.textContent = mostrar ? t.t : '';
    el.className = 'rev-ind' + (mostrar ? ' on ' + t.clase : '');
  },
  alTocarIndicador: function () { App.ir('revision'); },
  // Desde la tarjeta de Transporte: el conductor entra en la jornada del día que estaba mirando.
  abrirDia: function () {
    const f = this.fechaTarjeta;
    if (f && !this.puedeLeer() && f <= hoyYmd() && f >= sumarDias(hoyYmd(), -7) && f !== this.jornada) { this.jornada = f; this.form = null; this.editando = null; this.abiertas = {}; }
    App.ir('revision');
  },

  // Tarjeta dentro de Transporte (todos los roles).
  tarjetaHtml: function (fecha) {
    this.fechaTarjeta = fecha || hoyYmd();
    this.cargarEstadoDia().then(() => this.pintarTarjeta());
    return '<div id="revTarjeta">' + this.htmlTarjeta() + '</div>';
  },
  htmlTarjeta: function () {
    const t = this.textoEstado(this.fechaTarjeta); if (!t) return '';
    return '<div class="tarjeta rev-tarjeta ' + t.clase + '" onclick="Revision.abrirDia()"><div><div class="rt-t">' + esc(t.t) + '</div>' +
      (t.s ? '<div class="rt-s">' + esc(t.s) + '</div>' : '') + '</div><span class="rt-ir">›</span></div>';
  },
  pintarTarjeta: function () { const el = $('revTarjeta'); if (el) el.innerHTML = this.htmlTarjeta(); },

  // ── Pantalla ──
  abrir: function () {
    if (!this.cola) this.crearCola();
    this.cola.todos().then((l) => { this.items = l; }).catch(() => {});
    if (this.puedeLeer() && !this.forzarForm) return this.abrirHistorial();
    this.forzarForm = false;
    return this.abrirConductor();
  },
  nueva: function () { this.forzarForm = true; this.form = null; this.editando = null; this.abiertas = {}; this.jornada = hoyYmd(); this.abrir(); },

  cargarEstado: async function (fecha) {
    try { this.estado = await api('/api/vehicle-checks/estado?date=' + fecha); this.errorEstado = ''; }
    catch (e) { this.estado = null; this.errorEstado = e.message; }
  },

  abrirConductor: async function () {
    this.modo = 'conductor';
    if (!this.jornada) this.jornada = hoyYmd();
    $('p-revision').innerHTML = skeletons(2);
    await this.cargarEstado(this.jornada);
    this.items = await this.cola.todos();
    if (!this.form && !this.editando) {
      const borrador = this.items.find((i) => i.jornada === this.jornada && i.estado === 'borrador');
      this.form = borrador ? borrador.form : revFormVacio();
    }
    this.pintarConductor();
  },
  abrirCalendario: function () { const hoy = hoyYmd(); Calendario.abrir({ valor: this.jornada, min: sumarDias(hoy, -7), max: hoy, titulo: 'Día de la revisión', elegir: (v) => this.cambiarJornada(v) }); },
  cambiarJornada: function (v) {
    if (!v || v > hoyYmd() || v < sumarDias(hoyYmd(), -7)) { toast('Elige un día de los últimos 7'); return; }
    this.jornada = v; this.form = null; this.editando = null; this.abiertas = {}; this.abrirConductor();
  },

  pintarConductor: function () {
    if (this.modo !== 'conductor' || App.actual !== 'revision') return;
    const f = this.jornada, est = this.estado;
    const item = (this.items || []).find((i) => i.jornada === f && i.estado !== 'borrador');
    const hoy = hoyYmd();
    let h = '<div class="tr-fecha">' + Calendario.boton(f, 'Revision.abrirCalendario()') + '</div>';
    if (this.esVolatil()) h += '<div class="rev-banner espera">Este dispositivo no permite guardar la revisión sin conexión de forma duradera. Envíala cuando tengas red.</div>';
    if (this.puedeLeer()) h += '<button class="btn-linea" style="width:100%;margin-bottom:12px" onclick="Revision.abrirHistorial()">‹ Volver al historial</button>';

    this.formVisible = false;   // se pone a true solo cuando se pinta el formulario (así no se repinta mientras se escribe)
    if (this.editando) { this.formVisible = true; $('p-revision').innerHTML = h + this.htmlForm(true); this.alPintarForm(); return; }

    if (item && (item.estado === 'pendiente' || item.estado === 'enviando')) {
      h += '<div class="tarjeta rev-estado espera"><div class="rt-t">' + esc(REV_ESTADOS_COLA[item.estado]) + '</div>' +
        '<div class="rt-s">' + (item.error ? esc(item.error) + '. ' : '') + 'La revisión está guardada en este dispositivo y se enviará sola al tener conexión.</div>' +
        '<div class="fila-botones"><button class="btn-linea btn-solido" onclick="Revision.reintentar()">Enviar ahora</button></div></div>';
      $('p-revision').innerHTML = h + this.htmlResumenForm(item.form); return;
    }
    if (item && (item.estado === 'conflicto' || item.estado === 'rechazada')) {
      h += '<div class="tarjeta rev-estado alerta"><div class="rt-t">' + esc(REV_ESTADOS_COLA[item.estado]) + '</div><div class="rt-s">' + esc(item.error || '') + '</div>' +
        '<div class="fila-botones">' +
          (item.estado === 'rechazada' ? '<button class="btn-linea btn-solido" onclick="Revision.editarRechazada(\'' + esc(item.id) + '\')">Corregir y reenviar</button>' : '') +
          '<button class="btn-linea" onclick="Revision.descartar(\'' + esc(item.id) + '\')">Descartar</button></div></div>';
      $('p-revision').innerHTML = h + this.htmlResumenForm(item.form); return;
    }
    if ((est && est.existe) || (item && item.estado === 'confirmada')) {
      const r = est && est.revision;
      h += '<div class="tarjeta rev-estado ok"><div class="rt-t">Revisión enviada y confirmada</div><div class="rt-s">' +
        (r ? esc(r.conductor || '') + (r.version > 1 ? ' · versión ' + r.version : '') : 'Recibida por el servidor') + '</div>' +
        (est && est.puedeCorregir ? '<div class="fila-botones"><button class="btn-linea" onclick="Revision.corregir()">Corregir</button></div>' : '') + '</div>';
      $('p-revision').innerHTML = h + (r && r.controles ? this.htmlResumenDetalle(r) : (item ? this.htmlResumenForm(item.form) : '')); return;
    }
    // Sin revisión: el formulario.
    if (est && est.jornada === f && est.descartada && !(this.form && this.form.__tocado)) {
      h += '<div class="rev-banner suave">Este día se quitó de pendientes: la revisión ya no es obligatoria, pero puedes registrarla.</div>';
    } else if (est && est.jornada === f && est.requerida === false && !(this.form && this.form.__tocado)) {
      h += '<div class="rev-banner suave">No hay transportes ese día: la revisión no es obligatoria, pero puedes registrarla.</div>';
    } else if (est && est.requerida && !est.lista) {
      h += '<div class="rev-banner suave">La ruta de ese día aún no está terminada (' + est.terminales + ' de ' + est.paradas + '). ' + (cadenasActivas ? 'Para enviar la revisión, termina cada traslado o ciérralo con un motivo.' : 'Puedes enviar la revisión indicando el motivo si quedó incompleta.') + '</div>';
    } else if (this.errorEstado && !est) {
      h += '<div class="rev-banner espera">Sin conexión con el servidor: puedes rellenar la revisión y quedará pendiente de envío.</div>';
    }
    this.formVisible = true;
    $('p-revision').innerHTML = h + this.htmlForm(false);
    this.alPintarForm();
  },

  // ── Formulario ──
  chips: function (clave, op, valor) {
    return '<div class="rev-op" id="rg-' + clave + '">' + op.map((o) =>
      '<button type="button" data-v="' + esc(o[0]) + '" class="rev-chip' + (valor === o[0] ? ' on' : '') + '" onclick="Revision.set(\'' + clave + '\',\'' + o[0] + '\')">' + esc(o[1]) + '</button>').join('') + '</div>';
  },
  htmlForm: function (edicion) {
    const f = this.form, e = this.estado;
    let h = '<h2 class="gtitulo" style="margin-top:6px">' + (edicion ? 'Corregir la revisión' : 'Revisión del vehículo') + '</h2>' +
      '<div class="aj-hint" style="margin:-6px 4px 12px">' + (e && e.vehiculo ? esc(e.vehiculo) + ' · ' : '') + esc(diaBonito(this.jornada)) + '</div>';
    REV_GRUPOS.forEach((g, i) => {
      h += this.seccion('g' + i, g.t, g.c.map((c) => '<div class="rev-fila"><div class="rev-et">' + esc(c.t) + '</div>' + this.chips(c.k, c.op, f.controles[c.k]) + '</div>').join(''));
    });
    h += this.seccion('km', 'Kilometraje', '<input class="aj-input" type="number" inputmode="numeric" min="0" placeholder="Opcional" value="' + esc(f.odometro) + '" oninput="Revision.campo(\'odometro\',this.value)">');
    h += this.seccion('danos', 'Daños', '<div class="rev-et">¿Hay daños nuevos en el vehículo?</div>' +
      '<div class="rev-op" id="rg-danos_nuevos">' + [[true, 'Sí'], [false, 'No']].map((o) => '<button type="button" class="rev-chip' + (f.danos_nuevos === o[0] ? ' on' : '') + '" onclick="Revision.setDanos(' + o[0] + ')">' + o[1] + '</button>').join('') + '</div>' +
      '<div id="revCroquis">' + this.htmlCroquis() + '</div>');
    h += this.seccion('ruta', 'Ruta', '<div class="rev-et">¿Completaste todos los pasos de las rutas?</div>' +
      '<div class="rev-op" id="rg-ruta">' + [[false, 'Sí'], [true, 'No']].map((o) => '<button type="button" class="rev-chip' + (f.ruta_incompleta === o[0] ? ' on' : '') + '" onclick="Revision.setRuta(' + o[0] + ')">' + o[1] + '</button>').join('') + '</div>' +
      '<div id="revMotivo">' + this.htmlMotivo() + '</div>');
    if (!edicion && e && e.fotosActivas) {
      h += this.seccion('fotos', 'Fotos', '<div id="revFotos">' + this.htmlFotos() + '</div>' +
        '<input type="file" id="revFotoIn" accept="image/*" capture="environment" multiple style="display:none" onchange="Revision.alElegirFotos(this)">' +
        '<button type="button" class="btn-linea" style="width:100%;margin-top:10px" onclick="$(\'revFotoIn\').click()">Añadir foto</button>' +
        '<div class="aj-hint">Máximo ' + REV_MAX_FOTOS + ' fotos. Se reducen en el teléfono antes de enviarse.</div>');
    }
    h += this.seccion('obs', 'Observaciones', '<textarea class="aj-input" rows="3" maxlength="1000" placeholder="Opcional" oninput="Revision.campo(\'observaciones\',this.value)" style="width:100%">' + esc(f.observaciones) + '</textarea>' +
      (edicion ? '<input class="aj-input" style="margin-top:10px" maxlength="200" placeholder="Motivo del cambio (opcional)" id="revMotivoCambio">' : ''));
    h += '<label class="aj-toggle tarjeta"><span>Confirmo que revisé el vehículo</span><span class="sw"><input type="checkbox" id="revConf" ' + (f.confirmacion ? 'checked' : '') + ' onchange="Revision.campo(\'confirmacion\',this.checked)"><i></i></span></label>';
    h += '<div class="fila-botones"><button class="btn-linea btn-solido" id="revEnviar" onclick="Revision.' + (edicion ? 'guardarCorreccion' : 'enviar') + '()">' + (edicion ? 'Guardar corrección' : 'Enviar revisión') + '</button>' +
      (edicion ? '<button class="btn-linea" onclick="Revision.cancelarEdicion()">Cancelar</button>' : '') + '</div>';
    h += '<div class="aj-hint" style="text-align:center;margin-top:8px">' + (edicion ? 'Cada corrección queda en el historial de versiones.' : 'Si no hay conexión, se guarda en este dispositivo y se envía sola.') + '</div>';
    return h;
  },
  alPintarForm: function () { /* el formulario usa eventos en línea; nada que enlazar */ },

  // ── Secciones desplegables ──
  // Cada sección es una tarjeta con cabecera tocable (título, estado y flecha). Cerradas por defecto; qué
  // secciones están abiertas se recuerda en `abiertas` para que no se cierren al repintar mientras se escribe.
  seccion: function (id, titulo, cuerpo) {
    const abierta = !!this.abiertas[id], p = this.progreso(id);
    return '<div class="tarjeta rev-sec' + (abierta ? ' abierta' : '') + '" id="rs-' + id + '">' +
      '<button type="button" class="rev-sec-cab" id="rc-' + id + '" aria-expanded="' + abierta + '" aria-controls="rb-' + id + '" onclick="Revision.alternar(\'' + id + '\')">' +
        '<span class="rev-sec-t">' + esc(titulo) + '</span>' +
        '<span class="rev-pill ' + p.clase + '" id="rp-' + id + '"' + (p.texto === '✓' ? ' aria-label="Completo"' : '') + '>' + esc(p.texto) + '</span>' +
        '<span class="rev-chev" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></span>' +
      '</button>' +
      '<div class="rev-sec-cuerpo" id="rb-' + id + '" role="region" aria-labelledby="rc-' + id + '"><div class="rev-sec-int"><div class="rev-sec-pad">' + cuerpo + '</div></div></div>' +
    '</div>';
  },
  // Estado de una sección: { texto, clase: 'ok' | 'pend' | 'opc', completa }. "completa" solo cuenta lo obligatorio.
  progreso: function (id) {
    const f = this.form || revFormVacio();
    const g = /^g(\d+)$/.exec(id);
    if (g) {
      const grupo = REV_GRUPOS[Number(g[1])];
      const hecho = grupo.c.filter((c) => c.op.some((o) => o[0] === (f.controles || {})[c.k])).length;
      return hecho === grupo.c.length ? { texto: '✓', clase: 'ok', completa: true } : { texto: hecho + '/' + grupo.c.length, clase: 'pend', completa: false };
    }
    if (id === 'km') {
      if (f.odometro === '' || f.odometro === null || f.odometro === undefined) return { texto: 'Opcional', clase: 'opc', completa: true };
      return revOdometroValido(f.odometro) ? { texto: '✓', clase: 'ok', completa: true } : { texto: 'No válido', clase: 'pend', completa: false };
    }
    if (id === 'danos') {
      if (typeof f.danos_nuevos !== 'boolean') return { texto: 'Sin responder', clase: 'pend', completa: false };
      if (f.danos_nuevos && !(f.danos && f.danos.length)) return { texto: 'Sin marcar', clase: 'pend', completa: false };
      return { texto: f.danos_nuevos ? f.danos.length + (f.danos.length === 1 ? ' daño' : ' daños') : 'Sin daños', clase: 'ok', completa: true };
    }
    if (id === 'ruta') {
      if (typeof f.ruta_incompleta !== 'boolean') return { texto: 'Sin responder', clase: 'pend', completa: false };
      if (f.ruta_incompleta && String(f.motivo_ruta || '').trim().length < 3) return { texto: 'Falta el motivo', clase: 'pend', completa: false };
      return { texto: f.ruta_incompleta ? 'Incompleta' : 'Completa', clase: 'ok', completa: true };
    }
    if (id === 'fotos') { const n = (f.fotos || []).length; return n ? { texto: n + '/' + REV_MAX_FOTOS, clase: 'ok', completa: true } : { texto: 'Opcional', clase: 'opc', completa: true }; }
    if (id === 'obs') return String(f.observaciones || '').trim() ? { texto: '✓', clase: 'ok', completa: true } : { texto: 'Opcional', clase: 'opc', completa: true };
    return { texto: '', clase: 'opc', completa: true };
  },
  idsSecciones: function () { return REV_GRUPOS.map((g, i) => 'g' + i).concat(['km', 'danos', 'ruta', 'fotos', 'obs']); },
  // Repinta solo las etiquetas de estado (no toca el formulario: así no se pierde el foco al escribir).
  actualizarPildoras: function () {
    for (const id of this.idsSecciones()) {
      const el = $('rp-' + id); if (!el) continue;
      const p = this.progreso(id);
      el.textContent = p.texto; el.className = 'rev-pill ' + p.clase;
      if (p.texto === '✓') el.setAttribute('aria-label', 'Completo'); else el.removeAttribute('aria-label');
    }
  },
  alternar: function (id) { this.abrirSeccion(id, !this.abiertas[id]); },
  abrirSeccion: function (id, abrir) {
    this.abiertas[id] = !!abrir;
    const caja = $('rs-' + id), cab = $('rc-' + id);
    if (caja) caja.classList.toggle('abierta', !!abrir);
    if (cab) cab.setAttribute('aria-expanded', String(!!abrir));
  },
  // Si falta algo obligatorio, abre la primera sección incompleta y la lleva a la vista.
  mostrarPrimeraIncompleta: function () {
    const id = this.idsSecciones().find((x) => !this.progreso(x).completa);
    if (!id) return;
    this.abrirSeccion(id, true);
    const el = $('rs-' + id), cab = $('rc-' + id);
    if (cab && cab.focus) cab.focus({ preventScroll: true });     // quien usa teclado o lector sabe cuál faltaba
    // Tras la animación de apertura (.26 s), para que la posición ya sea la definitiva.
    const suave = !(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
    setTimeout(() => { if (el && el.scrollIntoView) el.scrollIntoView({ behavior: suave ? 'smooth' : 'auto', block: 'start' }); }, 280);
  },

  // ── Confirmación flotante, centrada (devuelve una promesa: true = "Sí", false = "Revisar") ──
  confirmarEnvio: function (esCorreccion) {
    const m = $('revModal');
    if (!m) return Promise.resolve(true);     // sin la ventana (p. ej. en pruebas) no se bloquea el envío
    const previo = document.activeElement;
    $('revModalSub').textContent = esCorreccion ? 'Se guardará como una nueva versión y quedará en el historial.' : 'Una vez enviada, no podrás volver a hacerla.';
    $('revModalSi').textContent = esCorreccion ? 'Sí, guardar' : 'Sí, enviar';
    m.classList.add('on'); m.setAttribute('aria-hidden', 'false');
    return new Promise((resolver) => {
      const si = $('revModalSi'), no = $('revModalNo');
      const cerrar = (valor) => {
        this.cierraModal = null;
        m.classList.remove('on'); m.setAttribute('aria-hidden', 'true');
        document.removeEventListener('keydown', tecla, true);
        m.removeEventListener('click', fuera);
        si.onclick = null; no.onclick = null;
        if (previo && previo.focus) previo.focus();
        resolver(valor);
      };
      const tecla = (ev) => {
        if (ev.key === 'Escape') { ev.preventDefault(); cerrar(false); }
        else if (ev.key === 'Tab') {      // el foco se queda dentro de la ventana
          const dentro = document.activeElement;
          if (dentro !== si && dentro !== no) { ev.preventDefault(); no.focus(); }
          else if (ev.shiftKey && dentro === no) { ev.preventDefault(); si.focus(); }
          else if (!ev.shiftKey && dentro === si) { ev.preventDefault(); no.focus(); }
        }
      };
      const fuera = (ev) => { if (ev.target === m) cerrar(false); };
      document.addEventListener('keydown', tecla, true);
      m.addEventListener('click', fuera);
      si.onclick = () => cerrar(true); no.onclick = () => cerrar(false);
      this.cierraModal = cerrar;           // para cerrarla desde fuera (p. ej. si se cierra la sesión)
      no.focus();                          // por defecto "Revisar": enviar exige una decisión expresa
    });
  },

  guardarBorradorDiferido: function () {
    if (this.editando || !this.cola || !this.form) return;
    clearTimeout(this.guardaT);
    this.guardaT = setTimeout(() => { if (this.form && !this.editando && !this.enviando) this.cola.guardarBorrador(this.jornada, this.form).catch(() => {}); }, 700);
  },
  set: function (k, v) {
    this.form.controles[k] = v; this.form.__tocado = true;
    const g = $('rg-' + k); if (g) g.querySelectorAll('.rev-chip').forEach((b) => b.classList.toggle('on', b.getAttribute('data-v') === v));
    this.actualizarPildoras(); this.guardarBorradorDiferido();
  },
  campo: function (k, v) { this.form[k] = v; this.form.__tocado = true; this.actualizarPildoras(); this.guardarBorradorDiferido(); },
  setDanos: function (v) {
    this.form.danos_nuevos = v; if (!v) this.form.danos = [];
    this.marcarGrupo('rg-danos_nuevos', v ? 0 : 1);
    $('revCroquis').innerHTML = this.htmlCroquis(); this.actualizarPildoras(); this.guardarBorradorDiferido();
  },
  setRuta: function (v) {
    this.form.ruta_incompleta = v;
    this.marcarGrupo('rg-ruta', v ? 1 : 0);     // "Sí" (primer botón) = ruta completa = ruta_incompleta false
    $('revMotivo').innerHTML = this.htmlMotivo(); this.actualizarPildoras(); this.guardarBorradorDiferido();
  },
  marcarGrupo: function (id, idx) { const g = $(id); if (g) g.querySelectorAll('.rev-chip').forEach((b, i) => b.classList.toggle('on', i === idx)); },
  htmlMotivo: function () {
    if (this.form.ruta_incompleta !== true) return '';
    return '<textarea class="aj-input" rows="2" maxlength="300" placeholder="¿Qué pasos quedaron sin completar y por qué? (obligatorio)" style="width:100%;margin-top:10px" oninput="Revision.campo(\'motivo_ruta\',this.value)">' + esc(this.form.motivo_ruta) + '</textarea>';
  },

  // ── Croquis de daños ──
  // Siluetas de una minivan (referencia: Chrysler Town & Country) con sus proporciones reales: largo ≈ 3 veces el alto,
  // batalla larga, capó corto y cabina alta. Mismo estilo y colores de siempre; viewBox 300x170, suelo en y = 140.
  // La vista lateral mira a la izquierda (la derecha es su espejo) y la de techo también tiene el frente a la izquierda.
  svgVehiculo: function (vista) {
    if (vista === 'lateral_izq' || vista === 'lateral_der') {
      const lat =
        '<path d="M16 128 L14 108 Q14 98 24 96 L96 84 L130 56 Q134 53 142 53 L240 53 Q250 53 255 62 L267 100 Q270 108 270 116 L270 128 L241 128 A25 25 0 0 0 191 128 L87 128 A25 25 0 0 0 37 128 Z" class="rv-body"/>' +
        '<path d="M110 80 L134 58 L170 58 L170 80 Z" class="rv-glass"/>' +
        '<path d="M176 58 L216 58 L216 80 L176 80 Z" class="rv-glass"/>' +
        '<path d="M222 58 L242 58 Q248 58 251 64 L256 80 L222 80 Z" class="rv-glass"/>' +
        '<line x1="173" y1="58" x2="173" y2="126" class="rv-line"/><line x1="219" y1="58" x2="219" y2="98" class="rv-line"/>' +
        '<line x1="142" y1="50" x2="240" y2="50" class="rv-line"/>' +
        '<line x1="92" y1="96" x2="262" y2="96" class="rv-line"/>' +
        '<line x1="148" y1="87" x2="160" y2="87" class="rv-line"/><line x1="196" y1="87" x2="208" y2="87" class="rv-line"/>' +
        '<path d="M14 104 L28 98 L37 102 L29 110 Z" class="rv-luz"/><rect x="264" y="78" width="6" height="24" rx="2" class="rv-luz"/>' +
        '<path d="M102 76 L113 71 L116 79 L105 82 Z" class="rv-body"/>' +
        '<circle cx="62" cy="122" r="18.5" class="rv-rueda"/><circle cx="216" cy="122" r="18.5" class="rv-rueda"/>' +
        '<circle cx="62" cy="122" r="12" class="rv-body"/><circle cx="216" cy="122" r="12" class="rv-body"/>' +
        '<circle cx="62" cy="122" r="7" class="rv-line"/><circle cx="216" cy="122" r="7" class="rv-line"/>' +
        '<circle cx="62" cy="122" r="2.2" class="rv-line"/><circle cx="216" cy="122" r="2.2" class="rv-line"/>' +
        '<line x1="62" y1="110" x2="62" y2="115" class="rv-line"/><line x1="62" y1="129" x2="62" y2="134" class="rv-line"/><line x1="50" y1="122" x2="55" y2="122" class="rv-line"/><line x1="69" y1="122" x2="74" y2="122" class="rv-line"/>' +
        '<line x1="216" y1="110" x2="216" y2="115" class="rv-line"/><line x1="216" y1="129" x2="216" y2="134" class="rv-line"/><line x1="204" y1="122" x2="209" y2="122" class="rv-line"/><line x1="223" y1="122" x2="228" y2="122" class="rv-line"/>';
      return vista === 'lateral_izq' ? lat : '<g transform="translate(300,0) scale(-1,1)">' + lat + '</g>';
    }
    if (vista === 'techo') {
      return '<path d="M22 78 Q22 52 52 44 L112 38 L248 38 Q272 38 274 62 L274 112 Q272 134 248 134 L112 134 L52 128 Q22 120 22 94 Z" class="rv-body"/>' +
        '<path d="M108 48 L142 53 L142 119 L108 124 Q103 86 108 48 Z" class="rv-glass"/>' +
        '<path d="M240 52 L252 52 Q258 86 252 120 L240 120 Z" class="rv-glass"/>' +
        '<rect x="158" y="60" width="68" height="52" rx="8" class="rv-glass"/>' +
        '<line x1="148" y1="48" x2="238" y2="48" class="rv-line"/><line x1="148" y1="124" x2="238" y2="124" class="rv-line"/>' +
        '<path d="M60 52 L100 48" class="rv-line"/><path d="M60 120 L100 124" class="rv-line"/>' +
        '<path d="M24 62 L36 58 L36 68 L26 72 Z" class="rv-luz"/><path d="M24 110 L36 114 L36 104 L26 100 Z" class="rv-luz"/>' +
        '<ellipse cx="120" cy="34" rx="9" ry="6" class="rv-body"/><ellipse cx="120" cy="138" rx="9" ry="6" class="rv-body"/>' +
        '<rect x="47" y="31" width="30" height="8" rx="3" class="rv-rueda"/><rect x="47" y="133" width="30" height="8" rx="3" class="rv-rueda"/>' +
        '<rect x="201" y="31" width="30" height="8" rx="3" class="rv-rueda"/><rect x="201" y="133" width="30" height="8" rx="3" class="rv-rueda"/>';
    }
    if (vista === 'trasera') {
      return '<path d="M70 140 L68 96 Q68 84 78 78 L92 26 Q95 14 108 14 L192 14 Q205 14 208 26 L222 78 Q232 84 232 96 L232 140 Q232 146 224 146 L76 146 Q70 146 70 140 Z" class="rv-body"/>' +
        '<path d="M96 28 Q97 22 106 22 L194 22 Q203 22 204 28 L212 80 L88 80 Z" class="rv-glass"/>' +
        '<line x1="140" y1="76" x2="176" y2="70" class="rv-line"/>' +
        '<path d="M70 86 L88 86 L88 124 L72 124 Q70 124 70 120 Z" class="rv-luz"/><path d="M230 86 L212 86 L212 124 L228 124 Q230 124 230 120 Z" class="rv-luz"/>' +
        '<circle cx="150" cy="94" r="4" class="rv-line"/><rect x="128" y="104" width="44" height="18" rx="3" class="rv-line"/>' +
        '<rect x="76" y="126" width="148" height="16" rx="7" class="rv-body"/>' +
        '<ellipse cx="65" cy="62" rx="6" ry="10" class="rv-body"/><ellipse cx="235" cy="62" rx="6" ry="10" class="rv-body"/>' +
        '<rect x="78" y="140" width="24" height="16" rx="5" class="rv-rueda"/><rect x="198" y="140" width="24" height="16" rx="5" class="rv-rueda"/>';
    }
    // frontal
    return '<path d="M70 140 L68 100 Q68 90 76 86 L90 76 L96 26 Q98 14 110 14 L190 14 Q202 14 204 26 L210 76 L224 86 Q232 90 232 100 L232 140 Q232 146 224 146 L76 146 Q70 146 70 140 Z" class="rv-body"/>' +
      '<path d="M100 30 Q101 22 110 22 L190 22 Q199 22 200 30 L205 70 L95 70 Z" class="rv-glass"/>' +
      '<line x1="118" y1="78" x2="112" y2="96" class="rv-line"/><line x1="182" y1="78" x2="188" y2="96" class="rv-line"/>' +
      '<path d="M72 98 Q72 92 80 92 L112 96 L112 112 L76 114 Q72 114 72 108 Z" class="rv-luz"/><path d="M228 98 Q228 92 220 92 L188 96 L188 112 L224 114 Q228 114 228 108 Z" class="rv-luz"/>' +
      '<rect x="118" y="98" width="64" height="22" rx="5" class="rv-glass"/><line x1="118" y1="105" x2="182" y2="105" class="rv-line"/><line x1="118" y1="113" x2="182" y2="113" class="rv-line"/>' +
      '<rect x="76" y="122" width="148" height="20" rx="8" class="rv-body"/><rect x="130" y="125" width="40" height="13" rx="2" class="rv-line"/><line x1="104" y1="130" x2="124" y2="130" class="rv-line"/><line x1="176" y1="130" x2="196" y2="130" class="rv-line"/>' +
      '<circle cx="92" cy="132" r="5" class="rv-line"/><circle cx="208" cy="132" r="5" class="rv-line"/>' +
      '<ellipse cx="65" cy="74" rx="6" ry="10" class="rv-body"/><ellipse cx="235" cy="74" rx="6" ry="10" class="rv-body"/>' +
      '<rect x="78" y="140" width="24" height="16" rx="5" class="rv-rueda"/><rect x="198" y="140" width="24" height="16" rx="5" class="rv-rueda"/>';
  },
  htmlCroquis: function () {
    const f = this.form;
    if (f.danos_nuevos !== true) return '';
    const marcas = f.danos.map((d, i) => d.vista !== this.vistaSel ? '' :
      '<g><circle cx="' + (d.x * 300).toFixed(1) + '" cy="' + (d.y * 170).toFixed(1) + '" r="11" class="rv-marca"/><text x="' + (d.x * 300).toFixed(1) + '" y="' + (d.y * 170 + 4).toFixed(1) + '" class="rv-num">' + (i + 1) + '</text></g>').join('');
    return '<div class="rev-et" style="margin-top:12px">Toca en el croquis donde está el daño</div>' +
      '<div class="rev-tabs">' + REV_VISTAS.map((v) => '<button type="button" class="rev-chip' + (this.vistaSel === v[0] ? ' on' : '') + '" onclick="Revision.vista(\'' + v[0] + '\')">' + esc(v[1]) + '</button>').join('') + '</div>' +
      '<svg viewBox="0 0 300 170" class="rev-svg" onclick="Revision.tocarCroquis(event)" role="img" aria-label="Croquis del vehículo">' + this.svgVehiculo(this.vistaSel) + marcas + '</svg>' +
      '<div class="rev-et">Tipo de daño</div><div class="rev-tabs">' + REV_TIPOS.map((t) => '<button type="button" class="rev-chip' + (this.tipoSel === t[0] ? ' on' : '') + '" onclick="Revision.tipo(\'' + t[0] + '\')">' + esc(t[1]) + '</button>').join('') + '</div>' +
      '<div id="revLista">' + this.htmlListaDanos() + '</div>';
  },
  htmlListaDanos: function () {
    const f = this.form;
    if (!f.danos.length) return '<div class="aj-hint">Aún no has marcado ningún daño.</div>';
    return f.danos.map((d, i) => '<div class="rev-dano"><b>' + (i + 1) + '</b><span>' + esc((REV_VISTAS.find((v) => v[0] === d.vista) || [0, d.vista])[1]) + ' · ' +
      esc((REV_TIPOS.find((t) => t[0] === d.tipo) || [0, d.tipo])[1]) + '</span>' +
      '<input class="aj-input" maxlength="200" placeholder="Nota (opcional)" value="' + esc(d.nota) + '" oninput="Revision.notaDano(' + i + ',this.value)">' +
      '<button type="button" class="btn-linea" onclick="Revision.quitarDano(' + i + ')" aria-label="Quitar">✕</button></div>').join('');
  },
  vista: function (v) { this.vistaSel = v; $('revCroquis').innerHTML = this.htmlCroquis(); },
  tipo: function (t) { this.tipoSel = t; $('revCroquis').innerHTML = this.htmlCroquis(); },
  tocarCroquis: function (ev) {
    if (this.form.danos.length >= REV_MAX_DANOS) { toast('Máximo ' + REV_MAX_DANOS + ' daños'); return; }
    const p = revPuntoEnCroquis(ev.currentTarget, ev.clientX, ev.clientY);
    if (!p) return;
    const x = p.x, y = p.y;
    this.form.danos.push({ vista: this.vistaSel, x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000, tipo: this.tipoSel, nota: '' });
    this.form.__tocado = true;
    $('revCroquis').innerHTML = this.htmlCroquis(); this.actualizarPildoras(); this.guardarBorradorDiferido();
  },
  notaDano: function (i, v) { if (this.form.danos[i]) this.form.danos[i].nota = v; this.guardarBorradorDiferido(); },
  quitarDano: function (i) { this.form.danos.splice(i, 1); $('revCroquis').innerHTML = this.htmlCroquis(); this.actualizarPildoras(); this.guardarBorradorDiferido(); },

  // ── Fotos (solo si el propietario las activó; el servidor las vuelve a comprobar) ──
  htmlFotos: function () {
    const fs = this.form.fotos || [];
    return fs.length ? '<div class="rev-fotos">' + fs.map((f, i) => '<div class="rev-foto"><img alt="Foto ' + (i + 1) + '" src="data:image/jpeg;base64,' + f.b64 + '"><button type="button" onclick="Revision.quitarFoto(' + i + ')" aria-label="Quitar foto">✕</button></div>').join('') + '</div>' : '<div class="aj-hint">Sin fotos.</div>';
  },
  alElegirFotos: async function (input) {
    const lista = Array.from(input.files || []); input.value = '';
    for (const file of lista) {
      if (this.form.fotos.length >= REV_MAX_FOTOS) { toast('Máximo ' + REV_MAX_FOTOS + ' fotos'); break; }
      try { this.form.fotos.push({ uuid: revUuid(), b64: await revComprimirFoto(file) }); } catch (e) { toast(e.message || 'No se pudo procesar la foto'); }
    }
    const c = $('revFotos'); if (c) c.innerHTML = this.htmlFotos();
    this.actualizarPildoras(); this.guardarBorradorDiferido();
  },
  quitarFoto: function (i) { this.form.fotos.splice(i, 1); const c = $('revFotos'); if (c) c.innerHTML = this.htmlFotos(); this.actualizarPildoras(); this.guardarBorradorDiferido(); },

  // ── Envío ──
  // Antes de enviar, los traslados de la jornada deben estar terminados o
  // cerrados con un motivo. Si los hay, se listan y cada uno abre su cierre;
  // al cerrar uno se vuelve a intentar el envío. Sin red no se puede comprobar:
  // la revisión se encola igual y el servidor la rechaza si quedó algo abierto.
  hayTrasladosAbiertos: async function () {
    let d;
    try { d = await api('/api/transport?date=' + this.jornada); } catch (e) { return false; }
    if (!hablaCadenas(d)) return false;   // backend anterior: no hay forma de cerrarlos
    const abiertos = trasladosAbiertos(d).map((p) => Object.assign({ fecha: this.jornada }, p));
    if (!abiertos.length) return false;
    CierreTraslado.registrar(abiertos);
    Hoja.abrir('<h3>Antes, cierra los traslados del día</h3>' +
      '<p>La revisión del vehículo se envía cuando cada traslado de este día está terminado o cerrado con un motivo.</p>' +
      '<div class="tarjeta tr-sincerrar">' + abiertos.map((x) => '<button class="tr-sc-fila" onclick="CierreTraslado.abrir(\'' + idSeguro(x.id) + '\', null, () => Revision.enviar())">' +
        '<span><b>' + esc(x.mascota || x.cliente || 'Sin nombre') + '</b> · ' + esc(tipoTraslado(x.tipo).label) +
        '<small>' + esc(ESTADOS_TRASLADO_TXT[x.estado] || x.estado) + '</small></span><i>›</i></button>').join('') + '</div>' +
      '<button class="btn-linea" style="width:100%" onclick="Hoja.cerrar()">Ahora no</button>');
    return true;
  },
  enviar: async function () {
    if (this.enviando) return;
    const err = revValidarLocal(this.form);
    if (err) { toast(err); this.mostrarPrimeraIncompleta(); return; }
    this.enviando = true;          // también cubre la ventana de confirmación: un segundo toque no abre otra
    // El día se cierra completo: con traslados abiertos no se envía la revisión.
    if (await this.hayTrasladosAbiertos()) { this.enviando = false; return; }
    let ok = false;
    try { ok = await this.confirmarEnvio(false); } finally { if (!ok) this.enviando = false; }
    if (!ok) { this.guardarBorradorDiferido(); return; }     // "Revisar": el autoguardado pendiente no se pierde
    clearTimeout(this.guardaT);   // el autoguardado del borrador no debe cruzarse con el envío
    try {
      const f = this.form; delete f.__tocado;
      await this.cola.encolar(this.jornada, f);
      this.form = null; this.abiertas = {};
      toast(navigator.onLine === false ? 'Guardada. Se enviará al tener conexión' : 'Enviando…');
      await this.cola.procesar();
    } catch (e) { toast(e.message || 'No se pudo guardar la revisión'); }
    finally { this.enviando = false; }
    await this.cargarEstado(this.jornada);
    this.items = await this.cola.todos();
    this.pintarConductor(); this.refrescarIndicador();
  },
  reintentar: async function () {
    toast('Enviando…');
    await this.cola.procesar();
    await this.cargarEstado(this.jornada); this.items = await this.cola.todos();
    this.pintarConductor(); this.refrescarIndicador();
  },
  descartar: async function (id) {
    await this.cola.descartar(id); this.form = null; this.abiertas = {}; this.items = await this.cola.todos();
    await this.cargarEstado(this.jornada); this.abrirConductor(); this.refrescarIndicador();
  },
  // Una revisión que el servidor no aceptó: se devuelve al formulario con lo que el conductor ya había escrito
  // (no se pierde el trabajo) para corregirla y volver a enviarla.
  editarRechazada: async function (id) {
    const it = (this.items || []).find((i) => i.id === id);
    if (!it || it.estado !== 'rechazada') return;
    const f = Object.assign(revFormVacio(), it.form || {}, { confirmacion: false });
    f.fotos = (it.fotos || []).filter((x) => x.b64).map((x) => ({ uuid: x.uuid, b64: x.b64 }));
    // Primero se guarda el borrador y solo después se descarta la rechazada: si la app se cierra entre
    // medias, el trabajo sigue en el dispositivo.
    await this.cola.guardarBorrador(it.jornada, f);
    await this.cola.descartar(id);
    this.form = f; this.editando = null; this.abiertas = {};
    this.items = await this.cola.todos();
    await this.cargarEstado(this.jornada);
    this.pintarConductor(); this.refrescarIndicador();
  },

  // ── Corrección (necesita conexión: no pasa por la cola) ──
  formDesdeDetalle: function (r) {
    return { controles: Object.assign({}, r.controles), odometro: r.odometro === null || r.odometro === undefined ? '' : String(r.odometro),
      danos_nuevos: !!r.danos_nuevos, danos: (r.danos || []).map((d) => Object.assign({}, d)), ruta_incompleta: !!r.ruta_incompleta,
      motivo_ruta: r.motivo_ruta || '', observaciones: r.observaciones || '', confirmacion: false, fotos: [] };
  },
  corregir: function () {
    const r = this.estado && this.estado.revision;
    if (!r || !r.controles) { toast('No se pudo cargar la revisión'); return; }
    this.form = this.formDesdeDetalle(r); this.editando = { id: r.id, version: r.version }; this.abiertas = {};
    this.pintarConductor();
  },
  cancelarEdicion: function () { this.editando = null; this.form = null; this.abiertas = {}; this.abrir(); },
  guardarCorreccion: async function () {
    if (this.enviando) return;
    const err = revValidarLocal(this.form);
    if (err) { toast(err); this.mostrarPrimeraIncompleta(); return; }
    if (navigator.onLine === false) { toast('Para corregir necesitas conexión'); return; }
    this.enviando = true;
    let ok = false;
    try { ok = await this.confirmarEnvio(true); } finally { if (!ok) this.enviando = false; }
    if (!ok) return;
    try {
      const m = $('revMotivoCambio');
      await api('/api/vehicle-checks/' + this.editando.id, { method: 'PUT', body: revCuerpo(this.form, { version_esperada: this.editando.version, motivo_cambio: m ? m.value : '' }) });
      toast('Corrección guardada');
      this.editando = null; this.form = null; this.abiertas = {};
    } catch (e) { toast(e.message || 'No se pudo guardar la corrección'); this.enviando = false; return; }
    this.enviando = false;
    this.refrescarIndicador();
    if (this.puedeLeer()) this.abrirHistorial(); else this.abrirConductor();
  },

  // ── Resúmenes de solo lectura ──
  filaResumen: function (clave, valor, titulo) {
    const mala = valor === 'revisar' || valor === 'defectuoso' || valor === 'necesita_limpieza' || (REV_SI_NO.some((o) => o[0] === valor) && valor === 'no' && ['jaulas_sujeciones', 'botiquin', 'agua', 'documentos'].indexOf(clave) !== -1);
    return '<div class="det-fila"><span>' + esc(titulo) + '</span><b' + (mala ? ' style="color:var(--rojo)"' : '') + '>' + esc(revEtiqueta(clave, valor)) + '</b></div>';
  },
  htmlResumenDetalle: function (r) {
    let h = '<div class="tarjeta det">';
    for (const g of REV_GRUPOS) for (const c of g.c) if (r.controles[c.k] !== undefined) h += this.filaResumen(c.k, r.controles[c.k], c.t);
    if (r.odometro !== null && r.odometro !== undefined) h += '<div class="det-fila"><span>Kilometraje</span><b>' + esc(r.odometro) + '</b></div>';
    h += '<div class="det-fila"><span>Daños nuevos</span><b>' + (r.danos_nuevos ? 'Sí (' + (r.danos || []).length + ')' : 'No') + '</b></div>';
    (r.danos || []).forEach((d, i) => { h += '<div class="det-fila"><span>' + (i + 1) + '. ' + esc((REV_VISTAS.find((v) => v[0] === d.vista) || [0, d.vista])[1]) + '</span><b>' + esc((REV_TIPOS.find((t) => t[0] === d.tipo) || [0, d.tipo])[1]) + (d.nota ? ' · ' + esc(d.nota) : '') + '</b></div>'; });
    if (r.ruta_incompleta) h += '<div class="det-fila"><span>Ruta incompleta</span><b style="color:var(--rojo)">' + esc(r.motivo_ruta || 'Sí') + '</b></div>';
    if (r.observaciones) h += '<div class="det-fila"><span>Observaciones</span><b>' + esc(r.observaciones) + '</b></div>';
    return h + '</div>';
  },
  htmlResumenForm: function (f) { return f ? this.htmlResumenDetalle({ controles: f.controles || {}, odometro: f.odometro === '' ? null : f.odometro, danos_nuevos: f.danos_nuevos, danos: f.danos, ruta_incompleta: f.ruta_incompleta, motivo_ruta: f.motivo_ruta, observaciones: f.observaciones }) : ''; },

  // ── Historial (propietario y personal) ──
  abrirHistorial: async function () {
    this.modo = 'historial'; this.form = null; this.editando = null; this.formVisible = false;
    $('p-revision').innerHTML = skeletons(3);
    const desde = sumarDias(hoyYmd(), -this.filtro.dias);
    try {
      const [h, p] = await Promise.all([
        api('/api/vehicle-checks?from=' + desde + '&limit=200' + (this.filtro.novedades ? '&novedades=1' : '')),
        api('/api/vehicle-checks/pendientes'),
      ]);
      this.historial = h.revisiones || []; this.ponerPendientes(p);
    } catch (e) { $('p-revision').innerHTML = '<div class="vacio"><div class="vt">No se pudo cargar</div><div class="vs">' + esc(e.message) + '</div></div>'; return; }
    this.pintarHistorial(); this.pintarIndicador();
  },
  filtrar: function (dias, nov) { if (dias) this.filtro.dias = dias; if (nov !== undefined) this.filtro.novedades = nov; this.abrirHistorial(); },
  pintarHistorial: function () {
    if (this.modo !== 'historial' || App.actual !== 'revision') return;
    const fl = this.filtro;
    let h = '<div class="seg">' + [7, 30, 90].map((d) => '<button class="' + (fl.dias === d ? 'on' : '') + '" onclick="Revision.filtrar(' + d + ')">' + d + ' días</button>').join('') + '</div>';
    h += '<label class="aj-toggle tarjeta"><span>Solo con novedades</span><span class="sw"><input type="checkbox" ' + (fl.novedades ? 'checked' : '') + ' onchange="Revision.filtrar(0,this.checked)"><i></i></span></label>';
    if (this.esDueno()) h += '<div class="fila-botones" style="margin:0 0 12px"><button class="btn-linea" onclick="Revision.exportarCsv()">Exportar CSV</button><button class="btn-linea btn-solido" onclick="Revision.nueva()">Hacer una revisión</button></div>';
    if (this.pend.length) h += this.htmlPendientes();
    h += '<div class="gtitulo">Revisiones</div>';
    if (!this.historial.length) h += '<div class="vacio"><div class="vt">Sin revisiones</div><div class="vs">No hay revisiones en este periodo.</div></div>';
    else h += this.historial.map((r) => '<div class="tarjeta" onclick="Revision.ver(\'' + esc(r.id) + '\')"><div class="cita-cab"><span class="cli-nombre">' + esc(diaBonito(r.jornada)) + '</span>' +
      (r.hay_novedades ? '<span class="chip est-alerta">Novedades</span>' : '<span class="chip suave">Sin novedades</span>') + '</div>' +
      '<div class="cli-linea">' + esc(r.conductor || '—') + (r.vehiculo ? ' · ' + esc(r.vehiculo) : '') + '</div>' +
      '<div class="tr-pie">' + (r.ruta_incompleta ? '<span class="chip suave">Ruta incompleta</span>' : '') + (r.version > 1 ? '<span class="chip suave">v' + r.version + '</span>' : '') + (r.fotos ? '<span class="chip suave">' + r.fotos + ' foto' + (r.fotos === 1 ? '' : 's') + '</span>' : '') + '</div></div>').join('');
    $('p-revision').innerHTML = h;
  },
  // ── Pendientes: días con traslados y sin revisión ──
  // puedeQuitar lo da el servidor: solo el dueño, y solo si el servidor ya sabe quitarlas.
  ponerPendientes: function (d) {
    this.pend = ((d && d.pendientes) || []).filter((p) => p && /^\d{4}-\d{2}-\d{2}$/.test(p.jornada));
    this.indN = this.pend.length;
    this.puedeQuitar = !!(d && d.puedeQuitar);
  },
  htmlPendientes: function () {
    const dueno = this.esDueno(), quitar = this.puedeQuitar;
    let h = '<div class="gtitulo">Pendientes</div>';
    if (!dueno) h += '<div class="aj-hint" style="margin-bottom:8px">Solo el dueño puede completarlas o quitarlas.</div>';
    h += this.pend.map((p, i) => '<div class="tarjeta rev-estado alerta"><div class="rt-t">' + esc(diaBonito(p.jornada)) + '</div>' +
      '<div class="rt-s">' + (Number(p.terminales) || 0) + ' de ' + (Number(p.paradas) || 0) + ' traslados terminados · sin revisión</div>' +
      (dueno ? '<div class="fila-botones">' + (quitar ? '<button class="btn-linea" onclick="Revision.pedirQuitar(' + i + ')">Quitar</button>' : '') +
        '<button class="btn-linea btn-solido" onclick="Revision.revisarDia(' + i + ')">Hacer la revisión</button></div>' : '') + '</div>').join('');
    if (dueno && quitar && this.pend.length > 1) h += '<button class="btn-linea" style="width:100%;margin-bottom:12px" onclick="Revision.pedirQuitar(-1)">Quitar todas (' + this.pend.length + ')</button>';
    return h;
  },
  // El dueño completa la revisión de un día pendiente (el servidor le deja registrarla).
  revisarDia: function (i) {
    const p = this.pend[i]; if (!p || !this.esDueno()) return;
    this.forzarForm = true; this.form = null; this.editando = null; this.abiertas = {}; this.jornada = p.jornada;
    this.abrir();
  },
  // i = índice del pendiente, o -1 para todos. Se guarda la selección: en el onclick solo viaja el índice.
  pedirQuitar: function (i) {
    const sel = i < 0 ? this.pend.map((p) => p.jornada) : (this.pend[i] ? [this.pend[i].jornada] : []);
    if (!sel.length || !this.puedeQuitar) return;
    this.quitarSel = sel;
    Hoja.abrir('<h3>' + (sel.length === 1 ? 'Quitar de pendientes' : 'Quitar ' + sel.length + ' días de pendientes') + '</h3>' +
      '<p>' + (sel.length === 1 ? esc(diaBonito(sel[0])) + ' dejará' : 'Esos días dejarán') + ' de aparecer como pendiente' + (sel.length === 1 ? '' : 's') +
      ' y no se le pedirá la revisión al conductor. Quedará anotado que lo quitaste tú.</p>' +
      '<textarea id="rqMotivo" rows="2" maxlength="300" placeholder="Motivo (opcional)"></textarea>' +
      '<div class="fila-botones"><button class="btn-linea" onclick="Hoja.cerrar()">Cancelar</button>' +
      '<button class="btn-linea btn-solido" id="rqConfirmar" onclick="Revision.confirmarQuitar()">Quitar</button></div>');
  },
  confirmarQuitar: async function () {
    const sel = this.quitarSel; if (!sel || !sel.length) return;
    const b = $('rqConfirmar'); if (b) { if (b.disabled) return; b.disabled = true; }
    const motivo = (($('rqMotivo') || {}).value || '').trim();
    try { await api('/api/vehicle-checks/pendientes/quitar', { method: 'POST', body: { jornadas: sel, motivo } }); }
    catch (e) { if (b) b.disabled = false; toast(e.message || 'No se pudo quitar'); return; }
    this.quitarSel = null; Hoja.cerrar();
    toast(sel.length === 1 ? 'Quitado de pendientes' : sel.length + ' días quitados de pendientes');
    if (App.actual === 'revision' && this.modo === 'historial') this.abrirHistorial(); else this.refrescarIndicador();
  },
  ver: async function (id) {
    let r;
    try { r = await api('/api/vehicle-checks/' + id); } catch (e) { toast(e.message); return; }
    this.detalleActual = r;
    let h = '<h3>' + esc(diaBonito(r.jornada)) + '</h3><div class="aj-hint" style="margin-bottom:8px">' + esc(r.conductor || '') + (r.vehiculo ? ' · ' + esc(r.vehiculo) : '') + ' · versión ' + r.version + '</div>' + this.htmlResumenDetalle(r);
    if (r.versiones && r.versiones.length > 1) {
      h += '<div class="aj-grupo">Historial de cambios</div><div class="tarjeta det">' + r.versiones.map((v) => '<div class="det-fila"><span>v' + v.version + ' · ' + esc(String(v.cambiado_en || '').slice(0, 16).replace('T', ' ')) + '</span><b>' + esc(v.cambiado_por || '') + (v.motivo ? ' — ' + esc(v.motivo) : '') + '</b></div>').join('') + '</div>';
    }
    if (r.fotos && r.fotos.length) h += '<div class="aj-grupo">Fotos</div><div class="rev-fotos" id="revFotosDet"><div class="aj-hint">Cargando…</div></div>';
    h += '<div class="fila-botones" style="margin-top:12px">' + (this.esDueno() ? '<button class="btn-linea" onclick="Revision.corregirDesdeHistorial()">Corregir</button>' : '') + '<button class="btn-linea" onclick="Hoja.cerrar()">Cerrar</button></div>';
    Hoja.abrir(h);
    if (r.fotos && r.fotos.length) this.cargarFotos(r);
  },
  cargarFotos: async function (r) {
    const cont = $('revFotosDet'); if (!cont) return;
    const out = [];
    for (const f of r.fotos) {
      try {
        const res = await fetch(BACKEND + '/api/vehicle-checks/' + r.id + '/photos/' + f.id, { headers: { Authorization: 'Bearer ' + getToken() } });
        if (res.ok) out.push('<div class="rev-foto"><img alt="Foto de la revisión" src="' + URL.createObjectURL(await res.blob()) + '"></div>');
      } catch (e) {}
    }
    cont.innerHTML = out.length ? out.join('') : '<div class="aj-hint">No se pudieron cargar las fotos.</div>';
  },
  corregirDesdeHistorial: function () {
    const r = this.detalleActual; if (!r) return;
    Hoja.cerrar();
    this.modo = 'conductor'; this.jornada = r.jornada;
    this.estado = { jornada: r.jornada, existe: true, revision: r, puedeCorregir: true, fotosActivas: false, vehiculo: r.vehiculo };
    this.form = this.formDesdeDetalle(r); this.editando = { id: r.id, version: r.version }; this.abiertas = {};
    this.pintarConductor();
  },
  exportarCsv: async function () {
    try {
      const desde = sumarDias(hoyYmd(), -this.filtro.dias);
      const res = await fetch(BACKEND + '/api/vehicle-checks/export.csv?from=' + desde, { headers: { Authorization: 'Bearer ' + getToken() } });
      if (!res.ok) throw new Error('No se pudo exportar');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a'); a.href = url; a.download = 'revisiones-vehiculo.csv';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) { toast(e.message || 'No se pudo exportar'); }
  },

  // ── Ajuste de fotos (Ajustes, solo propietario). Apagado por defecto ──
  cargarAjusteFotos: async function () {
    const c = $('ajRevFotos'); if (!c) return;
    try { const s = await api('/api/vehicle-checks/settings'); this.ajusteFotos = !!s.fotosActivas; c.checked = this.ajusteFotos; } catch (e) {}
  },
  guardarAjusteFotos: async function (on) {
    try { await api('/api/vehicle-checks/settings', { method: 'PUT', body: { fotosActivas: !!on } }); this.ajusteFotos = !!on; toast(on ? 'Fotos activadas' : 'Fotos desactivadas'); }
    catch (e) { toast(e.message); const c = $('ajRevFotos'); if (c) c.checked = this.ajusteFotos; }
  },
};

// Reintentos al recuperar la red o volver a la app (listeners propios; no hay polling).
function registrarCicloRevision() {
  if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('online', function () { Revision.alVolver(); });
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') Revision.alVolver(); });
  }
}
// </revision-ui>

// ── Ciclo de vida / red (FASE 6) ──────────────────────────────
// Reconexión de WebSocket, vuelta online y app volviéndose visible terminan en
// UNA sola vía: Avis.sincronizar (que deduplica con el seen-set y agrupa señales
// cercanas). No hay polling ni un segundo sistema de sincronización. Mientras el
// dispositivo esté offline no se consulta; al volver 'online' se reintenta.
function registrarCicloDeVida() {
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('online', function () { Avis.sincronizar('online'); });
  }
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') Avis.sincronizar('visible');
    });
  }
}

// ── Arranque ──────────────────────────────────────────────────
AvisosUI.init();          // escucha kp:aviso ANTES de que Auth.init pueda auto-arrancar sesión
Push.escuchar();          // toques en notificaciones con la app abierta
registrarCicloDeVida();   // listeners de online/visibilidad (la reconexión WS la dispara Vivo)
registrarCicloRevision(); // reintento de la cola de la revisión del vehículo al volver la red
Auth.init();
