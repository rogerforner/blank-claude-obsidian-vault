#!/usr/bin/env node
// privacidad/filtro.mjs: capa 2 de privacidad. Hooks de Claude Code que seudonimizan lo que llega al modelo con el mismo mapa y
// los mismos marcadores que sistema/seudonimizar.mjs (el mismo dato da siempre el mismo marcador). Node puro, sin Python. Eventos (hook.mjs):
//   post      PostToolUse (todas las herramientas): sustituye en la salida y la devuelve con su forma (updatedToolOutput)
//   prompt    UserPromptSubmit: bloquea un mensaje con un identificador critico real y dice que marcador usar
//   pre       PreToolUse (Edit|Write|Bash|Monitor|mcp__.*): todo marcador tiene que existir en el mapa; rehidrata
//             solo cuando el destino es la bandeja del Archivo (salida autorizada)
//   pantalla  MessageDisplay: rehidrata solo en pantalla (lo guardado y lo que ve el modelo no cambian)
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { RAIZ, bateria, afirma, tmp, limpiaTmp, ejecuta } from '../lib.mjs';
import { abrirMapa, leeConfig, raizArchivo, dentroDe, codigoPara, ESQUEMA_MAPA, RUTA_MAPA, BANDEJA, dni, dniMalo, nie, ibanES, tarjeta, nss, casosDni, dniNormal } from '../seudonimo/comun.mjs';

const AQUI = fileURLToPath(import.meta.url);
const HOOK = path.join(path.dirname(AQUI), 'hook.mjs');
const AYUDA = 'Uso: node sistema/privacidad/filtro.mjs [--canario] [--medir] [--prueba [--rojo]] [--ayuda]\n'
  + '  Sin opciones: lee texto por stdin y lo escribe seudonimizado por stdout (crea en el mapa los marcadores que falten).\n'
  + '  Hooks (los llama sistema/privacidad/hook.mjs <evento>, que falla cerrado si este fichero no carga; sin nada que cambiar no escribe nada):\n'
  + '    post      PostToolUse, matcher "*": sustituye en la salida de cualquier herramienta (mcp__* incluidas) y la devuelve\n'
  + '              con la misma forma en updatedToolOutput\n'
  + '    prompt    UserPromptSubmit: si el mensaje lleva un DNI/NIE, IBAN, tarjeta, NSS o CIP real, lo bloquea y dice que marcador usar\n'
  + '    pre       PreToolUse, matcher "Edit|Write|Bash|Monitor|mcp__.*": deniega si un marcador no existe en el mapa; rehidrata\n'
  + '              (marcador -> dato real) solo si Write/Edit escriben en "' + BANDEJA + '" del Archivo. sistema/ queda exento.\n'
  + '    pantalla  MessageDisplay: rehidrata los marcadores solo en pantalla\n'
  + '  Reconoce, con los patrones de sistema/seudonimo/motor.py: DNI/NIE (letra mod 23; tambien sin el cero inicial, con ceros de mas o partidos por OCR), IBAN (mod 97), tarjeta (Luhn y BIN), NSS (mod 97,\n'
  + '  con separadores o contexto), CIP CatSalut (4 letras y 10 cifras) y CIP-SNS (con contexto), polizas (patrones "polizas" de\n'
  + '  ~/.local/share/vg-ia/config.json) y todo dato real que ya este en el mapa (~/.local/share/vg-ia/mapa.db).\n'
  + '  Nombres, telefonos, correos y direcciones nuevos: con el motor residente (sistema/seudonimo/servicio.mjs), solo en el alcance de\n'
  + '  "ner" de config.json (por defecto, el correo de Gmail y Microsoft 365 y el Read de documentos .txt, .eml, .csv, .html...;\n'
  + '  nunca codigo ni Bash). En ese alcance, si el servicio no responde, la salida se retiene (fallo cerrado).\n'
  + '  --canario   comprueba en memoria (sin tocar el mapa) que el filtro sustituye un IBAN y un DNI sinteticos; sale 1 si no\n'
  + '  --medir     latencia por llamada del hook post (proceso nuevo, como lo lanza Claude Code) con un mapa temporal\n'
  + '  --prueba [--rojo] | --ayuda.  Salida: 0 bien; 1 fallo; 2 error de uso.';

// ---------- reconocedores (los de motor.py, en JavaScript) ----------
const W = '\\p{L}\\p{N}_';
const B = '(?<![' + W + '@./-])';
const E = '(?![' + W + '@-]|[.,][' + W + '])';
const LETRAS = 'TRWAGMYFPDXBNJZSQVHLCKE';
const PRIORIDAD = { IBAN: 1, TARJ: 2, DNI: 3, NSS: 4, CIP: 5, PAS: 6, POL: 7, EMAIL: 8, DIR: 9, TEL: 10, PER: 11 };
const CRITICOS = new Set(['DNI', 'IBAN', 'TARJ', 'NSS', 'CIP']);

export const dniValido = (s) => dniNormal(s) !== null;
export function ibanValido(s) {
  s = s.replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s) || (s.startsWith('ES') && s.length !== 24)) return false;
  return BigInt((s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55))) % 97n === 1n;
}
export function luhn(s) {
  const d = s.replace(/\D/g, '').split('').map(Number);
  if (d.length < 13 || d.length > 19) return false;
  let t = 0;
  d.reverse().forEach((x, i) => { if (i % 2) { x *= 2; if (x > 9) x -= 9; } t += x; });
  return t % 10 === 0;
}
const iin = (s) => { const d = s.replace(/\D/g, ''); return '3456'.includes(d[0]) || (+d.slice(0, 4) >= 2221 && +d.slice(0, 4) <= 2720); };
export function nssValido(s) {
  const d = s.replace(/\D/g, '');
  if (d.length !== 12) return false;
  const a = Number(d.slice(0, 2)), b = Number(d.slice(2, 10)), c = Number(d.slice(10));
  const n = b < 10000000 ? b + a * 10000000 : Number(d.slice(0, 10));
  return n % 97 === c;
}
const ctxAntes = (re, ventana = 60) => (t, i) => re.test(t.slice(Math.max(0, i - ventana), i));
const CTX_NSS = ctxAntes(/(seguridad social|afiliaci|\bNSS\b|\bNAF\b|\bN\.?A\.?F\.?)/i);
const digitos = (v) => (v.match(/\d/g) || []).length;

