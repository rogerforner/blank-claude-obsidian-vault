#!/usr/bin/env node
// arranque.mjs: hook SessionStart. Fecha, rol por el cwd, comprobacion de cuenta, canario del filtro de privacidad y la tarea siguiente. Maximo 800 bytes.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RAIZ, abrirDb, ahora, diaSemana, recorta, areaDeCwd, bateria, afirma, tmp, limpiaTmp, ejecuta } from './lib.mjs';
import { ejecutar } from './tareas.mjs';

const AQUI = fileURLToPath(import.meta.url);
const TOPE = 800;
const AYUDA = `Uso: node sistema/arranque.mjs [--prueba [--rojo]] [--ayuda]
Hook SessionStart: lee por stdin el JSON del hook (source, cwd), imprime <= 800 bytes: fecha y hora del reloj, rol (area por el cwd),
cuenta (si la sesion va por clave de API, avisa y manda parar), canario del filtro de privacidad (sistema/privacidad/filtro.mjs: sustituye
un IBAN y un DNI sinteticos en memoria y sus hooks estan en .claude/settings.json; si falla, lo dice en la segunda linea) y la salida de
'tareas.mjs siguiente'. Con source=compact lo dice en la primera linea.`;

function leerEntrada() {
  if (process.stdin.isTTY) return {};
  try { const t = fs.readFileSync(0, 'utf8'); return t.trim() ? JSON.parse(t) : {}; } catch { return {}; }
}

function claveApi(cwd) {
  const e = process.env;
  if (e.ANTHROPIC_API_KEY || e.ANTHROPIC_AUTH_TOKEN) return 'variable de entorno';
  for (const d of new Set([cwd, RAIZ])) {
    const f = path.join(d, '.env');
    try { if (/ANTHROPIC_(API_KEY|AUTH_TOKEN)\s*=\s*\S/.test(fs.readFileSync(f, 'utf8'))) return '.env'; } catch { /* no hay */ }
  }
  return null;
}

export function componer(entrada, env = process.env, filtro = null) {
  const cwd = env.CLAUDE_PROJECT_DIR || entrada.cwd || process.cwd();
  const L = [];
  if (entrada.source === 'compact') L.push('[compact] contexto resumido: relee tu tarea con tareas.mjs ver <id>.');
  const cab = ahora() + ' (' + diaSemana() + ')';
  const clave = claveApi(cwd);
  let db;
  try { db = abrirDb(); } catch (e) { return { texto: cab + ' | ERROR al abrir tareas.db: ' + recorta(e.message, 120) + '. Avisa al director.', para: false }; }
  let rol;
  try { rol = areaDeCwd(db, cwd); } finally { db.close(); }
  if (clave) return { texto: cab + ' | PARA: la sesion va por clave de API (' + clave + '): se factura por API. Avisa al director y no trabajes.', para: true };
  if (!rol) return { texto: cab + ' | SIN ROL: abre la sesion desde la raiz (general) o desde <espacio>/<area>. Para.', para: true };
  L.push(cab + ' | ' + (rol.area === 'general' ? 'coordinador general' : 'coordinador de ' + rol.area) + ' | cuenta OK' + (filtro && filtro.ok ? ' | filtro OK' : ''));
  if (filtro && !filtro.ok) L.push('PRIVACIDAD: el filtro de datos personales falla (' + recorta(filtro.motivo, 140) + '): no leas documentos con datos personales y avisa al director.');
  let sig;
  try { sig = ejecutar(['siguiente'], cwd); } catch (e) { sig = 'tareas.mjs siguiente falla: ' + recorta(e.message, 120); }
  L.push(sig);
  let t = L.join('\n');
  if (Buffer.byteLength(t) > TOPE) t = recorta2(t, TOPE);
  return { texto: t, para: false };
}
function recorta2(t, max) {
  let out = '';
  for (const ch of t) { if (Buffer.byteLength(out + ch + '…') > max) break; out += ch; }
  return out + '…';
}

