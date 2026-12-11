#!/usr/bin/env node
// cerrar.mjs (skill tarea-cerrar): orden.mjs --area, tareas.mjs cerrar, borra trabajo/<id>, commit por pathspec (area: su carpeta; general: trabajo/<id> y --ficheros) y tareas.db, siguiente y, solo con --relevo, relevo.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const AQUI = fileURLToPath(import.meta.url);
const SISTEMA = path.resolve(path.dirname(AQUI), '../../../sistema');
const { RAIZ, abrirDb, parsea, val, bateria, afirma, tmp, limpiaTmp, ejecuta, git } = await import(path.join(SISTEMA, 'lib.mjs'));
const TAREAS = path.join(SISTEMA, 'tareas.mjs');
// VG_ORDEN y VG_RELEVO solo los usan las pruebas.
const ORDEN = process.env.VG_ORDEN || path.join(SISTEMA, 'orden.mjs');
const RELEVO = process.env.VG_RELEVO || path.join(SISTEMA, 'relevo.mjs');

const AYUDA = `Uso: node "\${CLAUDE_SKILL_DIR}/cerrar.mjs" <id> --resultado "R" [--ficheros a,b] [--descartada] [--mensaje "M"] [--relevo]
Cierra la tarea <id> en orden: 1) node sistema/orden.mjs --area <area> (si falla, no cierra nada y sale 1);
2) tareas.mjs cerrar <id> --resultado R; 3) git rm -r --cached y borrado de <area>/trabajo/<id>/;
4) git add y git commit por pathspec: tareas.db, trabajo/<id> y --ficheros; un area anade su carpeta entera,
   el general solo lo que declare (nunca la raiz entera: otra sesion puede tener trabajo a medias).
   --ficheros: rutas separadas por comas o repetido, relativas a donde se ejecuta; se comprueban antes de cerrar.
   Al final avisa de lo que queda sin commitear fuera de las areas (general) o en el area;
5) imprime tareas.mjs siguiente; 6) solo con --relevo (contexto agotado o lo pide el director): node sistema/relevo.mjs --lanzar desde la carpeta
   del area. Sin --relevo, la sesion sigue con la siguiente (--sin-relevo se acepta y no hace nada).
Mensaje por defecto: "<area> #<id>: <titulo>". --prueba [--rojo] | --ayuda`;