const RECONOCEDORES = [
  ['DNI', new RegExp(B + '(\\d{2}\\.?\\d{3}\\.?\\d{3}[\\s-]?[A-Za-z])' + E, 'gdu'), (v) => dniValido(v)],
  ['DNI', new RegExp(B + '([XYZxyz][\\s-]?\\d{7}[\\s-]?[A-Za-z])' + E, 'gdu'), (v) => dniValido(v)],
  // DNI/NIE sin cero, con ceros de mas, partidos o con O/I de OCR: busqueda solapada (lookahead), el tramo en el grupo 1
  ['DNI', new RegExp(B + '(?=((?:[XYZ][ \\t\\u00a0.\\-]{0,3})?\\d(?:[ \\t\\u00a0.\\-]{0,3}[0-9OoIl|]){5,9}[ \\t\\u00a0.\\-]{0,3}[A-Za-z])' + E + ')', 'gdu'), (v) => dniValido(v)],
  ['IBAN', new RegExp(B + '([A-Z]{2}\\d{2}(?:[ -]?[A-Z0-9]{4}){2,7}(?:[ -]?[A-Z0-9]{1,4})?)' + E, 'gdu'), null],
  ['TARJ', new RegExp(B + '((?:\\d{4}[ -]?){3}\\d{1,7}|\\d{13,19})' + E, 'gdu'), (v) => luhn(v) && iin(v)],
  ['NSS', new RegExp(B + '(\\d{2}[ /-]?\\d{8}[ /-]?\\d{2})' + E, 'gdu'), (v, t, i) => nssValido(v) && (/[ /-]/.test(v) || CTX_NSS(t, i))],
  ['CIP', new RegExp('(?i:\\b(?:CIP(?:-SNS)?|tarjeta sanitaria|TSI|NUHSA|CIPA|c[oó]digo de identificaci[oó]n personal)\\b[^\\S\\n]*(?:n[º°o.]*|n[uú]m(?:ero|\\.)?|de|:|-|\\s)*)'
    + '([A-Z0-9](?:[A-Z0-9]|[ -](?=[A-Z0-9])){7,19})' + E, 'gdu'), (v) => digitos(v) >= 4],
  ['CIP', new RegExp(B + '([A-Z]{4}[ ]?\\d[ ]?\\d{6}[ ]?\\d{2,3})' + E, 'gdu'), null],
];

// Patrones de poliza de config.json (escritos para Python): (?P<n>...) -> (?<n>...), (?i) inicial -> bandera i.
export function compilaPolizas(lista) {
  const out = [], malos = [];
  for (const p of lista || []) {
    let s = String(p).replace(/\(\?P</g, '(?<').replace(/\(\?P=(\w+)\)/g, '\\k<$1>');
    let fl = 'gd';
    const m = /^\(\?([aiLmsux]+)\)/.exec(s);
    if (m) { s = s.slice(m[0].length); if (m[1].includes('i')) fl += 'i'; if (m[1].includes('m')) fl += 'm'; if (m[1].includes('s')) fl += 's'; }
    let re = null;
    for (const f of [fl + 'u', fl]) { try { re = new RegExp(s, f); break; } catch { /* siguiente */ } }
    if (!re) { malos.push(p); continue; }
    const grupos = new RegExp(re.source + '|').exec('').length - 1;
    out.push({ re, grupo: grupos >= 1 ? 1 : 0 });
  }
  return { polizas: out, malos };
}

// ---------- marcadores ----------
// Los de codigoPara: [DNI-1], [IBAN-1~2 ···1332], [DIR-1 Poblacion], [A. Q. B.], [A. Q. B.-2~2].
export const RE_MARCADOR = /\[(?:(?:DNI|CIP|NSS|PAS|IBAN|TARJ|POL|TEL|EMAIL|DIR)-\d+(?:~\d+)?(?: [^\[\]\n]{1,80})?|\p{Lu}\.(?: \p{Lu}\.){0,3}(?:-\d+)?(?:~\d+)?)\]/gu;
const PARTICULAS = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'i', 'da', 'das', 'do', 'dos', 'van', 'von', 'di', 'le', 'el', 'dels']);
// Productos, servicios y términos técnicos que el NER confunde con personas. Si alguno entra en el mapa como PER,
// no se sustituye (ni lo ya guardado ni lo que detecte el servicio). Se amplía con "conservar" de config.json.
export const NO_SON_PERSONAS = ['claude code', 'claude', 'claude desktop', 'home assistant', 'matter server', 'playwright cli', 'primary key', 'is null', 'is not null', 'not null', 'zigbee2mqtt', 'herdr', 'proxmox', 'mosquitto', 'homebridge', 'alarmo', 'raiz del archivo', 'claude fable', 'fable', 'claude opus', 'claude sonnet', 'claude haiku', 'claude approvals'];
export const noPersona = (s, cfg) => { const k = String(s).toLowerCase().replace(/\s+/g, ' ').trim(); return NO_SON_PERSONAS.includes(k) || ((cfg && cfg.conservar) || []).some((c) => String(c).toLowerCase().trim() === k); };
const escapa = (s) => s.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
const claveTexto = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();

// ---------- contexto de una llamada: mapa, conocidos y polizas ----------
export function prepara({ db = undefined, soloCriticos = false } = {}) {
  let mapa = db;
  if (mapa === undefined) mapa = fs.existsSync(RUTA_MAPA) ? abrirMapa({ crear: true }) : null;
  const cfg = soloCriticos ? { polizas: [] } : leeConfig();
  const { polizas, malos } = compilaPolizas(cfg.polizas);
  let conocidos = null;
  const tipoDe = new Map();
  if (mapa && !soloCriticos) {
    const filas = mapa.prepare('SELECT c.real AS real, i.tipo AS tipo FROM codigos c JOIN identidades i ON i.id = c.identidad').all();
    const alts = [];
    for (const { real, tipo } of filas) {
      const r = real.trim();
      if (tipo === 'PER' ? r.split(/\s+/).filter((w) => !PARTICULAS.has(w.toLowerCase())).length < 2 : r.length < 5) continue;
      if (tipo === 'PER' && noPersona(r, cfg)) continue;
      const k = claveTexto(r);
      if (tipoDe.has(k)) continue;
      tipoDe.set(k, tipo);
      alts.push(r);
    }
    alts.sort((a, b) => b.length - a.length);
    if (alts.length) conocidos = new RegExp('(?<![' + W + '])(?:' + alts.map((a) => a.split(/\s+/).map(escapa).join('\\s+')).join('|') + ')(?![' + W + '])', 'giu');
  }
  return {
    db: mapa, propio: db === undefined, polizas, malos, conocidos, tipoDe, soloCriticos,
    abre() { if (!this.db) { this.db = abrirMapa({ crear: true }); this.propio = true; } return this.db; },
    cierra() { if (this.db && this.propio) this.db.close(); this.db = null; },
  };
}