async function prueba(rojo) {
  const d = tmp();
  const env = { VG_RAIZ: d, VG_DB: path.join(d, 'tareas.db'), ANTHROPIC_API_KEY: '', ANTHROPIC_AUTH_TOKEN: '' };
  const tareas = path.join(path.dirname(AQUI), 'tareas.mjs');
  fs.mkdirSync(path.join(d, 'prueba', 'uno'), { recursive: true });
  const uno = path.join(d, 'prueba', 'uno');
  const t = (args, cwd = d) => ejecuta(tareas, args, { cwd, env });
  t(['area', 'general', '--descripcion', 'raiz']); t(['area', 'prueba/uno', '--descripcion', 'uno']);
  const arr = (cwd, input = '{}', extra = {}) => ejecuta(AQUI, [], { cwd, env: { ...env, ...extra }, input });
  const casos = [
    ['rol de area y sin tareas', () => { const r = arr(uno); afirma(r.code === 0 && /coordinador de prueba\/uno \| cuenta OK/.test(r.stdout) && /Sin tarea ejecutable/.test(r.stdout), r.out); }],
    ['rol general en la raiz', () => { const r = arr(d); afirma(/coordinador general/.test(r.stdout), r.out); }],
    ['muestra la tarea siguiente', () => { t(['nueva', '--titulo', 'Hacer algo', '--leer', 'docs/x.md', '--siguiente', 'abrir x'], uno); const r = arr(uno); afirma(/#1 \[pendiente\] p2 \| Hacer algo/.test(r.stdout) && /leer: docs\/x\.md/.test(r.stdout), r.out); }],
    ['source=compact lo dice en la primera linea', () => { const r = arr(uno, JSON.stringify({ source: 'compact' })); afirma(r.stdout.split('\n')[0].startsWith('[compact]'), r.out); }],
    ['peor caso: nunca pasa de 800 bytes', () => {
      t(['nueva', '--titulo', 'T'.repeat(140), '--contexto', 'ñ'.repeat(800), '--siguiente', 'é'.repeat(300), '--leer', 'á/' + 'l'.repeat(300), '--prioridad', '1', '--caduca', '2000-01-01'], uno);
      const r = arr(uno, JSON.stringify({ source: 'compact' })); afirma(Buffer.byteLength(r.stdout.trimEnd()) <= TOPE, 'bytes ' + Buffer.byteLength(r.stdout)); }],
    ['fuera de un area: sin rol y para', () => { const r = arr(path.join(d, 'prueba')); afirma(/SIN ROL/.test(r.stdout), r.out); }],
    ['clave de API en el entorno: avisa y para', () => { const r = arr(uno, '{}', { ANTHROPIC_API_KEY: 'sk-prueba' }); afirma(/PARA: la sesion va por clave de API/.test(r.stdout), r.out); }],
    ['.env con clave: avisa y para', () => { fs.writeFileSync(path.join(uno, '.env'), 'ANTHROPIC_API_KEY=sk-x\n'); const r = arr(uno); afirma(/clave de API \(\.env\)/.test(r.stdout), r.out); fs.unlinkSync(path.join(uno, '.env')); }],
    ['canario de privacidad: sin hooks en settings.json lo avisa en la segunda linea', () => { const r = arr(uno); afirma(/^PRIVACIDAD: el filtro de datos personales falla \(faltan hooks/m.test(r.stdout) && !/filtro OK/.test(r.stdout), r.out); }],
    ['canario de privacidad: con los hooks instalados, filtro OK en la primera linea', () => {
      fs.mkdirSync(path.join(uno, '.claude'), { recursive: true });
      const h = { type: 'command', command: 'node sistema/privacidad/hook.mjs x' };
      fs.writeFileSync(path.join(uno, '.claude', 'settings.json'), JSON.stringify({ hooks: { PostToolUse: [{ hooks: [h] }], PreToolUse: [{ hooks: [h] }], UserPromptSubmit: [{ hooks: [h] }] } }));
      const r = arr(uno); afirma(/cuenta OK \| filtro OK\n/.test(r.stdout) && !/PRIVACIDAD/.test(r.stdout), r.out); }],
    ['usa CLAUDE_PROJECT_DIR si existe', () => { const r = arr(d, '{}', { CLAUDE_PROJECT_DIR: uno }); afirma(/coordinador de prueba\/uno/.test(r.stdout), r.out); }],
  ];
  await bateria('arranque.mjs', casos, rojo);
  limpiaTmp(d);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(AQUI)) {
  const a = process.argv.slice(2);
  if (a.includes('--ayuda')) console.log(AYUDA);
  else if (a.includes('--prueba')) await prueba(a.includes('--rojo'));
  else {
    const entrada = leerEntrada();
    let filtro;
    try { filtro = (await import('./privacidad/filtro.mjs')).canario(process.env.CLAUDE_PROJECT_DIR || entrada.cwd || process.cwd()); }
    catch (e) { filtro = { ok: false, motivo: 'no carga: ' + (e && e.message) }; }
    const r = componer(entrada, process.env, filtro);
    console.log(r.texto);
  }
}