function corre(script, args, cwd) {
  const r = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
  return { code: r.status, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}
function sale(msg, code = 1) { console.log(msg); process.exit(code); }

function cerrar(argv) {
  const p = parsea(argv, ['descartada', 'sin-relevo', 'relevo']);
  const id = Number(p._[0]);
  const res = val(p, 'resultado');
  if (!id || !res) sale('uso: cerrar.mjs <id> --resultado "R" (--ayuda)');
  const db = abrirDb({ soloLectura: true });
  const t = db.prepare('SELECT t.id, t.area, t.titulo, t.estado, a.ruta FROM tareas t LEFT JOIN areas a ON a.area = t.area WHERE t.id = ?').get(id);
  const areas = db.prepare('SELECT area, ruta FROM areas').all();
  db.close();
  if (!t) sale('no existe la tarea #' + id);
  if (['hecha', 'descartada'].includes(t.estado)) sale('#' + id + ' ya esta cerrada');
  const ruta = t.ruta || '.';
  const dirArea = path.join(RAIZ, ruta);
  const otras = areas.filter((a) => a.ruta !== '.').map((a) => a.ruta);
  // 0) --ficheros: se valida todo antes de tocar nada
  const extra = [];
  for (const v of p.f.ficheros || []) for (const f of String(v).split(',').map((x) => x.trim()).filter(Boolean)) {
    const abs = path.resolve(process.cwd(), f);
    // realpath de la raiz y del padre: un enlace (el tmp de macOS lo es) no debe sacar la ruta del vault
    const real = (x) => { try { return fs.realpathSync(x); } catch { return path.join(real(path.dirname(x)), path.basename(x)); } };
    const rel = path.relative(real(RAIZ), path.join(real(path.dirname(abs)), path.basename(abs))).split(path.sep).join('/');
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) sale('--ficheros: ' + f + ' no esta dentro del vault');
    if (ruta === '.' && otras.some((o) => rel === o || rel.startsWith(o + '/'))) sale('--ficheros: ' + rel + ' es de un area; el general solo commitea la raiz');
    const existe = fs.existsSync(path.join(RAIZ, rel));
    if (!existe && git(['ls-files', '--error-unmatch', '--', rel], RAIZ).code !== 0) sale('--ficheros: ' + rel + ' no existe ni esta en git');
    if (!extra.includes(rel)) extra.push(rel);
  }
  // 1) orden
  if (!fs.existsSync(ORDEN)) sale('falta sistema/orden.mjs: no se cierra sin comprobar el orden');
  const o = corre(ORDEN, ['--area', t.area], dirArea);
  if (o.code !== 0) sale('orden.mjs --area ' + t.area + ' falla; arreglalo antes de cerrar:\n' + o.out);
  // 2) cerrar en la base
  const args = ['cerrar', String(id), '--resultado', res];
  if (p.f.descartada) args.push('--descartada');
  const c = corre(TAREAS, args, dirArea);
  if (c.code !== 0) sale('tareas.mjs cerrar falla:\n' + c.out);
  console.log(c.out.split('\n')[0]);
  // 3) trabajo/<id>
  const trabajo = path.join(dirArea, 'trabajo', String(id));
  const relTrabajo = path.relative(RAIZ, trabajo).split(path.sep).join('/');
  const trabajoEnGit = !!git(['ls-files', '--', relTrabajo], RAIZ).out;
  if (fs.existsSync(trabajo)) {
    git(['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', relTrabajo], RAIZ);
    if (path.basename(path.dirname(trabajo)) === 'trabajo' && /^[0-9]+$/.test(path.basename(trabajo))) fs.rmSync(trabajo, { recursive: true });
    // trabajo/ vacio tampoco se queda (Obsidian lo mostraria)
    try { const padre = path.dirname(trabajo); if (!fs.readdirSync(padre).filter((x) => x !== '.DS_Store').length) fs.rmSync(padre, { recursive: true }); } catch { /* no hay */ }
    console.log('borrado ' + relTrabajo + '/');
  }
  // 4) commit por pathspec
  // el general nunca barre la raiz: solo tareas.db, trabajo/<id> y lo declarado en --ficheros
  const spec = [...new Set([...(ruta === '.' ? [] : [ruta]), 'tareas.db', ...extra])];
  const ad = git(['add', '--', ...spec], RAIZ);
  if (ad.code !== 0) sale('git add falla (la tarea ya esta cerrada en la base; corrige y commitea por pathspec): ' + ad.err);
  // trabajo/<id> ya salio del indice y del disco: solo entra en el commit (su borrado) si estaba en git
  if (trabajoEnGit && ruta === '.') spec.push(relTrabajo);
  const msg = val(p, 'mensaje') || t.area + ' #' + id + ': ' + t.titulo;
  const cm = git(['commit', '-q', '-m', msg, '--', ...spec], RAIZ);
  if (cm.code !== 0) sale('git commit falla (la tarea ya esta cerrada en la base; corrige y commitea por pathspec):\n' + (cm.out + '\n' + cm.err).trim());
  console.log('commit: ' + git(['log', '-1', '--format=%h %s'], RAIZ).out);
  // lo que queda sin commitear en el ambito de la sesion (de otra sesion o que falto declarar)
  const ambito = ruta === '.' ? ['.', ...otras.map((o) => ':(exclude)' + o)] : [ruta];
  const queda = git(['status', '--porcelain', '--untracked-files=all', '--', ...ambito], RAIZ).out;
  if (queda) console.log('sin commitear (de otra sesion o falto en --ficheros; si es tuyo, commitealo por pathspec):\n' + queda);
  // 5) siguiente
  const sig = corre(TAREAS, ['siguiente'], dirArea).out;
  console.log(sig);
  // 6) sin relevo por defecto: la sesion sigue con la siguiente (D58). Relevo solo con --relevo y si queda tarea ejecutable.
  if (/^Sin tarea ejecutable/.test(sig)) return console.log('relevo: no lanzado (no queda tarea ejecutable: informe corto al director y para)');
  if (!p.f.relevo) return console.log('sigue en esta sesion con la siguiente (relevo solo con --relevo)');
  if (!fs.existsSync(RELEVO)) sale('falta sistema/relevo.mjs: relevate a mano');
  const r = corre(RELEVO, ['--lanzar'], dirArea);
  console.log(r.out);
  if (r.code !== 0) process.exit(r.code || 1);
}