// Tramos {ini, fin, tipo} del texto, sin solapes (gana la prioridad de motor.py; a igualdad, el mas largo).
export function detecta(texto, cx) {
  const cand = [];
  for (const [tipo, re, ok] of RECONOCEDORES) {
    re.lastIndex = 0;
    for (const m of texto.matchAll(re)) {
      let [ini, fin] = m.indices[1];
      let v = texto.slice(ini, fin);
      if (tipo === 'IBAN') {
        while (v && !ibanValido(v)) { const k = Math.max(v.lastIndexOf(' '), v.lastIndexOf('-')); if (k <= 14) { v = ''; break; } v = v.slice(0, k); }
        if (!v) continue;
        fin = ini + v.length;
      } else if (ok && !ok(v, texto, ini)) continue;
      cand.push({ ini, fin, tipo, p: PRIORIDAD[tipo] });
    }
  }
  if (!cx.soloCriticos) {
    for (const { re, grupo } of cx.polizas) {
      re.lastIndex = 0;
      for (const m of texto.matchAll(re)) {
        const ix = m.indices[grupo];
        if (ix && ix[1] > ix[0]) cand.push({ ini: ix[0], fin: ix[1], tipo: 'POL', p: PRIORIDAD.POL });
      }
    }
    if (cx.conocidos) {
      cx.conocidos.lastIndex = 0;
      for (const m of texto.matchAll(cx.conocidos)) {
        const tipo = cx.tipoDe.get(claveTexto(m[0]));
        if (tipo) cand.push({ ini: m.index, fin: m.index + m[0].length, tipo, p: PRIORIDAD[tipo] - 0.5 });
      }
    }
  }
  if (!cand.length) return [];
  const marcas = [...texto.matchAll(RE_MARCADOR)].map((m) => [m.index, m.index + m[0].length]);
  cand.sort((a, b) => a.p - b.p || (b.fin - b.ini) - (a.fin - a.ini) || a.ini - b.ini);
  const elegidos = [];
  for (const s of cand) {
    if (marcas.some(([a, b]) => s.ini < b && a < s.fin)) continue;
    if (elegidos.some((e) => s.ini < e.fin && e.ini < s.fin)) continue;
    elegidos.push(s);
  }
  return elegidos.sort((a, b) => a.ini - b.ini);
}

// Sustituye los tramos por sus marcadores (los crea en el mapa si hace falta). Devuelve { salida, n, tramos }.
export function filtrar(texto, cx, extra = null) {
  const tramos = extra && extra.length ? fusiona(texto, detecta(texto, cx), extra) : detecta(texto, cx);
  if (!tramos.length) return { salida: texto, n: 0, tramos };
  const db = cx.abre();
  let salida = '', pos = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const s of tramos) {
      s.codigo = codigoPara(db, s.tipo, texto.slice(s.ini, s.fin), s.poblacion).codigo;
      salida += texto.slice(pos, s.ini) + s.codigo;
      pos = s.fin;
    }
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch { /* nada */ } throw e; }
  return { salida: salida + texto.slice(pos), n: tramos.length, tramos };
}

// ---------- nombres nuevos: motor residente (sistema/seudonimo/servicio.py) ----------
// Los tramos del servicio vienen en UTF-16 (los de JavaScript). Ganan los de detecta (identificadores con control y lo ya conocido).
export function fusiona(texto, tramos, extra) {
  const out = [...tramos];
  for (const s of extra) {
    if (!(s.tipo in PRIORIDAD)) continue;
    if (texto.slice(s.ini, s.fin) !== s.valor) throw new Error('el servicio de nombres ha devuelto tramos que no cuadran con el texto');
    if (out.some((t) => s.ini < t.fin && t.ini < s.fin)) continue;
    out.push({ ini: s.ini, fin: s.fin, tipo: s.tipo, ...(s.poblacion ? { poblacion: s.poblacion } : {}) });
  }
  return out.sort((a, b) => a.ini - b.ini);
}
export const NER_HERRAMIENTAS = ['^mcp__claude_ai_Gmail__', '^mcp__claude_ai_Microsoft_365__'];
export const NER_EXTENSIONES = ['.txt', '.text', '.eml', '.emlx', '.mbox', '.csv', '.tsv', '.rtf', '.html', '.htm', '.vcf', '.ics'];
// Salida de un navegador (playwright-cli snapshot/eval): nombres de terceros en mayusculas que el mapa no conoce (#181).
export const pareceNavegador = (s) => /\[ref=e\d+\]/.test(s);
export const socketNer = () => process.env.VG_PRESIDIO_SOCK || path.join(os.homedir(), '.local', 'share', 'vg-ia', 'presidio.sock');
// En el alcance: herramientas de "ner.herramientas" (expresiones) y Read de ficheros con extension de "ner.extensiones". "ner.activo": false lo apaga.
export function alcanceNer(e, cfg) {
  const n = (cfg && cfg.ner) || {};
  if (n.activo === false) return false;
  const tool = String(e.tool_name || '');
  if ((n.herramientas || NER_HERRAMIENTAS).some((r) => new RegExp(r).test(tool))) return true;
  if (tool === 'Bash' && /playwright-cli/.test(String((e.tool_input || {}).command || ''))) return true;
  if (tool === 'Read') return (n.extensiones || NER_EXTENSIONES).includes(path.extname(String((e.tool_input || {}).file_path || '')).toLowerCase());
  return false;
}
export function pideNer(peticion, ms = 12000) {
  return new Promise((ok, ko) => {
    const c = net.connect(socketNer());
    let s = '';
    const t = setTimeout(() => { c.destroy(); ko(new Error('el servicio de nombres no responde en ' + ms + ' ms')); }, ms);
    c.on('connect', () => c.end(JSON.stringify(peticion)));
    c.on('data', (d) => { s += d; });
    c.on('end', () => { clearTimeout(t); try { const j = JSON.parse(s); if (j.error) ko(new Error('el servicio de nombres falla: ' + j.error)); else ok(j); } catch { ko(new Error('el servicio de nombres responde algo que no es JSON')); } });
    c.on('error', (e) => { clearTimeout(t); ko(new Error('el servicio de nombres no esta en marcha (' + e.code + '): node sistema/seudonimo/servicio.mjs --estado')); });
  });
}

// Recorre un valor JSON y aplica f a cada cadena; devuelve [nuevo, cambiado]. No toca datos binarios (base64).
const pareceBinario = (k, s) => k === 'base64' || (s.length > 512 && /^[A-Za-z0-9+/=_-]+$/.test(s));
export function recorre(v, f, k = '') {
  if (typeof v === 'string') { if (pareceBinario(k, v)) return [v, false]; const r = f(v, k); return [r, r !== v]; }
  if (Array.isArray(v)) { let c = false; const o = v.map((x) => { const [y, d] = recorre(x, f, k); c ||= d; return y; }); return [c ? o : v, c]; }
  if (v && typeof v === 'object') {
    let c = false; const o = {};
    for (const [kk, x] of Object.entries(v)) { const [y, d] = recorre(x, f, kk); c ||= d; o[kk] = y; }
    return [c ? o : v, c];
  }
  return [v, false];
}
const cadenas = (v, out = []) => { recorre(v, (s) => { out.push(s); return s; }); return out; };

