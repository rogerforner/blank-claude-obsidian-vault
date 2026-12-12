#!/usr/bin/env node
// relevo.mjs: relevo de coordinadores por Herdr. Una tarea por sesion: al cerrarla, la sesion se releva.
// Sin dependencias; Herdr y git se llaman con execFile y argumentos separados.
import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { RAIZ, abrirDb, bateria, afirma, tmp, limpiaTmp, ejecuta, git } from './lib.mjs';

const AQUI = fileURLToPath(import.meta.url);
const AYUDA = `Uso: node <ruta>/sistema/relevo.mjs <modo> [opciones]
Modos:
  --lanzar                         lo corre el coordinador que se va, desde la carpeta de su area (o la raiz, el general):
                                   abre la sesion nueva en su pestana de Herdr, le pasa el prompt de arranque y, cuando
                                   ha arrancado, cierra la vieja
  --reiniciar-coordinador <nombre> solo el general, desde la raiz: reinicia la sesion de un coordinador sin turno en curso
                                   (/exit, espera a la shell, herdr agent start y prompt de arranque)
  --nuevo-coordinador <area>       solo el general, desde la raiz: crea la pestana de Herdr del area (--cwd en su carpeta,
                                   etiqueta = sesion_herdr del area o el ultimo tramo de su ruta) y arranca claude en ella
  --prueba [--rojo]                bateria en un vault temporal con un Herdr simulado (no toca el Herdr real)
  --ayuda
Opciones: --timeout-arranque MS (def. 60000), --timeout-salida MS (def. 60000, solo --reiniciar-coordinador),
          --encargo TEXTO (solo --reiniciar-coordinador: primer mensaje de la sesion nueva, con el rol delante, en vez de siguiente),
          --workspace <id> (solo --nuevo-coordinador; por defecto, el espacio de trabajo del panel propio)
Prompt de arranque (fijo): general = "Eres el coordinador general. Ejecuta: node sistema/tareas.mjs siguiente";
  area = "Eres el coordinador de <area>. Ejecuta: node ../../sistema/tareas.mjs siguiente" (ruta segun la profundidad).
Freno: si el arbol del area tiene cambios sin commit (git status del area; el general excluye las carpetas de las areas),
  no se releva ni se reinicia: sale 10 y lo dice.
Salidas: 0 bien; 1 error interno; 2 uso; 3 entorno (fuera de Herdr, sin servidor, sin git o sin tareas.db);
  4 precondicion, no se ha tocado nada; 5 no se abrio el panel nuevo; 6 la sesion nueva no arranco;
  7 la vieja no salio (--reiniciar-coordinador); 8 la nueva no esta en la pestana o no recibio el prompt;
  9 la vieja no se cerro; 10 cambios sin commit en el area, no se releva.
Si el proceso tiene CLAUDE_CONFIG_DIR, el panel o la pestana nueva la reciben con --env.`;

class Salida extends Error { constructor(codigo, msg) { super(msg); this.codigo = codigo; } }

// VG_HERDR solo lo usan las pruebas: ruta de un Herdr simulado que se corre con node.
const HERDR = process.env.VG_HERDR ? [process.execPath, [process.env.VG_HERDR]] : ['herdr', []];
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

function herdrSync(args) {
  try {
    const out = execFileSync(HERDR[0], [...HERDR[1], ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 });
    try { return JSON.parse(out); } catch { return { raw: out }; }
  } catch (e) {
    const err = new Error(String((e.stderr || '') + (e.stdout || '')).trim() || e.message);
    err.out = String((e.stdout || '') + (e.stderr || ''));
    throw err;
  }
}
function herdrAsync(args, { timeout = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(HERDR[0], [...HERDR[1], ...args], { encoding: 'utf8', timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) { const e = new Error(String(stderr || stdout || err.message || '').trim()); e.out = String((stdout || '') + (stderr || '')); return reject(e); }
      try { resolve(JSON.parse(stdout)); } catch { resolve({ raw: stdout }); }
    });
  });
}