async function prueba(rojo) {
  const d = tmp();
  const env = { VG_RAIZ: d, VG_DB: path.join(d, 'tareas.db') };
  const ok = path.join(d, 'orden-ok.mjs'); fs.writeFileSync(ok, 'process.exit(0)\n');
  const mal = path.join(d, 'orden-mal.mjs'); fs.writeFileSync(mal, 'console.log("FALLO: estructura");process.exit(1)\n');
  const uno = path.join(d, 'prueba', 'uno');
  fs.mkdirSync(path.join(uno, 'trabajo', '1'), { recursive: true });
  fs.mkdirSync(path.join(d, 'prueba', 'dos'), { recursive: true });
  fs.writeFileSync(path.join(uno, 'trabajo', '1', 'plan.md'), 'plan\n');
  fs.writeFileSync(path.join(uno, 'AGENTS.md'), 'uno\n');
  fs.writeFileSync(path.join(d, 'prueba', 'dos', 'AGENTS.md'), 'dos\n');
  const t = (a, cwd = d) => ejecuta(TAREAS, a, { cwd, env });
  t(['area', 'general', '--descripcion', 'raiz']); t(['area', 'prueba/uno', '--descripcion', 'uno']); t(['area', 'prueba/dos', '--descripcion', 'dos']);
  t(['nueva', '--titulo', 'Primera'], uno); t(['nueva', '--titulo', 'Segunda'], uno);
  git(['init', '-q'], d); git(['config', 'user.name', 'p'], d); git(['config', 'user.email', 'p@p'], d);
  git(['add', '.'], d); git(['commit', '-q', '-m', 'base'], d);
  // trabajo a medias de otra area: no debe entrar en el commit
  fs.writeFileSync(path.join(d, 'prueba', 'dos', 'AGENTS.md'), 'dos cambiado\n');
  const relevo = path.join(d, 'relevo-falso.mjs'); fs.writeFileSync(relevo, 'console.log("RELEVO LANZADO")\n');
  const c = (a, orden) => ejecuta(AQUI, a, { cwd: uno, env: { ...env, VG_ORDEN: orden, VG_RELEVO: relevo } });
  const g = (a) => ejecuta(AQUI, a, { cwd: d, env: { ...env, VG_ORDEN: ok, VG_RELEVO: relevo } });
  const prepGeneral = () => {
    t(['nueva', '--titulo', 'Cuarta del general']);
    fs.mkdirSync(path.join(d, 'trabajo', '4'), { recursive: true }); fs.writeFileSync(path.join(d, 'trabajo', '4', 'plan.md'), 'plan\n');
    fs.mkdirSync(path.join(d, 'sistema'), { recursive: true }); fs.writeFileSync(path.join(d, 'sistema', 'a.mjs'), 'a\n');
    fs.writeFileSync(path.join(d, 'AGENTS.md'), 'raiz\n');
    git(['add', '--', 'trabajo', 'sistema', 'AGENTS.md', 'tareas.db'], d); git(['commit', '-q', '-m', 'general base', '--', 'trabajo', 'sistema', 'AGENTS.md', 'tareas.db'], d);
    fs.writeFileSync(path.join(d, 'sistema', 'a.mjs'), 'a cambiado por la sesion A\n');
    fs.writeFileSync(path.join(d, 'AGENTS.md'), 'a medias de la sesion B\n');
    fs.writeFileSync(path.join(d, 'sistema', 'b.mjs'), 'nuevo de la sesion B\n');
  };
  const casos = [
    ['sin --resultado: uso y sale 1', () => { const r = c(['1'], ok); afirma(r.code === 1 && /uso:/.test(r.out), r.out); }],
    ['orden.mjs falla: no cierra y sale 1', () => { const r = c(['1', '--resultado', 'x', '--sin-relevo'], mal); const v = t(['ver', '1'], uno).out;
      afirma(r.code === 1 && /orden\.mjs --area prueba\/uno falla/.test(r.out) && /pendiente/.test(v) && fs.existsSync(path.join(uno, 'trabajo', '1')), r.out + v); }],
    ['cierra, borra trabajo/1 y commitea solo su area y tareas.db', () => { const r = c(['1', '--resultado', 'hecho', '--sin-relevo'], ok);
      afirma(/sigue en esta sesion/.test(r.out) && !/RELEVO LANZADO/.test(r.out), 'sin --relevo sigue en la sesion: ' + r.out);
      const files = git(['show', '--name-status', '--format=', 'HEAD'], d).out;
      afirma(r.code === 0 && /#1 hecha/.test(r.out) && !fs.existsSync(path.join(uno, 'trabajo')) && /D\s+prueba\/uno\/trabajo\/1\/plan\.md/.test(files) && /tareas\.db/.test(files) && !/prueba\/dos/.test(files), r.out + '\n' + files); }],
    ['mensaje por defecto y deja la siguiente', () => { afirma(/prueba\/uno #1: Primera/.test(git(['log', '-1', '--format=%s'], d).out), 'mensaje');
      afirma(/#2 .*Segunda/.test(t(['siguiente'], uno).out), 'siguiente'); }],
    ['la otra area sigue sin commitear', () => { afirma(/prueba\/dos\/AGENTS\.md/.test(git(['status', '--short'], d).out), git(['status', '--short'], d).out); }],
    ['sin --relevo sigue en la sesion; con --relevo lo lanza; ultima tarea: no lo lanza', () => { t(['nueva', '--titulo', 'Tercera'], uno);
      const r2 = c(['2', '--resultado', 'hecho', '--relevo'], ok); afirma(r2.code === 0 && /RELEVO LANZADO/.test(r2.out), r2.out);
      const r3 = c(['3', '--resultado', 'hecho', '--relevo'], ok); afirma(r3.code === 0 && !/RELEVO LANZADO/.test(r3.out) && /relevo: no lanzado \(no queda tarea/.test(r3.out), r3.out); }],
    ['tarea ya cerrada: sale 1', () => { const r = c(['1', '--resultado', 'otra', '--sin-relevo'], ok); afirma(r.code === 1 && /ya esta cerrada/.test(r.out), r.out); }],
    // general con dos sesiones: la A cierra la #4 (trabajo/4 en git y sistema/a.mjs suyo); la B tiene AGENTS.md y sistema/b.mjs a medias
    ['general: --ficheros inexistente sale 1 sin cerrar', () => { prepGeneral();
      const r = g(['4', '--resultado', 'x', '--ficheros', 'sistema/noexiste.mjs', '--sin-relevo']);
      afirma(r.code === 1 && /no existe ni esta en git/.test(r.out) && /pendiente/.test(t(['ver', '4']).out) && fs.existsSync(path.join(d, 'trabajo', '4')), r.out); }],
    ['general: --ficheros de un area sale 1 sin cerrar', () => { const r = g(['4', '--resultado', 'x', '--ficheros', 'prueba/dos/AGENTS.md', '--sin-relevo']);
      afirma(r.code === 1 && /es de un area/.test(r.out) && /pendiente/.test(t(['ver', '4']).out), r.out); }],
    ['general: commitea solo trabajo/4, tareas.db y --ficheros; avisa de lo de la otra sesion', () => {
      const r = g(['4', '--resultado', 'hecho', '--ficheros', 'sistema/a.mjs', '--sin-relevo']);
      const files = git(['show', '--name-status', '--format=', 'HEAD'], d).out;
      const st = git(['status', '--short', '--untracked-files=all'], d).out;
      afirma(r.code === 0 && /D\s+trabajo\/4\/plan\.md/.test(files) && /tareas\.db/.test(files) && /sistema\/a\.mjs/.test(files)
        && !/AGENTS\.md|sistema\/b\.mjs|prueba\//.test(files) && !fs.existsSync(path.join(d, 'trabajo'))
        && /^ ?M AGENTS\.md$/m.test(st) && /\?\? sistema\/b\.mjs/.test(st)
        && /sin commitear/.test(r.out) && /AGENTS\.md/.test(r.out) && /sistema\/b\.mjs/.test(r.out) && !/prueba\/dos/.test(r.out.split('sin commitear')[1] || ''), r.out + '\n' + files + '\n' + st); }],
    ['general sin --ficheros: solo tareas.db (trabajo sin git se borra sin commit)', () => {
      t(['nueva', '--titulo', 'Quinta']); fs.mkdirSync(path.join(d, 'trabajo', '5'), { recursive: true }); fs.writeFileSync(path.join(d, 'trabajo', '5', 'n.md'), 'n\n');
      const r = g(['5', '--resultado', 'hecho', '--sin-relevo']);
      const files = git(['show', '--name-status', '--format=', 'HEAD'], d).out;
      afirma(r.code === 0 && files.trim() === 'M\ttareas.db' && !fs.existsSync(path.join(d, 'trabajo', '5')), r.out + '\n' + files); }],
  ];
  await bateria('cerrar.mjs', casos, rojo);
  limpiaTmp(d);
}

const a = process.argv.slice(2);
if (a.includes('--ayuda')) console.log(AYUDA);
else if (a.includes('--prueba')) await prueba(a.includes('--rojo'));
else cerrar(a);