// ---------- hooks ----------
export async function hookPost(e) {
  enBandeja600(e);
  const cfg = leeConfig();
  let extra = null;
  if (alcanceNer(e, cfg)) {
    extra = new Map();
    // un solo presupuesto para todas las cadenas, por debajo de los 15 s del hook: si se agota, se retiene (fallo cerrado)
    const limite = Date.now() + 12000;
    for (const s of new Set(cadenas(e.tool_response))) {
      if (s.trim().length < 3) continue;
      const queda = limite - Date.now();
      if (queda < 200) throw new Error('el servicio de nombres no ha terminado a tiempo');
      extra.set(s, (await pideNer({ op: 'analiza', texto: s, personas: [], polizas: cfg.polizas, conservar: cfg.conservar }, queda)).spans.filter((x) => !(x.tipo === 'PER' && noPersona(x.valor, cfg))));
    }
  }
  const cx = prepara();
  try {
    const [nuevo, cambiado] = recorre(e.tool_response, (s) => filtrar(s, cx, extra && extra.get(s)).salida);
    return cambiado ? { hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: nuevo } } : null;
  } finally { cx.cierra(); }
}

const cola = (v) => '…' + v.replace(/[^A-Za-z0-9]/g, '').slice(-3);
// Con el mod de privacidad instalado y activo, el prompt ya sale reescrito: no se bloquea. Sin el mod, se bloquea.
export function modActivo() {
  if (process.env.VG_MOD_ACTIVO) return process.env.VG_MOD_ACTIVO === '1'; // pruebas
  try {
    const s = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'settings.json'), 'utf8'));
    const enlace = path.join(os.homedir(), '.local', 'share', 'vg-ia', 'lote.mjs');
    return (s.enabledPlugins || {})['mod-privacidad@local'] === true && fs.existsSync(enlace);
  } catch { return false; }
}
export function hookPrompt(e) {
  if (modActivo()) return null;
  const texto = String(e.prompt || '');
  const cx = prepara({ db: null, soloCriticos: true });
  const tramos = detecta(texto, cx).filter((s) => CRITICOS.has(s.tipo));
  if (!tramos.length) return null;
  cx.db = abrirMapa({ crear: true }); cx.propio = true;
  try {
    const r = filtrar(texto, cx);
    const lista = [...new Map(r.tramos.map((s) => [s.codigo, s.tipo + ' ' + cola(texto.slice(s.ini, s.fin)) + ' -> ' + s.codigo])).values()];
    return { decision: 'block', reason: 'Mensaje retenido: lleva ' + (lista.length > 1 ? lista.length + ' identificadores reales' : 'un identificador real')
      + ' que no debe llegar a la IA. Vuelve a escribirlo con el marcador en su lugar (copialo tal cual): ' + lista.join('; ') + '.' };
  } finally { cx.cierra(); }
}

const RUTAS = ['file_path', 'notebook_path', 'path'];
// Lo rehidratado en la bandeja queda con permisos 600, como lo deja reidentificar.mjs.
function enBandeja600(e) {
  const f = ['Write', 'Edit', 'MultiEdit'].includes(e.tool_name) && rutaDestino(e);
  if (f && fs.existsSync(f) && dentroDe(f, path.join(raizArchivo(), BANDEJA))) fs.chmodSync(f, 0o600);
}
function rutaDestino(e) { const ti = e.tool_input || {}; const r = ti.file_path || ti.notebook_path; return typeof r === 'string' && r ? path.resolve(e.cwd || process.cwd(), r) : null; }
export function hookPre(e) {
  const destino = rutaDestino(e);
  if (destino && dentroDe(destino, path.join(RAIZ, 'sistema'))) return null; // el codigo del seudonimizador lleva marcadores de ejemplo
  const marcas = [...new Set(cadenas(e.tool_input).flatMap((s) => s.match(RE_MARCADOR) || []))];
  if (!marcas.length) return null;
  const db = fs.existsSync(RUTA_MAPA) ? abrirMapa() : null;
  try {
    const q = db && db.prepare('SELECT real FROM codigos WHERE codigo = ?');
    const reales = new Map();
    const faltan = marcas.filter((m) => { const r = q && q.get(m); if (r) reales.set(m, r.real); return !r; });
    if (faltan.length) {
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny',
        permissionDecisionReason: 'Marcador' + (faltan.length > 1 ? 'es' : '') + ' que no existe' + (faltan.length > 1 ? 'n' : '') + ' en el mapa: ' + faltan.slice(0, 10).join(' ')
          + '. Los marcadores son datos reales sustituidos: copialos literalmente de lo que has leido; no los inventes ni los reconstruyas.' } };
    }
    const bandeja = path.join(raizArchivo(), BANDEJA);
    if (!destino || !['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(e.tool_name) || !dentroDe(destino, bandeja) || dentroDe(bandeja, RAIZ)) return null;
    const [nuevo] = recorre(e.tool_input, (s, k) => (RUTAS.includes(k) ? s : s.replace(RE_MARCADOR, (m) => reales.get(m) ?? m)));
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: nuevo } };
  } finally { if (db) db.close(); }
}

// Solo en una pantalla de verdad: con claude -p o el SDK (CLAUDE_CODE_ENTRYPOINT sdk-*) lo "mostrado" es la salida que lee otro
// programa (medido: el texto rehidratado sale en stream-json), asi que ahi no se rehidrata.
export function hookPantalla(e) {
  const delta = String(e.delta || '');
  if (/^sdk/.test(process.env.CLAUDE_CODE_ENTRYPOINT || '') || !delta.match(RE_MARCADOR) || !fs.existsSync(RUTA_MAPA)) return null;
  const db = abrirMapa();
  try {
    const q = db.prepare('SELECT real FROM codigos WHERE codigo = ?');
    const out = delta.replace(RE_MARCADOR, (m) => { const r = q.get(m); return r ? r.real : m; });
    return out === delta ? null : { hookSpecificOutput: { hookEventName: 'MessageDisplay', displayContent: out } };
  } finally { db.close(); }
}

// ---------- canario (SessionStart): en memoria, sin tocar el mapa ----------
export function canario(dirProyecto) {
  const t0 = performance.now();
  try {
    const db = new DatabaseSync(':memory:');
    db.exec(ESQUEMA_MAPA);
    const iban = ibanES('21000418450200051332'), d = dni(31415926);
    const cx = prepara({ db });
    const r = filtrar('Cuenta ' + iban + ' y DNI ' + d + '.', cx);
    db.close();
    if (r.salida !== 'Cuenta [IBAN-1 ···1332] y DNI [DNI-1].') return { ok: false, motivo: 'no sustituye un IBAN y un DNI sinteticos' };
    if (cx.malos.length) return { ok: false, motivo: cx.malos.length + ' patrones de poliza de config.json no compilan' };
    if (dirProyecto) {
      const f = path.join(dirProyecto, '.claude', 'settings.json');
      const h = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).hooks || {} : {};
      const falta = ['PostToolUse', 'PreToolUse', 'UserPromptSubmit'].filter((ev) => !JSON.stringify(h[ev] || '').includes('privacidad/hook.mjs'));
      if (falta.length) return { ok: false, motivo: 'faltan hooks en .claude/settings.json: ' + falta.join(', ') };
    }
    const n = (leeConfig().ner || {});
    // ping de verdad (un socket huerfano existe pero no responde): proceso aparte con tiempo maximo, porque el canario es sincrono
    if (n.activo !== false) {
      const ping = spawnSync(process.execPath, ['-e', "const c=require('net').connect(process.argv[1]);let s='';c.on('connect',()=>c.end('{\"op\":\"ping\"}'));c.on('data',d=>s+=d);c.on('end',()=>process.stdout.write(s));c.on('error',()=>{})", socketNer()], { encoding: 'utf8', timeout: 3000 });
      if (!/"ok":\s*true/.test(ping.stdout || '')) return { ok: false, motivo: 'el servicio de nombres no responde (node sistema/seudonimo/servicio.mjs --estado)' };
    }
    return { ok: true, ms: Math.round(performance.now() - t0) };
  } catch (e) { return { ok: false, motivo: String(e && e.message || e).slice(0, 120) }; }
}