// Prompt de arranque: Herdr escribe el texto y Enter, pero si Claude aun no aceptaba Enter el texto se queda en la caja sin enviar
// Se espera a ver la sesion trabajando; si se atasca, se pulsa Enter y se comprueba.
async function enviarPrompt(nombre, prompt) {
  try { await herdrAsync(['agent', 'prompt', nombre, prompt, '--wait', '--until', 'working', '--timeout', '20000'], { timeout: 30000 }); return; }
  catch (e) { if (!/agent_prompt_stalled|timeout/i.test(e.message)) throw e; }
  for (let i = 0; i < 3; i++) {
    try { herdrSync(['agent', 'send-keys', nombre, 'enter']); } catch { /* se comprueba abajo */ }
    await dormir(3000);
    try { if (['working', 'blocked', 'done'].includes(herdrSync(['agent', 'get', nombre]).result.agent.agent_status)) return; } catch { /* reintenta */ }
  }
  throw new Error('el prompt quedo sin enviar (se pulso Enter 3 veces): mira la sesion ' + nombre);
}

// ---------- prompt, nombres y ambito ----------

export function promptArranque(area, ruta) {
  if (area === 'general' || ruta === '.') return 'Eres el coordinador general. Ejecuta: node sistema/tareas.mjs siguiente';
  const prof = ruta.split('/').filter(Boolean).length;
  return 'Eres el coordinador de ' + area + '. Ejecuta: node ' + '../'.repeat(prof) + 'sistema/tareas.mjs siguiente';
}
export const nombreAgente = (fila) => (fila.sesion_herdr || (fila.ruta === '.' ? 'general' : path.basename(fila.ruta)));

function areas() {
  if (!fs.existsSync(path.join(RAIZ, 'tareas.db')) && !process.env.VG_DB) throw new Salida(3, 'no existe tareas.db en la raiz del vault');
  let db;
  try { db = abrirDb({ soloLectura: true }); } catch (e) { throw new Salida(3, 'no se abre tareas.db: ' + e.message); }
  try { return db.prepare('SELECT area, ruta, sesion_herdr FROM areas').all(); } finally { db.close(); }
}
// El area cuya carpeta es exactamente cwd (la raiz es el general), o null.
function areaExacta(filas, cwd) {
  const rel = path.relative(real(RAIZ), real(cwd)) || '.';
  return filas.find((f) => path.normalize(f.ruta) === rel) || null;
}
// Pathspec del area: su carpeta; el general, la raiz sin las carpetas de las areas.
export function pathspec(fila, filas) {
  if (fila.ruta !== '.') return [fila.ruta];
  return ['.', ...filas.filter((f) => f.ruta !== '.').map((f) => ':(exclude)' + f.ruta)];
}
function freno(fila, filas) {
  const r = git(['status', '--porcelain', '--', ...pathspec(fila, filas)], RAIZ);
  if (r.code !== 0) throw new Salida(3, 'git status falla en la raiz: ' + (r.err || r.out));
  if (r.out) {
    const n = r.out.split('\n').length;
    throw new Salida(10, 'NO SE RELEVA: ' + fila.area + ' tiene ' + n + ' cambio(s) sin commit:\n' + r.out.split('\n').slice(0, 10).join('\n') + '\nCierra la tarea (commit por pathspec) y vuelve a lanzarlo.');
  }
}

function entorno() {
  const p = [];
  if (process.env.HERDR_ENV !== '1') p.push('HERDR_ENV no es 1 (fuera de Herdr)');
  if (!process.env.HERDR_PANE_ID) p.push('HERDR_PANE_ID vacio');
  if (git(['--version'], RAIZ).code !== 0) p.push('git no esta disponible');
  if (!p.length) { try { herdrSync(['status']); } catch { p.push('herdr status no responde (sin servidor)'); } }
  if (p.length) throw new Salida(3, 'entorno: ' + p.join('; '));
}
const claudeEnPrimerPlano = (pi) => (pi.foreground_processes || []).find((x) => x.argv0 === 'claude' || /(^|\/)claude$/.test((x.argv || [])[0] || ''));
function procesoInfo(pane) { return herdrSync(['pane', 'process-info', '--pane', pane]).result.process_info; }
const envConfig = () => (process.env.CLAUDE_CONFIG_DIR ? ['--env', 'CLAUDE_CONFIG_DIR=' + process.env.CLAUDE_CONFIG_DIR] : []);
function entero(v, nombre) { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw new Salida(2, nombre + ': numero entero positivo'); return n; }
function opcion(args, nombre, def) {
  const i = args.indexOf(nombre);
  if (i < 0) return def;
  if (args[i + 1] === undefined) throw new Salida(2, 'falta el valor de ' + nombre);
  return args.splice(i, 2)[1];
}
function soloGeneral(filas) {
  const yo = areaExacta(filas, process.cwd());
  if (!yo || yo.ruta !== '.') throw new Salida(4, 'solo el coordinador general lo hace, desde la raiz del vault');
}
async function arrancar(nombre, pane, tArranque, reintentar) {
  const limite = Date.now() + tArranque;
  for (;;) {
    try {
      await herdrAsync(['agent', 'start', nombre, '--kind', 'claude', '--pane', pane, '--timeout', String(tArranque), '--', '--dangerously-skip-permissions'], { timeout: tArranque + 15000 });
      return null;
    } catch (e) {
      // Herdr suelta el nombre de un agente un instante despues de que la shell vuelva (medido): se reintenta.
      if (!reintentar || Date.now() >= limite) return e.message;
      await dormir(2000);
    }
  }
}