// ---------- medida ----------
function medir() {
  const d = tmp();
  const env = { VG_MAPA: path.join(d, 'mapa.db'), VG_SEUDO_CONFIG: path.join(d, 'config.json') };
  fs.writeFileSync(env.VG_SEUDO_CONFIG, JSON.stringify({ polizas: ['QX-\\d{6}'] }));
  const texto = ('Linea de log normal con importes 1.234,56 y fechas 2026-12-01.\n').repeat(150) + 'DNI ' + dni(31415926) + ', IBAN ' + ibanES('21000418450200051332') + '\n';
  const entrada = JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: 'x.md' }, tool_response: { type: 'text', file: { filePath: 'x.md', content: texto, numLines: 151, startLine: 1, totalLines: 151 } } });
  const vacia = JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: { stdout: 'a\nb\n', stderr: '', interrupted: false } });
  const mide = (inp) => {
    const ts = [];
    for (let i = 0; i < 15; i++) { const t = performance.now(); spawnSync(process.execPath, [HOOK, 'post'], { input: inp, env: { ...process.env, ...env } }); ts.push(performance.now() - t); }
    ts.sort((a, b) => a - b);
    return 'mediana ' + ts[7].toFixed(1) + ' ms, max ' + ts[14].toFixed(1) + ' ms';
  };
  const nodo = (() => { const ts = []; for (let i = 0; i < 15; i++) { const t = performance.now(); spawnSync(process.execPath, ['-e', '0']); ts.push(performance.now() - t); } ts.sort((a, b) => a - b); return ts[7].toFixed(1); })();
  console.log('arranque de node vacio: mediana ' + nodo + ' ms');
  console.log('hook post, salida sin datos (Bash): ' + mide(vacia));
  console.log('hook post, Read de ' + Math.round(texto.length / 1024) + ' KB con DNI e IBAN: ' + mide(entrada));
  limpiaTmp(d);
}

// ---------- pruebas (solo datos sinteticos) ----------
async function prueba(rojo) {
  const mods = { anon: await import('../seudonimizar.mjs') };
  const d = tmp();
  const ARCH = path.join(d, 'Archivo');
  fs.mkdirSync(path.join(ARCH, BANDEJA), { recursive: true });
  fs.mkdirSync(path.join(d, 'vault', 'sistema'), { recursive: true });
  const SOCK = path.join(d, 'ner.sock');
  const env = { VG_MAPA: path.join(d, 'local', 'mapa.db'), VG_SEUDO_CONFIG: path.join(d, 'config.json'), VG_RAIZ: path.join(d, 'vault'), VG_PRESIDIO_SOCK: SOCK, VG_MOD_ACTIVO: '0' };
  fs.writeFileSync(env.VG_SEUDO_CONFIG, JSON.stringify({ polizas: ['QX-\\d{6}', '(?i)ref\\.? (?P<n>ZZ\\d{5})'], archivo: ARCH }));
  // servicio de nombres simulado, en otro proceso (las llamadas al hook son sincronas): marca "Marta Ribas Puig" y cuenta las peticiones
  const SIM = path.join(d, 'sim.mjs'), CUENTA = path.join(d, 'sim.cuenta');
  fs.writeFileSync(SIM, "import net from 'node:net'; import fs from 'node:fs'; const [sock, cuenta, modo] = process.argv.slice(2); let n = 0;\n"
    + "net.createServer((c) => { let s = ''; c.on('data', (x) => { s += x; }); c.on('end', () => { const j = JSON.parse(s); fs.writeFileSync(cuenta, String(++n));\n"
    + "  const spans = []; const re = /Marta Ribas Puig|Nerea Ullot Pascual|Joan Mas Coll/g; let m; while ((m = re.exec(j.texto || ''))) spans.push({ ini: m.index + (modo === 'mal' ? 1 : 0), fin: m.index + m[0].length, tipo: 'PER', valor: m[0] });\n"
    + "  c.end(JSON.stringify(j.op === 'ping' ? { ok: true } : { spans, modelo: 'sim' })); }); }).listen(sock, () => console.log('listo'));\n");
  const simula = async (modo = '') => { const p = spawn(process.execPath, [SIM, SOCK, CUENTA, modo], { stdio: ['ignore', 'pipe', 'inherit'] }); await new Promise((ok) => p.stdout.once('data', ok)); return p; };
  const para = async (p) => { p.kill(); await new Promise((ok) => p.once('exit', ok)); try { fs.unlinkSync(SOCK); } catch { /* ya no esta */ } };
  const cuenta = () => (fs.existsSync(CUENTA) ? Number(fs.readFileSync(CUENTA, 'utf8')) : 0);
  const leer = (f, content) => ({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: path.join(d, f) }, tool_use_id: 't9',
    tool_response: { type: 'text', file: { filePath: path.join(d, f), content, numLines: 1, startLine: 1, totalLines: 1 } } });
  const hook = (ev, obj, extra = {}) => {
    const r = ejecuta(HOOK, [ev], { cwd: d, env: { CLAUDE_CODE_ENTRYPOINT: 'cli', ...env, ...extra }, input: JSON.stringify(obj) });
    let j = null; try { j = r.stdout.trim() ? JSON.parse(r.stdout) : null; } catch { /* no es JSON */ }
    return { ...r, j };
  };
  const s = { dni1: dni(31415926), dni2: dni(27182818), nie1: nie('Y', 2718281), malo: dniMalo(16180339), iban1: ibanES('21000418450200051332'),
    iban2: ibanES('00491500051234567892'), tarj: tarjeta('400000123456789'), nss: nss('08', '12345678') };
  const texto = 'Titular con DNI ' + s.dni1 + ' y NIE ' + s.nie1 + '. Cuenta ' + s.iban1 + ' (otra: ' + s.iban2.replace(/ /g, '') + ').\n'
    + 'Tarjeta ' + s.tarj + '. NSS ' + s.nss + '. Tarjeta sanitaria CIP: ABCD 1 234567 890. CIP-SNS BBBB123456789012.\n'
    + 'Referencia QX-778899 y ref. ZZ12345. El DNI ' + s.malo + ' esta mal. Importe 1.234,56 € el 15/03/2026; pedido 4000001234567890.\n';
  const reales = [s.dni1, s.nie1, s.iban1, s.iban2.replace(/ /g, ''), s.tarj, s.nss, 'ABCD 1 234567 890', 'BBBB123456789012', 'QX-778899', 'ZZ12345'];
  const lectura = (content) => ({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: path.join(d, 'x.md') }, tool_use_id: 't1',
    tool_response: { type: 'text', file: { filePath: path.join(d, 'x.md'), content, numLines: 3, startLine: 1, totalLines: 3 } } });
  let post;
  const casos = [
    ['sin nada que cambiar no escribe nada y no crea el mapa', () => {
      const r = hook('post', lectura('Hola. Importe 99,90 € y 350 kWh.\n'));
      afirma(r.code === 0 && r.stdout === '' && !fs.existsSync(env.VG_MAPA), r.out);
    }],
    ['post: cada reconocedor sustituye por su marcador y conserva lo demas', () => {
      post = hook('post', lectura(texto));
      const c = post.j && post.j.hookSpecificOutput.updatedToolOutput.file.content;
      const esperados = ['[DNI-1]', '[DNI-2]', '[IBAN-1 ···1332]', '[IBAN-2 ···7892]', '[TARJ-1 ···' + s.tarj.slice(-4) + ']', '[NSS-1]', '[CIP-1]', '[CIP-2]',
        '[POL-1 ···8899]', '[POL-2 ···2345]', s.malo, '1.234,56 €', '15/03/2026'];
      const faltan = esperados.filter((x) => !(c || '').includes(x));
      afirma(post.code === 0 && c && faltan.length === 0 && !reales.some((x) => c.includes(x)), 'faltan ' + faltan.join(' ') + ' | ' + post.out);
    }],
    ['post: respeta la forma de la salida (Read)', () => {
      const o = post.j.hookSpecificOutput;
      afirma(o.hookEventName === 'PostToolUse' && o.updatedToolOutput.type === 'text' && o.updatedToolOutput.file.numLines === 3
        && JSON.stringify(Object.keys(o.updatedToolOutput.file)) === JSON.stringify(['filePath', 'content', 'numLines', 'startLine', 'totalLines']), JSON.stringify(o).slice(0, 200));
    }],
    ['post: el mismo dato da el mismo marcador en otra llamada', () => {
      const r = hook('post', lectura('Repito ' + s.dni1 + ' y ' + s.iban1));
      afirma(r.j && r.j.hookSpecificOutput.updatedToolOutput.file.content === 'Repito [DNI-1] y [IBAN-1 ···1332]', r.out);
    }],
    ['post: herramienta MCP (lista de bloques) y Bash, misma forma', () => {
      const m = hook('post', { hook_event_name: 'PostToolUse', tool_name: 'mcp__x__leer', tool_input: {}, tool_response: [{ type: 'text', text: 'DNI ' + s.dni2 }] });
      const b = hook('post', { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'cat x' }, tool_response: { stdout: 'IBAN ' + s.iban1, stderr: '', interrupted: false } });
      afirma(JSON.stringify(m.j.hookSpecificOutput.updatedToolOutput) === JSON.stringify([{ type: 'text', text: 'DNI [DNI-3]' }])
        && b.j.hookSpecificOutput.updatedToolOutput.stdout === 'IBAN [IBAN-1 ···1332]' && b.j.hookSpecificOutput.updatedToolOutput.interrupted === false, m.out + b.out);
    }],
    ['post: no toca datos binarios (base64 de una imagen)', () => {
      const b64 = Buffer.from(('x' + s.dni1).repeat(80)).toString('base64');
      const r = hook('post', { hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: {}, tool_response: { type: 'image', file: { base64: b64, type: 'image/png' } } });
      afirma(r.code === 0 && r.stdout === '', r.out);
    }],
    ['alcance del servicio de nombres: Bash con playwright-cli si; Bash normal no', () => {
      afirma(alcanceNer({ tool_name: 'Bash', tool_input: { command: 'playwright-cli snapshot' } }, {}) && !alcanceNer({ tool_name: 'Bash', tool_input: { command: 'ls' } }, {}) && pareceNavegador('- cell "x" [ref=e12]') && !pareceNavegador('[ref]'), 'alcance');
    }],
    ['post: los nombres ya conocidos del mapa se sustituyen (otra grafia, ~2)', () => {
      const db = new DatabaseSync(env.VG_MAPA);
      codigoPara(db, 'PER', 'Anselmo Quirós Batet'); codigoPara(db, 'TEL', '612 345 678'); db.close();
      const r = hook('post', lectura('Firma ANSELMO  QUIRÓS BATET; llama al 612 345 678. Anselmo solo no.'));
      afirma(r.j && r.j.hookSpecificOutput.updatedToolOutput.file.content === 'Firma [A. Q. B.~2]; llama al [TEL-1]. Anselmo solo no.', r.out);
    }],
    ['mismo marcador que seudonimizar.mjs para el mismo dato (mismo mapa)', () => {
      const { sinteticos } = mods.anon;
      const sa = sinteticos();
      const env2 = { ...env, VG_MAPA: path.join(d, 'local2', 'mapa.db') };
      fs.writeFileSync(path.join(d, 'a.txt'), sa.a);
      const an = ejecuta(path.join(path.dirname(AQUI), '..', 'seudonimizar.mjs'), ['a.txt', '--salida', 'a.anon.md'], { cwd: d, env: env2 });
      const anonimo = fs.existsSync(path.join(d, 'a.anon.md')) ? fs.readFileSync(path.join(d, 'a.anon.md'), 'utf8') : '';
      const r = ejecuta(HOOK, ['post'], { cwd: d, env: env2, input: JSON.stringify(lectura(sa.a)) });
      const c = r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.updatedToolOutput.file.content : '';
      const codigos = [...new Set(anonimo.match(RE_MARCADOR) || [])];
      const faltan = codigos.filter((x) => !c.includes(x));
      afirma(an.code === 0 && codigos.length >= 10 && faltan.length === 0 && c === anonimo, 'faltan ' + faltan.join(' ') + ' | ' + an.out + ' | ' + c);
    }],
    ['el mapa queda con permisos 600', () => afirma((fs.statSync(env.VG_MAPA).mode & 0o777) === 0o600, 'permisos')],
    ['prompt: con un DNI real lo bloquea, dice el marcador y no repite el dato', () => {
      const r = hook('prompt', { hook_event_name: 'UserPromptSubmit', prompt: 'Revisa el ' + s.dni1 + ' y el IBAN ' + s.iban1 });
      afirma(r.j && r.j.decision === 'block' && /DNI …\d\d\w -> \[DNI-1\]/.test(r.j.reason) && r.j.reason.includes('[IBAN-1 ···1332]')
        && !r.j.reason.includes(s.dni1) && !r.j.reason.includes(s.iban1), r.out);
    }],
    ['prompt: sin identificadores criticos no escribe nada (los nombres no bloquean)', () => {
      const r = hook('prompt', { hook_event_name: 'UserPromptSubmit', prompt: 'Anselmo Quirós Batet pide revisar [DNI-1] y el pedido 1234.' });
      afirma(r.code === 0 && r.stdout === '', r.out);
    }],
    ['pre: marcador inventado -> deniega con motivo', () => {
      const r = hook('pre', { hook_event_name: 'PreToolUse', tool_name: 'Write', cwd: d, tool_input: { file_path: path.join(d, 'n.md'), content: 'Ver [DNI-9] y [DNI-1]' } });
      afirma(r.j && r.j.hookSpecificOutput.permissionDecision === 'deny' && /\[DNI-9\]/.test(r.j.hookSpecificOutput.permissionDecisionReason)
        && !/\[DNI-1\]/.test(r.j.hookSpecificOutput.permissionDecisionReason), r.out);
    }],
    ['pre: Bash y mcp__ tambien se validan', () => {
      const b = hook('pre', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo "[IBAN-7 ···0000]"' } });
      const m = hook('pre', { hook_event_name: 'PreToolUse', tool_name: 'mcp__x__enviar', tool_input: { cuerpo: { texto: '[Z. Z.]' } } });
      afirma(b.j && b.j.hookSpecificOutput.permissionDecision === 'deny' && m.j && m.j.hookSpecificOutput.permissionDecision === 'deny', b.out + m.out);
    }],
    ['pre: marcadores existentes fuera de la bandeja -> no rehidrata ni escribe nada', () => {
      const r = hook('pre', { hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: path.join(d, 'vault', 'n.md'), content: 'Ver [DNI-1] y [A. Q. B.~2]; [enlace] y [OK]' } });
      afirma(r.code === 0 && r.stdout === '', r.out);
    }],
    ['pre: Write a la bandeja del Archivo -> rehidrata (updatedInput) y no toca la ruta', () => {
      const f = path.join(ARCH, BANDEJA, 'carta [DNI-1].md');
      const r = hook('pre', { hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: f, content: 'DNI [DNI-1], cuenta [IBAN-1 ···1332].' } });
      const u = r.j && r.j.hookSpecificOutput.updatedInput;
      afirma(u && u.file_path === f && u.content === 'DNI ' + s.dni1 + ', cuenta ' + s.iban1 + '.' && !r.j.hookSpecificOutput.permissionDecision, r.out);
    }],
    ['post: lo escrito en la bandeja queda con permisos 600', () => {
      const f = path.join(ARCH, BANDEJA, 'w.md'); fs.writeFileSync(f, 'x', { mode: 0o644 });
      const r = hook('post', { hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: f, content: 'x' }, tool_response: { type: 'create', filePath: f, content: 'x' } });
      afirma(r.code === 0 && (fs.statSync(f).mode & 0o777) === 0o600, r.out);
    }],
    ['pre: lo que escribe en sistema/ queda exento (marcadores de ejemplo)', () => {
      const r = hook('pre', { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(d, 'vault', 'sistema', 'x.mjs'), old_string: 'a', new_string: "'[DNI-99]'" } });
      afirma(r.code === 0 && r.stdout === '', r.out);
    }],
    ['pantalla: rehidrata solo lo que esta en el mapa', () => {
      const r = hook('pantalla', { hook_event_name: 'MessageDisplay', turn_id: 'a', message_id: 'b', index: 0, final: false, delta: 'El [DNI-1] y el [DNI-99]\n' });
      const n = hook('pantalla', { hook_event_name: 'MessageDisplay', turn_id: 'a', message_id: 'b', index: 1, final: true, delta: 'Nada [OK]\n' });
      const p = hook('pantalla', { hook_event_name: 'MessageDisplay', turn_id: 'a', message_id: 'b', index: 0, final: true, delta: 'El [DNI-1]\n' }, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' });
      afirma(r.j && r.j.hookSpecificOutput.displayContent === 'El ' + s.dni1 + ' y el [DNI-99]\n' && n.stdout === '' && p.code === 0 && p.stdout === '', r.out + n.out + p.out);
    }],
    ['opcion desconocida: sale 2', () => afirma(ejecuta(AQUI, ['--hook', 'post'], { cwd: d, env, input: '{}' }).code === 2, 'codigo')],
    ['canario: un socket huerfano (existe pero nadie escucha) da KO', () => {
      fs.writeFileSync(SOCK, '');
      try { const r = ejecuta(AQUI, ['--canario'], { cwd: d, env: { ...env, VG_MAPA: path.join(d, 'no', 'mapa.db') } }); afirma(r.code === 1 && /no responde/.test(r.stdout), r.out); }
      finally { fs.unlinkSync(SOCK); }
    }],
    ['canario en memoria: OK y no crea mapa; sin servicio de nombres (y "ner" activo), KO', async () => {
      const ko = ejecuta(AQUI, ['--canario'], { cwd: d, env: { ...env, VG_MAPA: path.join(d, 'no', 'mapa.db') } });
      afirma(ko.code === 1 && /servicio de nombres/.test(ko.stdout), 'sin servicio ' + ko.out);
      const p = await simula();
      try {
        const r = ejecuta(AQUI, ['--canario'], { cwd: d, env: { ...env, VG_MAPA: path.join(d, 'no', 'mapa.db') } });
        afirma(r.code === 0 && /^filtro OK/.test(r.stdout) && !fs.existsSync(path.join(d, 'no')), r.out);
      } finally { await para(p); }
    }],
    ['canario: detecta hooks sin instalar en settings.json', () => {
      fs.mkdirSync(path.join(d, 'p', '.claude'), { recursive: true });
      fs.writeFileSync(path.join(d, 'p', '.claude', 'settings.json'), '{"hooks":{}}');
      const c = canario(path.join(d, 'p'));
      afirma(!c.ok && /faltan hooks/.test(c.motivo), JSON.stringify(c));
    }],
    ['patrones de poliza de Python: (?i) y (?P<n>) compilan; uno roto se cuenta', () => {
      const r = compilaPolizas(['(?i)ref (?P<n>A\\d)', '([']);
      afirma(r.polizas.length === 1 && r.polizas[0].grupo === 1 && r.malos.length === 1, JSON.stringify(r.malos));
    }],
    ['latencia en proceso: 50 KB en menos de 50 ms', () => {
      const db = new DatabaseSync(':memory:'); db.exec(ESQUEMA_MAPA);
      const cx = prepara({ db }); const t = ('Texto normal 2026-12-01 con 1.234,56 €.\n').repeat(1250) + s.dni1;
      const t0 = performance.now(); const r = filtrar(t, cx); const ms = performance.now() - t0; db.close();
      afirma(ms < 50 && r.n === 1, ms.toFixed(1) + ' ms');
    }],
    ['post: DNI/NIE sin cero, con ceros de mas, partidos y con OCR -> marcador; negativos intactos', () => {
      const { positivos, negativos } = casosDni();
      const r = hook('post', lectura(positivos.join('\n') + '\n' + negativos.join('\n') + '\n'), { VG_MAPA: path.join(d, 'local3', 'mapa.db') });
      const c = (r.j && r.j.hookSpecificOutput.updatedToolOutput.file.content) || '';
      const vivos = positivos.filter((x) => c.includes(x));
      const tocados = negativos.filter((x) => !/^612 /.test(x) && !c.includes(x));
      const n = (c.match(/\[DNI-\d+(?:~\d+)?\]/g) || []).length;
      afirma(r.code === 0 && vivos.length === 0 && tocados.length === 0 && n === positivos.length, 'vivos ' + vivos.length + ' | negativos tocados ' + tocados.join(' ; ') + ' | marcadores ' + n + '/' + positivos.length + ' | ' + r.out);
    }],
    ['nombres nuevos: Read de un .txt y correo de Gmail pasan por el servicio; codigo y .md, no', async () => {
      const p = await simula();
      try {
        const r = hook('post', leer('carta.txt', 'Querida Marta Ribas Puig: te escribo.'));
        afirma(r.j && r.j.hookSpecificOutput.updatedToolOutput.file.content === 'Querida [M. R. P.]: te escribo.', 'txt ' + r.out);
        const g = hook('post', { hook_event_name: 'PostToolUse', tool_name: 'mcp__claude_ai_Gmail__get_message', tool_input: {}, tool_use_id: 't8',
          tool_response: [{ type: 'text', text: 'De: Marta Ribas Puig. Asunto: cena' }] });
        afirma(g.j && g.j.hookSpecificOutput.updatedToolOutput[0].text === 'De: [M. R. P.]. Asunto: cena', 'gmail ' + g.out);
        const antes = cuenta();
        const c = hook('post', leer('a.mjs', 'const autora = "Nerea Ullot Pascual";'));
        const m = hook('post', leer('nota.md', 'Nerea Ullot Pascual'));
        afirma(c.stdout === '' && m.stdout === '' && cuenta() === antes, 'fuera del alcance ' + c.out + m.out);
      } finally { await para(p); }
    }],
    ['nombres nuevos: en el alcance, sin servicio o con tramos que no cuadran, se retiene (fallo cerrado)', async () => {
      const r = hook('post', leer('carta.txt', 'Querida Nerea Ullot Pascual: te escribo.'));
      afirma(r.j && !JSON.stringify(r.j).includes('Nerea') && JSON.stringify(r.j).includes('retenido'), 'sin servicio ' + r.out);
      const p = await simula('mal');
      try {
        const m = hook('post', leer('carta.txt', 'Querida Nerea Ullot Pascual: te escribo.'));
        afirma(m.j && !JSON.stringify(m.j).includes('Nerea') && JSON.stringify(m.j).includes('retenido'), 'tramos malos ' + m.out);
      } finally { await para(p); }
    }],
    ['nombres nuevos: "ner": {"activo": false} lo apaga; "extensiones" lo amplia', async () => {
      const cfg = JSON.parse(fs.readFileSync(env.VG_SEUDO_CONFIG, 'utf8'));
      const f2 = path.join(d, 'config-ner.json');
      fs.writeFileSync(f2, JSON.stringify({ ...cfg, ner: { activo: false } }));
      const r = hook('post', leer('carta.txt', 'Querida Joan Mas Coll.'), { VG_SEUDO_CONFIG: f2 });
      afirma(r.stdout === '', 'apagado ' + r.out);
      const p = await simula();
      try {
        fs.writeFileSync(f2, JSON.stringify({ ...cfg, ner: { extensiones: ['.md'] } }));
        const m = hook('post', leer('nota.md', 'Firma Joan Mas Coll'), { VG_SEUDO_CONFIG: f2 });
        afirma(m.j && m.j.hookSpecificOutput.updatedToolOutput.file.content === 'Firma [J. M. C.]', 'ampliado ' + m.out);
      } finally { await para(p); }
    }],
    ['prompt: con el mod activo no bloquea (el mod reescribe); sin el, bloquea', () => {
      const r = hook('prompt', { hook_event_name: 'UserPromptSubmit', prompt: 'Mi DNI ' + s.dni1 }, { VG_MOD_ACTIVO: '1', VG_MAPA: path.join(d, 'local4', 'mapa.db') });
      afirma(r.code === 0 && r.stdout === '', 'con mod ' + r.out);
      const b = hook('prompt', { hook_event_name: 'UserPromptSubmit', prompt: 'Mi DNI ' + s.dni1 }, { VG_MOD_ACTIVO: '0', VG_MAPA: path.join(d, 'local4', 'mapa.db') });
      afirma(b.j && b.j.decision === 'block', 'sin mod ' + b.out);
    }],
    ['productos que el NER toma por personas: aunque esten en el mapa como PER, no se sustituyen', () => {
      const m2 = path.join(d, 'local5', 'mapa.db'); fs.mkdirSync(path.dirname(m2), { recursive: true });
      const db = new DatabaseSync(m2); db.exec(ESQUEMA_MAPA); codigoPara(db, 'PER', 'Claude Code'); codigoPara(db, 'PER', 'Nerea Ullot Pascual'); db.close();
      const r = hook('post', lectura('Uso Claude Code con Nerea Ullot Pascual.'), { VG_MAPA: m2 });
      afirma(r.j && r.j.hookSpecificOutput.updatedToolOutput.file.content === 'Uso Claude Code con [N. U. P.].', r.out);
    }],
    ['prompt: un DNI partido por espacios tambien se retiene', () => {
      const p = casosDni().positivos.find((x) => /^\d{4} \d{4} /.test(x));
      const r = hook('prompt', { hook_event_name: 'UserPromptSubmit', prompt: 'Revisa el ' + p }, { VG_MAPA: path.join(d, 'local3', 'mapa.db') });
      afirma(r.j && r.j.decision === 'block' && !r.j.reason.includes(p) && !r.j.reason.includes('1234 5678') && !r.j.reason.includes('24681357'), r.out);
    }],
  ];
  await bateria('privacidad/filtro.mjs', casos, rojo);
  limpiaTmp(d);
}

// ---------- entrada ----------
export const HOOKS = { post: hookPost, prompt: hookPrompt, pre: hookPre, pantalla: hookPantalla };
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(AQUI)) {
  const a = process.argv.slice(2);
  try {
    if (a.includes('--ayuda')) console.log(AYUDA);
    else if (a.includes('--prueba')) await prueba(a.includes('--rojo'));
    else if (a.includes('--medir')) medir();
    else if (a.includes('--canario')) { const c = canario(); console.log(c.ok ? 'filtro OK (' + c.ms + ' ms)' : 'filtro KO: ' + c.motivo); process.exitCode = c.ok ? 0 : 1; }
    else if (a.length) { console.error('error: opcion desconocida (--ayuda)'); process.exitCode = 2; }
    else { const cx = prepara(); try { process.stdout.write(filtrar(fs.readFileSync(0, 'utf8'), cx).salida); } finally { cx.cierra(); } }
  } catch (e) { console.error('filtro de privacidad: ' + (e && e.message ? e.message : String(e))); process.exitCode = 1; }
}