// ---------- --lanzar ----------

async function lanzar(args) {
  const tArranque = entero(opcion(args, '--timeout-arranque', '60000'), '--timeout-arranque');
  if (args.length) throw new Salida(2, 'argumento sobrante: ' + args.join(' '));
  entorno();
  const paneA = process.env.HERDR_PANE_ID;
  let A;
  try { A = herdrSync(['pane', 'get', paneA]).result.pane; } catch (e) { throw new Salida(4, 'herdr pane get falla: ' + e.message); }
  let nombreA = null;
  try { nombreA = herdrSync(['agent', 'get', paneA]).result.agent.name || null; } catch { /* sin nombre */ }
  try { if (!claudeEnPrimerPlano(procesoInfo(paneA))) throw new Error('no hay proceso claude en primer plano del panel'); }
  catch (e) { throw new Salida(4, 'panel propio: ' + e.message); }
  const filas = areas();
  const yo = areaExacta(filas, A.cwd);
  if (!yo) throw new Salida(4, 'el cwd del panel (' + A.cwd + ') no es la raiz del vault ni la carpeta de un area');
  freno(yo, filas);
  const nombre = nombreA || nombreAgente(yo);
  const saliente = nombre + '-saliente';
  const prompt = promptArranque(yo.area, yo.ruta);

  // Se libera el nombre: la vieja pasa a <nombre>-saliente y la nueva arranca ya con el nombre del coordinador.
  const renombrar = (n) => { try { herdrSync(['agent', 'rename', paneA, n]); return true; } catch { return false; } };
  if (nombreA && !renombrar(saliente)) throw new Salida(4, 'no se pudo renombrar la sesion vieja a ' + saliente + ': no se ha tocado nada');
  let paneB = null;
  const deshacer = (codigo, motivo) => {
    if (paneB) { try { herdrSync(['pane', 'close', paneB]); } catch { /* ya no esta */ } }
    if (nombreA) renombrar(nombreA);
    throw new Salida(codigo, motivo + ' (panel nuevo cerrado, la sesion vieja sigue)');
  };
  try { paneB = (await herdrAsync(['pane', 'split', paneA, '--direction', 'right', '--cwd', A.cwd, '--no-focus', ...envConfig()])).result.pane.pane_id; }
  catch (e) { deshacer(5, 'no se abrio el panel nuevo: ' + e.message); }
  const err = await arrancar(nombre, paneB, tArranque, false);
  if (err) deshacer(6, 'la sesion nueva no arranco: ' + err);
  try {
    const t = herdrSync(['pane', 'get', paneB]).result.pane.tab_id;
    if (t !== A.tab_id) throw new Error('esta en la pestana ' + t + ', no en ' + A.tab_id);
  } catch (e) { deshacer(8, 'la sesion nueva no esta donde debia: ' + e.message); }
  try { await enviarPrompt(nombre, prompt); }
  catch (e) { deshacer(8, 'la sesion nueva no recibio el prompt: ' + e.message); }
  console.log('RELEVO LANZADO ' + nombre + ' (' + paneB + '): ' + prompt);
  try { herdrSync(['pane', 'close', paneA]); }
  catch (e) { throw new Salida(9, 'la sesion vieja no se cerro: ' + e.message + '; cierrala a mano (herdr pane close ' + paneA + ')'); }
}

// ---------- --reiniciar-coordinador ----------

async function reiniciar(args) {
  const nombre = args.shift();
  if (!nombre || nombre.startsWith('--')) throw new Salida(2, 'falta el nombre: --reiniciar-coordinador <nombre>');
  const tSalida = entero(opcion(args, '--timeout-salida', '60000'), '--timeout-salida');
  const tArranque = entero(opcion(args, '--timeout-arranque', '60000'), '--timeout-arranque');
  const encargo = opcion(args, '--encargo', '');
  if (args.length) throw new Salida(2, 'argumento sobrante: ' + args.join(' '));
  const filas = areas();
  soloGeneral(filas);
  entorno();
  let ag;
  try { ag = herdrSync(['agent', 'get', nombre]).result.agent; } catch { throw new Salida(4, 'el agente ' + nombre + ' no existe en Herdr'); }
  const panel = ag.pane_id;
  if (panel === process.env.HERDR_PANE_ID) throw new Salida(4, 'es este panel: para relevarte a ti, --lanzar');
  if (!['idle', 'done'].includes(ag.agent_status)) throw new Salida(4, nombre + ' esta ' + ag.agent_status + ': no se reinicia una sesion con turno en curso o con un dialogo');
  try { if (!claudeEnPrimerPlano(procesoInfo(panel))) throw new Error('no hay proceso claude en primer plano'); }
  catch (e) { throw new Salida(4, 'panel ' + panel + ': ' + e.message); }
  const fila = areaExacta(filas, ag.cwd);
  if (!fila || fila.ruta === '.') throw new Salida(4, 'el cwd de ' + nombre + ' (' + ag.cwd + ') no es la carpeta de un area');
  freno(fila, filas);

  try { herdrSync(['agent', 'prompt', nombre, '/exit']); }
  catch (e) { throw new Salida(7, 'no se pudo mandar /exit a ' + nombre + ': ' + e.message + '; no se ha arrancado nada'); }
  const limite = Date.now() + tSalida;
  let fuera = false;
  while (Date.now() < limite) {
    await dormir(1000);
    try { const pi = procesoInfo(panel); if (!claudeEnPrimerPlano(pi) && String(pi.foreground_process_group_id) === String(pi.shell_pid)) { fuera = true; break; } }
    catch { /* se reintenta */ }
  }
  if (!fuera) throw new Salida(7, 'la sesion vieja no salio en ' + tSalida + ' ms: no se ha arrancado nada; mira el panel ' + panel);
  const err = await arrancar(nombre, panel, tArranque, true);
  if (err) throw new Salida(6, 'la sesion nueva no arranco (' + err + '): el panel ' + panel + ' queda en la shell; arrancala con: herdr agent start ' + nombre + ' --kind claude --pane ' + panel + ' -- --dangerously-skip-permissions');
  // --encargo: el primer mensaje es ese encargo (con el rol delante) en vez de "Ejecuta: tareas.mjs siguiente"
  const prompt = encargo ? 'Eres el coordinador de ' + fila.area + '. ' + encargo : promptArranque(fila.area, fila.ruta);
  try { await enviarPrompt(nombre, prompt); }
  catch { throw new Salida(8, 'la sesion nueva arranco pero no recibio el prompt: herdr agent prompt ' + nombre + ' "' + prompt.slice(0, 80) + '"'); }
  console.log('COORDINADOR REINICIADO ' + nombre + ' (' + panel + ')');
}

// ---------- --nuevo-coordinador ----------

async function nuevo(args) {
  const area = args.shift();
  if (!area || area.startsWith('--')) throw new Salida(2, 'falta el area: --nuevo-coordinador <espacio>/<area>');
  let ws = opcion(args, '--workspace', null);
  const tArranque = entero(opcion(args, '--timeout-arranque', '60000'), '--timeout-arranque');
  if (args.length) throw new Salida(2, 'argumento sobrante: ' + args.join(' '));
  const filas = areas();
  soloGeneral(filas);
  const fila = filas.find((f) => f.area === area);
  if (!fila) throw new Salida(4, 'el area ' + area + ' no esta en la tabla areas de tareas.db');
  if (fila.ruta === '.') throw new Salida(4, 'el general no se crea: ya es esta sesion');
  const carpeta = path.join(RAIZ, fila.ruta);
  if (!fs.statSync(carpeta, { throwIfNoEntry: false })?.isDirectory()) throw new Salida(4, 'no existe la carpeta del area: ' + fila.ruta);
  entorno();
  if (!ws) { try { ws = herdrSync(['pane', 'get', process.env.HERDR_PANE_ID]).result.pane.workspace_id; } catch (e) { throw new Salida(3, 'no se sabe el espacio de trabajo del panel propio: ' + e.message); } }
  const nombre = nombreAgente(fila);
  let tabs, agentes;
  try { tabs = herdrSync(['tab', 'list', '--workspace', ws]).result.tabs || []; agentes = herdrSync(['agent', 'list']).result.agents || []; }
  catch (e) { throw new Salida(3, 'herdr no lista pestanas o agentes: ' + e.message); }
  if (tabs.some((t) => t.label === nombre)) throw new Salida(4, 'ya hay una pestana ' + nombre + ' en ' + ws + ': una por coordinador, no se duplica (si esta sin sesion, --reiniciar-coordinador o herdr agent start)');
  if (agentes.some((a) => a.name === nombre)) throw new Salida(4, 'ya hay un agente ' + nombre + ' en Herdr: no se crea otro');
  let pane;
  try { pane = herdrSync(['tab', 'create', '--workspace', ws, '--cwd', carpeta, '--label', nombre, '--no-focus', ...envConfig()]).result.root_pane.pane_id; }
  catch (e) { throw new Salida(5, 'no se creo la pestana: ' + e.message); }
  const err = await arrancar(nombre, pane, tArranque, true);
  if (err) throw new Salida(6, 'la sesion no arranco (' + err + '): la pestana ' + nombre + ' queda en la shell; arrancala con: herdr agent start ' + nombre + ' --kind claude --pane ' + pane + ' -- --dangerously-skip-permissions');
  const prompt = promptArranque(fila.area, fila.ruta);
  try { await enviarPrompt(nombre, prompt); }
  catch { throw new Salida(8, 'la sesion arranco pero no recibio el prompt: herdr agent prompt ' + nombre + ' "' + prompt + '"'); }
  console.log('COORDINADOR NUEVO ' + nombre + ' (' + pane + ', ' + fila.ruta + ')');
}

// ---------- pruebas: vault temporal y Herdr simulado ----------

const FALSO = String.raw`// Herdr simulado: estado en VG_HERDR_ESTADO; registra cada llamada.
const fs = require('node:fs');
const f = process.env.VG_HERDR_ESTADO; const s = JSON.parse(fs.readFileSync(f, 'utf8'));
const a = process.argv.slice(2); s.llamadas.push(a.join(' '));
const guarda = () => fs.writeFileSync(f, JSON.stringify(s));
const sale = (r) => { guarda(); process.stdout.write(JSON.stringify({ result: r })); process.exit(0); };
const falla = (m) => { guarda(); process.stderr.write(m); process.exit(1); };
const k = a[0] + ' ' + (a[1] || '');
if ((s.fallar || []).includes(k)) falla('simulado: falla ' + k);
const P = s.panes; const porNombre = (n) => Object.values(P).find((p) => p.name === n) || P[n];
const ag = (p) => ({ name: p.name, pane_id: p.pane_id, cwd: p.cwd, tab_id: p.tab_id, workspace_id: p.workspace_id, agent_status: p.status });
const nuevo = (tab, cwd) => { const id = 'w1:p' + (++s.n); P[id] = { pane_id: id, tab_id: tab, workspace_id: 'w1', cwd, name: null, status: 'idle', claude: false, shell_pid: 100 + s.n }; return id; };
switch (k) {
  case 'status ': sale({});
  case 'pane get': { const p = P[a[2]]; if (!p) falla('pane_not_found'); sale({ pane: { ...p, tab_id: s.tabB && a[2] !== 'w1:p1' ? s.tabB : p.tab_id } }); }
  case 'agent get': { const p = porNombre(a[2]); if (!p || !p.name) falla('agent_not_found'); sale({ agent: ag(p) }); }
  case 'agent list': sale({ agents: Object.values(P).filter((p) => p.name).map(ag) });
  case 'tab list': sale({ tabs: s.tabs });
  case 'pane process-info': { const p = P[a[3]]; sale({ process_info: { shell_pid: p.shell_pid, foreground_process_group_id: p.claude ? 999 : p.shell_pid, foreground_processes: p.claude ? [{ argv0: 'claude', argv: ['claude', '--dangerously-skip-permissions'] }] : [] } }); }
  case 'pane split': { const id = nuevo(P[a[2]].tab_id, a[a.indexOf('--cwd') + 1]); sale({ pane: { pane_id: id } }); }
  case 'tab create': { const t = 'w1:t' + (++s.n); s.tabs.push({ tab_id: t, label: a[a.indexOf('--label') + 1] }); const id = nuevo(t, a[a.indexOf('--cwd') + 1]); sale({ tab: { tab_id: t }, root_pane: { pane_id: id } }); }
  case 'agent start': { const p = P[a[a.indexOf('--pane') + 1]]; if (p.claude) falla('el panel no esta en la shell'); if (Object.values(P).some((x) => x.name === a[2] && x !== p)) falla('nombre ocupado'); p.claude = true; p.name = a[2]; p.status = 'idle'; sale({}); }
  case 'agent prompt': { const p = porNombre(a[2]); if (!p) falla('agent_not_found'); s.prompts.push(a[2] + ': ' + a[3]); if (a[3] === '/exit') { p.claude = false; p.name = null; sale({}); }
    if (s.atasco) { s.atasco = false; falla('agent_prompt_stalled'); } p.status = 'working'; sale({}); }
  case 'agent send-keys': { const p = porNombre(a[2]); if (!p) falla('agent_not_found'); p.status = 'working'; sale({}); }
  case 'agent rename': { P[a[2]].name = a[3]; sale({}); }
  case 'pane close': { delete P[a[2]]; sale({}); }
  default: falla('simulado: no conozco ' + a.join(' '));
}
`;

async function prueba(rojo) {
  const d = tmp();
  try {
    const falso = path.join(d, 'herdr-falso.cjs'); fs.writeFileSync(falso, FALSO);
    const estado = path.join(d, 'herdr.json'); const dbf = path.join(d, 'tareas.db');
    for (const r of ['prueba/uno/docs', 'prueba/dos', 'sistema']) fs.mkdirSync(path.join(d, r), { recursive: true });
    const db = abrirDb({ ruta: dbf });
    db.exec("INSERT INTO areas(area,ruta) VALUES('general','.'),('prueba/uno','prueba/uno'),('prueba/dos','prueba/dos')");
    db.close();
    for (const r of ['README.md', 'prueba/uno/AGENTS.md', 'prueba/dos/AGENTS.md']) fs.writeFileSync(path.join(d, r), 'x\n');
    fs.writeFileSync(path.join(d, '.gitignore'), 'herdr*\ntareas.db\n');
    git(['init', '-q'], d); git(['add', '.'], d); git(['-c', 'user.name=p', '-c', 'user.email=p@p', 'commit', '-qm', 'base'], d);
    const S = (extra = {}) => fs.writeFileSync(estado, JSON.stringify({ n: 10, llamadas: [], prompts: [], tabs: [{ tab_id: 'w1:t1', label: 'general' }, { tab_id: 'w1:t2', label: 'uno' }], fallar: [],
      panes: {
        'w1:p1': { pane_id: 'w1:p1', tab_id: 'w1:t2', workspace_id: 'w1', cwd: path.join(d, 'prueba/uno'), name: 'uno', status: 'working', claude: true, shell_pid: 1 },
        'w1:p0': { pane_id: 'w1:p0', tab_id: 'w1:t1', workspace_id: 'w1', cwd: d, name: 'general', status: 'working', claude: true, shell_pid: 2 },
      }, ...extra }));
    const L = () => JSON.parse(fs.readFileSync(estado, 'utf8'));
    const env = (pane) => ({ VG_RAIZ: d, VG_DB: dbf, VG_HERDR: falso, VG_HERDR_ESTADO: estado, HERDR_ENV: '1', HERDR_PANE_ID: pane, CLAUDE_CONFIG_DIR: '' });
    const run = (args, cwd, pane = 'w1:p1', extra = {}) => ejecuta(AQUI, args, { cwd, env: { ...env(pane), ...extra } });
    const uno = path.join(d, 'prueba/uno');
    const casos = [
      ['--ayuda sale 0 y nombra los tres modos', () => { const r = run(['--ayuda'], d); afirma(r.code === 0 && /--lanzar/.test(r.out) && /--reiniciar-coordinador/.test(r.out) && /--nuevo-coordinador/.test(r.out), 'ayuda: ' + r.out); }],
      ['prompt fijo con la ruta segun la profundidad', () => {
        afirma(promptArranque('general', '.') === 'Eres el coordinador general. Ejecuta: node sistema/tareas.mjs siguiente', 'general');
        afirma(promptArranque('prueba/uno', 'prueba/uno') === 'Eres el coordinador de prueba/uno. Ejecuta: node ../../sistema/tareas.mjs siguiente', 'area');
        afirma(promptArranque('a/b/c', 'a/b/c').includes('node ../../../sistema/'), 'profundidad 3'); }],
      ['fuera de Herdr sale 3 sin llamar a Herdr', () => { S(); const r = run(['--lanzar'], uno, 'w1:p1', { HERDR_ENV: '' }); afirma(r.code === 3 && L().llamadas.length === 0, 'code ' + r.code + ' ' + r.out); }],
      ['--lanzar desde un area: nueva con el nombre, prompt y la vieja cerrada al final', () => {
        S(); const r = run(['--lanzar'], uno); const s = L();
        afirma(r.code === 0, 'code ' + r.code + ': ' + r.out);
        afirma(s.llamadas.includes('agent rename w1:p1 uno-saliente'), 'renombra la vieja');
        afirma(s.llamadas.some((x) => x.startsWith('agent start uno --kind claude --pane w1:p11') && x.endsWith('-- --dangerously-skip-permissions')), 'arranca la nueva');
        afirma(s.prompts[0] === 'uno: Eres el coordinador de prueba/uno. Ejecuta: node ../../sistema/tareas.mjs siguiente', 'prompt: ' + s.prompts[0]);
        afirma(s.llamadas[s.llamadas.length - 1] === 'pane close w1:p1' && !s.panes['w1:p1'], 'cierra la vieja la ultima'); }],
      ['freno: cambios sin commit en el area salen 10 sin abrir panel', () => {
        S(); fs.writeFileSync(path.join(uno, 'nuevo.md'), 'y\n'); const r = run(['--lanzar'], uno); fs.rmSync(path.join(uno, 'nuevo.md'));
        afirma(r.code === 10 && /sin commit/.test(r.out) && !L().llamadas.some((x) => x.startsWith('pane split')), 'code ' + r.code + ' ' + r.out); }],
      ['el freno es del area: cambios en otra area no lo paran, y el general excluye las areas', () => {
        S(); fs.writeFileSync(path.join(d, 'prueba/dos/z.md'), 'z\n');
        const r1 = run(['--lanzar'], uno); S(); const r2 = run(['--lanzar'], d, 'w1:p0');
        fs.writeFileSync(path.join(d, 'raiz.md'), 'r\n'); S(); const r3 = run(['--lanzar'], d, 'w1:p0');
        fs.rmSync(path.join(d, 'prueba/dos/z.md')); fs.rmSync(path.join(d, 'raiz.md'));
        afirma(r1.code === 0 && r2.code === 0 && r3.code === 10, 'codes ' + [r1.code, r2.code, r3.code].join(',') + ' ' + r3.out); }],
      ['prompt atascado en la caja: pulsa Enter y el relevo sigue', () => { S({ atasco: true }); const r = run(['--lanzar'], uno); const s = L();
        afirma(r.code === 0 && s.llamadas.some((x) => /^agent send-keys uno enter$/.test(x)) && !s.panes['w1:p1'], 'code ' + r.code + ' ' + r.out); }],
      ['--lanzar del general manda el prompt del general', () => { S(); const r = run(['--lanzar'], d, 'w1:p0'); afirma(r.code === 0 && L().prompts[0] === 'general: Eres el coordinador general. Ejecuta: node sistema/tareas.mjs siguiente', r.out); }],
      ['cwd que no es la carpeta exacta de un area: 4', () => { S({}); const s = JSON.parse(fs.readFileSync(estado, 'utf8')); s.panes['w1:p1'].cwd = path.join(uno, 'docs'); fs.writeFileSync(estado, JSON.stringify(s)); const r = run(['--lanzar'], uno); afirma(r.code === 4 && /no es la raiz/.test(r.out), 'code ' + r.code + ' ' + r.out); }],
      ['la nueva no arranca: 6, panel nuevo cerrado, la vieja sigue y recupera el nombre', () => {
        S({ fallar: ['agent start'] }); const r = run(['--lanzar'], uno); const s = L();
        afirma(r.code === 6 && s.panes['w1:p1'] && s.panes['w1:p1'].name === 'uno' && !s.panes['w1:p11'] && !s.llamadas.includes('pane close w1:p1'), 'code ' + r.code + ' ' + r.out); }],
      ['la nueva en otra pestana: 8 y no se cierra la vieja', () => { S({ tabB: 'w1:t9' }); const r = run(['--lanzar'], uno); afirma(r.code === 8 && L().panes['w1:p1'], 'code ' + r.code + ' ' + r.out); }],
      ['--reiniciar-coordinador desde la raiz: /exit, arranque y prompt del area', () => {
        S(); const s0 = JSON.parse(fs.readFileSync(estado, 'utf8')); s0.panes['w1:p1'].status = 'done'; fs.writeFileSync(estado, JSON.stringify(s0));
        const r = run(['--reiniciar-coordinador', 'uno', '--timeout-salida', '5000'], d, 'w1:p0'); const s = L();
        afirma(r.code === 0 && s.prompts[0] === 'uno: /exit' && /de prueba\/uno\. .*node \.\.\/\.\.\/sistema/.test(s.prompts[1]) && s.panes['w1:p1'].name === 'uno', 'code ' + r.code + ' ' + r.out + ' ' + s.prompts); }],
      ['--reiniciar-coordinador --encargo: el primer mensaje es el encargo con el rol delante', () => {
        S(); const s0 = JSON.parse(fs.readFileSync(estado, 'utf8')); s0.panes['w1:p1'].status = 'done'; fs.writeFileSync(estado, JSON.stringify(s0));
        const r = run(['--reiniciar-coordinador', 'uno', '--timeout-salida', '5000', '--encargo', 'Prepara la tabla.'], d, 'w1:p0'); const s = L();
        afirma(r.code === 0 && s.prompts[1] === 'uno: Eres el coordinador de prueba/uno. Prepara la tabla.', 'code ' + r.code + ' ' + s.prompts); }],
      ['--reiniciar-coordinador: desde un area 4; con turno en curso 4; con cambios sin commit 10', () => {
        S(); const r1 = run(['--reiniciar-coordinador', 'uno'], uno, 'w1:p1');
        S(); const r2 = run(['--reiniciar-coordinador', 'uno'], d, 'w1:p0');
        S(); const s0 = JSON.parse(fs.readFileSync(estado, 'utf8')); s0.panes['w1:p1'].status = 'idle'; fs.writeFileSync(estado, JSON.stringify(s0));
        fs.writeFileSync(path.join(uno, 'n.md'), 'n\n'); const r3 = run(['--reiniciar-coordinador', 'uno'], d, 'w1:p0'); fs.rmSync(path.join(uno, 'n.md'));
        afirma(r1.code === 4 && r2.code === 4 && /working/.test(r2.out) && r3.code === 10 && !L().prompts.length, 'codes ' + [r1.code, r2.code, r3.code].join(',')); }],
      ['--nuevo-coordinador: pestana con --cwd en el area, claude con la bandera y su prompt', () => {
        S(); const r = run(['--nuevo-coordinador', 'prueba/dos'], d, 'w1:p0'); const s = L();
        const tc = s.llamadas.find((x) => x.startsWith('tab create')) || '';
        afirma(r.code === 0 && tc === 'tab create --workspace w1 --cwd ' + path.join(d, 'prueba/dos') + ' --label dos --no-focus', 'tab: ' + tc + ' ' + r.out);
        afirma(s.llamadas.some((x) => /^agent start dos --kind claude --pane w1:p\d+ .*-- --dangerously-skip-permissions$/.test(x)), 'start');
        afirma(s.prompts[0] === 'dos: Eres el coordinador de prueba/dos. Ejecuta: node ../../sistema/tareas.mjs siguiente', 'prompt'); }],
      ['--nuevo-coordinador no duplica pestana, no crea areas que no existen y no se corre desde un area', () => {
        S(); const r1 = run(['--nuevo-coordinador', 'prueba/uno'], d, 'w1:p0'); const r2 = run(['--nuevo-coordinador', 'prueba/tres'], d, 'w1:p0'); const r3 = run(['--nuevo-coordinador', 'prueba/dos'], uno, 'w1:p1');
        afirma(r1.code === 4 && /ya hay una pestana uno/.test(r1.out) && r2.code === 4 && r3.code === 4 && !L().llamadas.some((x) => x.startsWith('tab create')), 'codes ' + [r1.code, r2.code, r3.code].join(',')); }],
      ['uso: modo desconocido y falta de argumento salen 2', () => { const a = run(['--otro'], d); const b = run(['--reiniciar-coordinador'], d, 'w1:p0'); afirma(a.code === 2 && b.code === 2, 'codes ' + a.code + ',' + b.code); }],
    ];
    await bateria('relevo.mjs', casos, rojo);
  } finally { limpiaTmp(d); }
}

async function main() {
  const args = process.argv.slice(2);
  const modo = args.shift();
  switch (modo) {
    case '--ayuda': console.log(AYUDA); return;
    case '--prueba': return prueba(args.includes('--rojo'));
    case '--lanzar': return lanzar(args);
    case '--reiniciar-coordinador': return reiniciar(args);
    case '--nuevo-coordinador': return nuevo(args);
    default: throw new Salida(2, 'modo desconocido o ausente: ' + (modo || '(ninguno)') + '\n' + AYUDA);
  }
}

if (process.argv[1] && real(process.argv[1]) === real(AQUI)) main().catch((e) => {
  if (e instanceof Salida) { if (e.message) console.error(e.message); process.exit(e.codigo); }
  console.error(e && e.message ? e.message : String(e));
  process.exit(1);
});
