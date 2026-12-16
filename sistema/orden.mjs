#!/usr/bin/env node
// orden.mjs: guardian del orden del vault. Estructura permitida, techos de AGENTS.md, sin rutas absolutas ni secretos
// en lo versionado, trabajo/<id> solo para tareas abiertas y sin tareas caducadas. Sale 1 con la lista de fallos.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { RAIZ, RUTA_DB, ABIERTOS, abrirDb, hoy, areaDeCwd, parsea, val, Uso, bateria, afirma, tmp, limpiaTmp, ejecuta, git } from './lib.mjs';

const AQUI = fileURLToPath(import.meta.url);
const AYUDA = `Uso: node sistema/orden.mjs [--area <a> | --todo | --staged] [--prueba [--rojo]] [--ayuda]
  (sin opcion)   el area del directorio de trabajo (raiz = general)
  --area <a>     solo esa area ('general' = la raiz sin las carpetas de espacio)
  --todo         todo el vault (lo versionado y lo nuevo no ignorado)
  --staged       solo lo preparado para commit, con el contenido del index (lo llama sistema/git-hooks/pre-commit)
Comprueba:
  - estructura. Raiz: AGENTS.md, CLAUDE.md, README.md, LICENSE, tareas.db, .gitignore, .gitattributes, sistema/, seudo/, .claude/{settings.json,
    skills/,agents/}, .obsidian/, trabajo/<id>/ de tareas abiertas del general y las carpetas de espacio (las de las areas de tareas.db).
    Area: AGENTS.md, CLAUDE.md, docs/, fuentes/, scripts/, seudo/ (copias seudonimizadas), trabajo/<id>/ de tareas abiertas del area,
    .claude/{settings.json,skills/} y las carpetas que su AGENTS.md declare en una linea "Carpetas propias: a/, b/".
    En la raiz y en cada area, .agents/skills solo como enlace simbolico a ../.claude/skills (skills para otras IA).
  - AGENTS.md: raiz <= 5000 bytes, area <= 3000 bytes.
  - CLAUDE.md de la raiz: enlace simbolico a AGENTS.md (Claude Code no sigue un @AGENTS.md de una carpeta superior: medido);
    CLAUDE.md de un area: "@AGENTS.md" (o enlace a AGENTS.md).
  - ficheros de texto sin rutas absolutas de esta maquina ni secretos (claves de API, claves PEM, tokens largos).
  - tareas abiertas con la fecha de caducidad pasada.
Salida: 0 en orden; 1 con un fallo por linea; 2 error de uso.`;

const TECHO_RAIZ = 5000, TECHO_AREA = 3000;
const RAIZ_FICHEROS = ['AGENTS.md', 'CLAUDE.md', 'README.md', 'LICENSE', 'tareas.db', '.gitignore', '.gitattributes'];
const RAIZ_CARPETAS = ['sistema', 'seudo', 'docs', '.obsidian'];
const AREA_FICHEROS = ['AGENTS.md', 'CLAUDE.md'];
const AREA_CARPETAS = ['docs', 'fuentes', 'scripts', 'seudo'];
// .agents/skills: el mismo juego de skills para otras IA, como enlace a .claude/skills (nunca una copia).
const ENLACE_SKILLS = '../.claude/skills';
// Los patrones se montan por partes para que este fichero no se denuncie a si mismo.
const U = (s) => s.split('').join('');
const RUTAS_ABS = new RegExp('(^|[^\\w.~-])/(' + ['Us' + 'ers', 'ho' + 'me', 'pri' + 'vate'].join('|') + ')/[^\\s]', 'm');
const SECRETOS = [
  ['clave de Anthropic', new RegExp(U('sk-' + 'ant-') + '[A-Za-z0-9_-]{10,}')],
  ['clave privada PEM', new RegExp('-----BEGIN [A-Z ]*' + 'PRIVATE KEY-----')],
  ['token de GitHub', new RegExp('\\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})')],
  ['token de Slack', new RegExp('\\bxox[abprs]-[A-Za-z0-9-]{20,}')],
  ['clave de AWS', new RegExp('\\bAKIA[0-9A-Z]{16}\\b')],
  ['token JWT', new RegExp('\\beyJ[A-Za-z0-9_-]{10,}\\.eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}')],
  ['token largo asignado', new RegExp('(token|secret|secreto|password|contrasena|api[_-]?key|clave)["\']?\\s*[:=]\\s*["\']?[A-Za-z0-9_+/.-]{32,}', 'i')],
];

// ---------- lectura del vault ----------
function sh(args, cwd) {
  const r = spawnSync('git', args, { cwd, maxBuffer: 1 << 28 });
  return { code: r.status, out: r.stdout || Buffer.alloc(0) };
}
const esRepo = (raiz) => sh(['rev-parse', '--git-dir'], raiz).code === 0;
function recorre(raiz, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(raiz, rel), { withFileTypes: true })) {
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.name === '.git') continue;
    if (e.isDirectory()) out.push(...recorre(raiz, r)); else out.push(r);
  }
  return out;
}
// Devuelve [{ ruta, leer() }] segun el modo.
function ficheros(raiz, staged) {
  if (staged) {
    const r = sh(['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR'], raiz);
    if (r.code !== 0) throw new Uso('--staged: no es un repositorio git');
    return r.out.toString('utf8').split('\0').filter(Boolean).map((p) => ({ ruta: p, leer: () => sh(['cat-file', 'blob', ':' + p], raiz).out }));
  }
  const lista = esRepo(raiz)
    ? sh(['ls-files', '-co', '--exclude-standard', '-z'], raiz).out.toString('utf8').split('\0').filter(Boolean)
    : recorre(raiz);
  // Un enlace simbolico se lee como su destino (lo mismo que guarda git), no como el fichero o la carpeta a la que apunta.
  const existe = (a) => { try { fs.lstatSync(a); return true; } catch { return false; } };
  const leer = (a) => (fs.lstatSync(a).isSymbolicLink() ? Buffer.from(fs.readlinkSync(a)) : fs.readFileSync(a));
  return [...new Set(lista)].filter((p) => existe(path.join(raiz, p))).map((p) => ({ ruta: p, leer: () => leer(path.join(raiz, p)) }));
}

// ---------- reglas ----------
function carpetasPropias(texto) {
  const m = String(texto || '').match(/^[\s>*-]*\**Carpetas propias\**\s*:\**\s*(.+)$/im);
  if (!m) return [];
  return m[1].split(/[,;\s]+/).map((x) => x.replace(/[`*]/g, '').replace(/^\.\//, '').replace(/\/+$/, ''))
    .filter((x) => x && !x.startsWith('/') && !x.split('/').includes('..'));
}

function contexto(raiz, db) {
  const areas = db.prepare('SELECT area, ruta FROM areas').all().filter((a) => a.ruta && a.ruta !== '.')
    .sort((a, b) => b.ruta.length - a.ruta.length);
  const espacios = new Set(areas.map((a) => a.ruta.split('/')[0]));
  const abiertas = new Map();
  for (const t of db.prepare('SELECT id, area FROM tareas WHERE estado IN (' + ABIERTOS.map(() => '?').join(',') + ')').all(...ABIERTOS)) abiertas.set(String(t.id), t.area);
  return { raiz, areas, espacios, abiertas };
}

// A que area pertenece una ruta relativa: { area, ruta, resto } o { fuera: espacio } o { area: 'general', resto }.
function situa(cx, p) {
  for (const a of cx.areas) if (p.startsWith(a.ruta + '/')) return { area: a.area, ruta: a.ruta, resto: p.slice(a.ruta.length + 1) };
  const primero = p.split('/')[0];
  if (cx.espacios.has(primero) && p.includes('/')) return { fuera: primero };
  return { area: 'general', ruta: '.', resto: p };
}

function trabajoOk(cx, area, resto) {
  const partes = resto.split('/');
  if (partes.length < 3) return 'trabajo/ solo admite carpetas trabajo/<id>/ de una tarea abierta';
  const dueno = cx.abiertas.get(partes[1]);
  if (!/^\d+$/.test(partes[1]) || dueno === undefined) return 'trabajo/' + partes[1] + '/: no hay tarea abierta #' + partes[1] + ' (al cerrar la tarea se borra con git rm)';
  if (dueno !== area) return 'trabajo/' + partes[1] + '/: la tarea #' + partes[1] + ' es de ' + dueno + ', no de ' + area;
  return null;
}

function estructura(cx, p, propias) {
  const s = situa(cx, p);
  if (s.fuera) return 'en el espacio ' + s.fuera + '/ solo van carpetas de area registradas en tareas.db';
  const r = s.resto, partes = r.split('/'), primero = partes[0];
  if (primero === '.agents') return r === '.agents/skills' ? null : 'en .agents/ solo va el enlace skills -> ' + ENLACE_SKILLS;
  if (s.area === 'general') {
    if (partes.length === 1) return RAIZ_FICHEROS.includes(r) ? null : 'fichero no permitido en la raiz';
    if (RAIZ_CARPETAS.includes(primero)) return null;
    if (primero === '.claude') return (r === '.claude/settings.json' || ['skills', 'agents'].includes(partes[1]) && partes.length > 2) ? null : 'en .claude/ de la raiz solo settings.json, skills/ y agents/';
    if (primero === 'trabajo') return trabajoOk(cx, 'general', r);
    return 'carpeta no permitida en la raiz: ' + primero + '/';
  }
  if (partes.length === 1) return AREA_FICHEROS.includes(r) ? null : 'fichero no permitido en el area ' + s.area;
  if (AREA_CARPETAS.includes(primero)) return null;
  if (primero === '.claude') return (r === '.claude/settings.json' || partes[1] === 'skills' && partes.length > 2) ? null : 'en .claude/ del area solo settings.json y skills/';
  if (primero === 'trabajo') return trabajoOk(cx, s.area, r);
  if ((propias.get(s.area) || []).some((c) => r === c || r.startsWith(c + '/'))) return null;
  return 'carpeta no permitida en el area ' + s.area + ': ' + primero + '/ (si el area la opera de verdad, declarala en su AGENTS.md: "Carpetas propias: ' + primero + '/")';
}

function contenido(buf) {
  if (!buf || buf.subarray(0, 8000).includes(0)) return null; // binario
  return buf.toString('utf8');
}
function lineaDe(texto, idx) { return texto.slice(0, idx).split('\n').length; }

export function revisar({ raiz = RAIZ, ruta_db = RUTA_DB, modo = 'todo', area = null } = {}) {
  const fallos = [];
  if (!fs.existsSync(ruta_db)) return ['tareas.db: no existe'];
  const db = abrirDb({ soloLectura: true, ruta: ruta_db });
  let cx, caducadas;
  try {
    cx = contexto(raiz, db);
    caducadas = db.prepare('SELECT id, area, caduca, titulo FROM tareas WHERE caduca IS NOT NULL AND caduca < ? AND estado IN (' + ABIERTOS.map(() => '?').join(',') + ') ORDER BY area, id').all(hoy(), ...ABIERTOS);
    if (area && area !== 'general' && !cx.areas.some((a) => a.area === area)) throw new Uso('area desconocida en tareas.db: ' + area);
  } finally { db.close(); }
  const staged = modo === 'staged';
  let lista = ficheros(raiz, staged);
  const enAmbito = (p) => { if (!area) return true; const s = situa(cx, p); return s.fuera ? false : s.area === area; };
  lista = lista.filter((f) => enAmbito(f.ruta));
  const porRuta = new Map(lista.map((f) => [f.ruta, f]));
  // AGENTS.md de cada area: el preparado si lo hay, si no el del disco.
  const agentsDe = (ruta) => { const p = ruta === '.' ? 'AGENTS.md' : ruta + '/AGENTS.md'; const f = porRuta.get(p); if (f) return contenido(f.leer()); try { return fs.readFileSync(path.join(raiz, p), 'utf8'); } catch { return null; } };
  const propias = new Map(cx.areas.map((a) => [a.area, carpetasPropias(agentsDe(a.ruta))]));
  const tocadas = new Set();
  for (const f of lista) {
    const p = f.ruta;
    const s = situa(cx, p);
    if (!s.fuera) tocadas.add(s.area);
    const e = estructura(cx, p, propias);
    if (e) fallos.push(p + ': ' + e);
    if (p === 'tareas.db') continue;
    const t = contenido(f.leer());
    if (t === null) continue;
    if (path.basename(p) === 'AGENTS.md' && !s.fuera && s.resto === 'AGENTS.md') {
      const techo = s.area === 'general' ? TECHO_RAIZ : TECHO_AREA;
      const b = Buffer.byteLength(t);
      if (b > techo) fallos.push(p + ': ' + b + ' bytes (techo ' + techo + '): recortalo');
    }
    const m = RUTAS_ABS.exec(t);
    if (m) fallos.push(p + ':' + lineaDe(t, m.index + m[1].length) + ': ruta absoluta (' + m[0].slice(m[1].length, m[1].length + 12) + '...): usa rutas relativas');
    for (const [nombre, re] of SECRETOS) { const x = re.exec(t); if (x) fallos.push(p + ':' + lineaDe(t, x.index) + ': posible secreto (' + nombre + '): sacalo de lo versionado'); }
  }
  // .agents/skills: enlace simbolico a ../.claude/skills, que tiene que existir.
  for (const f of lista) {
    const s = situa(cx, f.ruta);
    if (s.fuera || s.resto !== '.agents/skills') continue;
    const malo = f.ruta + ': tiene que ser un enlace simbolico a ' + ENLACE_SKILLS + ' (arreglo: mkdir -p .agents && ln -s ' + ENLACE_SKILLS + ' .agents/skills)';
    if (staged) {
      const ls = sh(['ls-files', '-s', '--', f.ruta], raiz).out.toString('utf8');
      if (!ls.startsWith('120000 ') || f.leer().toString('utf8') !== ENLACE_SKILLS) fallos.push(malo);
    } else {
      const a = path.join(raiz, f.ruta);
      if (!fs.lstatSync(a).isSymbolicLink() || fs.readlinkSync(a) !== ENLACE_SKILLS) fallos.push(malo);
      else if (!fs.existsSync(a)) fallos.push(f.ruta + ': el enlace apunta a ' + ENLACE_SKILLS + ', que no existe');
    }
  }
  // CLAUDE.md: el de la raiz, enlace a AGENTS.md; el de un area, @AGENTS.md o enlace.
  const ENLACE = 'CLAUDE.md de la raiz: tiene que ser un enlace a AGENTS.md (las sesiones de area no cargan un @AGENTS.md de la raiz). Arreglo: ln -sf AGENTS.md CLAUDE.md';
  if (staged) {
    if (porRuta.has('CLAUDE.md')) {
      const ls = sh(['ls-files', '-s', '--', 'CLAUDE.md'], raiz).out.toString('utf8');
      if (!ls.startsWith('120000 ') || porRuta.get('CLAUDE.md').leer().toString('utf8').trim() !== 'AGENTS.md') fallos.push(ENLACE);
    }
  } else if (!area || area === 'general') {
    let ok = false;
    try { ok = fs.lstatSync(path.join(raiz, 'CLAUDE.md')).isSymbolicLink() && fs.readlinkSync(path.join(raiz, 'CLAUDE.md')) === 'AGENTS.md'; } catch { ok = false; }
    if (!ok && fs.existsSync(path.join(raiz, 'CLAUDE.md'))) fallos.push(ENLACE);
  }
  for (const f of lista) {
    const s = situa(cx, f.ruta);
    if (s.fuera || s.area === 'general' || s.resto !== 'CLAUDE.md') continue;
    const t = (staged ? f.leer() : (() => { try { return fs.readFileSync(path.join(raiz, f.ruta)); } catch { return Buffer.alloc(0); } })()).toString('utf8');
    if (!/^@AGENTS\.md\s*$/m.test(t) && t.trim() !== 'AGENTS.md') fallos.push(f.ruta + ': tiene que importar el AGENTS.md del area (una linea "@AGENTS.md")');
  }
  if (!staged) {
    const ambitos = area ? [area] : ['general', ...cx.areas.map((a) => a.area)];
    for (const a of ambitos) {
      const ruta = a === 'general' ? '.' : cx.areas.find((x) => x.area === a).ruta;
      for (const fch of ['AGENTS.md', 'CLAUDE.md']) if (!fs.existsSync(path.join(raiz, ruta, fch))) fallos.push(path.join(ruta, fch) + ': falta');
    }
  }
  const ambitoCad = staged ? tocadas : (area ? new Set([area]) : null);
  for (const t of caducadas) if (!ambitoCad || ambitoCad.has(t.area)) fallos.push('tarea #' + t.id + ' (' + t.area + ') caducada el ' + t.caduca + ': cierrala, o cambia --caduca con motivo');
  return fallos;
}

// ---------- pruebas ----------
async function prueba(rojo) {
  const d = fs.realpathSync(tmp());
  const env = { VG_RAIZ: d, VG_DB: path.join(d, 'tareas.db') };
  const tareas = path.join(path.dirname(AQUI), 'tareas.mjs');
  const t = (args, cwd = d) => ejecuta(tareas, args, { cwd, env });
  const w = (p, s) => { fs.mkdirSync(path.dirname(path.join(d, p)), { recursive: true }); fs.writeFileSync(path.join(d, p), s); };
  const rm = (p) => fs.unlinkSync(path.join(d, p));
  const orden = (args, cwd = d) => ejecuta(path.join(d, 'sistema', 'orden.mjs'), args, { cwd, env });
  // vault minimo en orden, con git y el hook
  git(['init', '-q', '-b', 'main'], d);
  git(['config', 'user.email', 'prueba@ejemplo.invalid'], d); git(['config', 'user.name', 'prueba'], d);
  for (const f of ['orden.mjs', 'lib.mjs']) w('sistema/' + f, fs.readFileSync(path.join(path.dirname(AQUI), f)));
  w('sistema/git-hooks/pre-commit', fs.readFileSync(path.join(path.dirname(AQUI), 'git-hooks', 'pre-commit')));
  fs.chmodSync(path.join(d, 'sistema/git-hooks/pre-commit'), 0o755);
  git(['config', 'core.hooksPath', 'sistema/git-hooks'], d);
  t(['area', 'general', '--descripcion', 'raiz']); t(['area', 'prueba/uno', '--descripcion', 'uno']); t(['area', 'prueba/dos', '--descripcion', 'dos']);
  w('.gitignore', '**/*.local.*\n.DS_Store\n');
  for (const p of ['', 'prueba/uno/', 'prueba/dos/']) { w(p + 'AGENTS.md', '# Reglas\n'); if (p) w(p + 'CLAUDE.md', '@AGENTS.md\n'); }
  fs.symlinkSync('AGENTS.md', path.join(d, 'CLAUDE.md'));
  w('README.md', 'x\n'); w('prueba/uno/docs/a.md', 'doc\n'); w('prueba/uno/scripts/s.mjs', '//\n'); w('prueba/uno/.claude/skills/x/SKILL.md', 'x\n');
  w('.claude/agents/ejecutora.md', 'x\n'); w('.claude/settings.json', '{}\n'); w('.claude/skills/y/SKILL.md', 'y\n');
  const ok = (r, msg) => afirma(r.code === 0, msg + ': ' + r.out);
  const mal = (r, re, msg) => afirma(r.code === 1 && re.test(r.out), msg + ': ' + r.out);
  const ABS = '/' + 'Users/alguien/x';
  const casos = [
    ['vault en orden: --todo sale 0', () => ok(orden(['--todo']), 'limpio')],
    ['fichero suelto en la raiz falla', () => { w('notas.md', 'x\n'); mal(orden(['--todo']), /notas\.md: fichero no permitido en la raiz/, 'suelto'); rm('notas.md'); }],
    ['carpeta no declarada en un area falla; declarada en "Carpetas propias" pasa', () => {
      w('prueba/uno/config/a.yaml', 'a: 1\n'); mal(orden(['--todo']), /prueba\/uno\/config\/a\.yaml: carpeta no permitida/, 'no declarada');
      w('prueba/uno/AGENTS.md', '# Reglas\nCarpetas propias: `config/`, otra/\n'); ok(orden(['--todo']), 'declarada');
      w('prueba/uno/AGENTS.md', '# Reglas\n'); rm('prueba/uno/config/a.yaml'); }],
    ['carpeta sin area registrada dentro de un espacio falla', () => { w('prueba/tres/AGENTS.md', 'x\n'); mal(orden(['--todo']), /solo van carpetas de area registradas/, 'sin area'); rm('prueba/tres/AGENTS.md'); }],
    ['trabajo/<id> de tarea abierta pasa; cerrada o de otra area falla', () => {
      t(['nueva', '--titulo', 'Una'], path.join(d, 'prueba/uno'));
      w('prueba/uno/trabajo/1/plan.md', 'p\n'); ok(orden(['--todo']), 'abierta');
      w('prueba/dos/trabajo/1/plan.md', 'p\n'); mal(orden(['--todo']), /prueba\/dos\/trabajo\/1\/plan\.md: .*es de prueba\/uno/, 'otra area'); rm('prueba/dos/trabajo/1/plan.md');
      t(['cerrar', '1', '--resultado', 'hecho'], path.join(d, 'prueba/uno')); mal(orden(['--todo']), /no hay tarea abierta #1/, 'cerrada'); rm('prueba/uno/trabajo/1/plan.md'); }],
    ['AGENTS.md por encima del techo falla (area 3000, raiz 5000)', () => {
      w('prueba/uno/AGENTS.md', 'a'.repeat(3001)); mal(orden(['--todo']), /prueba\/uno\/AGENTS\.md: 3001 bytes \(techo 3000\)/, 'area');
      w('prueba/uno/AGENTS.md', '# Reglas\n'); w('AGENTS.md', 'a'.repeat(4999)); ok(orden(['--todo']), 'raiz bajo techo');
      w('AGENTS.md', 'a'.repeat(5001)); mal(orden(['--todo']), /- AGENTS\.md: 5001 bytes \(techo 5000\)/, 'raiz'); w('AGENTS.md', '# Reglas\n'); }],
    ['ruta absoluta en texto falla; una URL con /home/ no', () => {
      w('prueba/uno/docs/b.md', 'ver https://ejemplo.org/home/x\n'); ok(orden(['--todo']), 'url');
      w('prueba/uno/docs/b.md', 'linea\nabre ' + ABS + '\n'); mal(orden(['--todo']), /prueba\/uno\/docs\/b\.md:2: ruta absoluta/, 'abs'); rm('prueba/uno/docs/b.md'); }],
    ['secretos fallan (clave de Anthropic, PEM, JWT)', () => {
      w('prueba/uno/docs/c.md', 'k=' + 'sk-' + 'ant-' + 'a1'.repeat(20) + '\n'); mal(orden(['--todo']), /posible secreto \(clave de Anthropic\)/, 'sk');
      w('prueba/uno/docs/c.md', '-----BEGIN ' + 'OPENSSH PRIVATE KEY-----\n'); mal(orden(['--todo']), /clave privada PEM/, 'pem');
      w('prueba/uno/docs/c.md', 'eyJ' + 'h'.repeat(20) + '.eyJ' + 'p'.repeat(30) + '.' + 's'.repeat(40) + '\n'); mal(orden(['--todo']), /token JWT/, 'jwt'); rm('prueba/uno/docs/c.md'); }],
    ['lo ignorado (*.local.*) no se revisa', () => { w('prueba/uno/x.local.md', ABS + '\n'); ok(orden(['--todo']), 'ignorado'); rm('prueba/uno/x.local.md'); }],
    ['tarea caducada falla; --area de otra area no la ve', () => {
      t(['nueva', '--titulo', 'Vieja', '--caduca', '2000-01-01'], path.join(d, 'prueba/uno'));
      mal(orden(['--todo']), /tarea #2 \(prueba\/uno\) caducada el 2000-01-01/, 'caducada'); ok(orden(['--area', 'prueba/dos']), 'otra area');
      mal(orden([], path.join(d, 'prueba/uno')), /caducada/, 'area por cwd'); t(['cerrar', '2', '--resultado', 'ya no aplica', '--descartada'], path.join(d, 'prueba/uno')); }],
    ['seudo/ vale en un area y en la raiz', () => { w('prueba/uno/seudo/f.md', '---\norigen: Archivo/x.pdf\n---\n'); w('seudo/g.md', 'g\n'); ok(orden(['--todo']), 'seudo'); rm('prueba/uno/seudo/f.md'); rm('seudo/g.md'); }],
    ['.agents/skills: enlace a ../.claude/skills vale; copia, otro destino u otra cosa en .agents/ fallan', () => {
      fs.mkdirSync(path.join(d, '.agents')); fs.symlinkSync('../.claude/skills', path.join(d, '.agents/skills'));
      fs.mkdirSync(path.join(d, 'prueba/uno/.agents')); fs.symlinkSync('../.claude/skills', path.join(d, 'prueba/uno/.agents/skills'));
      ok(orden(['--todo']), 'enlaces');
      fs.unlinkSync(path.join(d, 'prueba/uno/.agents/skills')); fs.symlinkSync('../docs', path.join(d, 'prueba/uno/.agents/skills'));
      mal(orden(['--todo']), /prueba\/uno\/\.agents\/skills: tiene que ser un enlace simbolico a \.\.\/\.claude\/skills/, 'otro destino');
      fs.unlinkSync(path.join(d, 'prueba/uno/.agents/skills'));
      fs.mkdirSync(path.join(d, 'prueba/dos/.agents'), { recursive: true }); fs.symlinkSync('../.claude/skills', path.join(d, 'prueba/dos/.agents/skills'));
      mal(orden(['--todo']), /prueba\/dos\/\.agents\/skills: el enlace apunta a \.\.\/\.claude\/skills, que no existe/, 'colgante');
      fs.unlinkSync(path.join(d, 'prueba/dos/.agents/skills')); fs.rmdirSync(path.join(d, 'prueba/dos/.agents'));
      w('prueba/uno/.agents/skills/x/SKILL.md', 'copia\n'); mal(orden(['--todo']), /en \.agents\/ solo va el enlace/, 'copia');
      rm('prueba/uno/.agents/skills/x/SKILL.md'); fs.rmdirSync(path.join(d, 'prueba/uno/.agents/skills/x')); fs.rmdirSync(path.join(d, 'prueba/uno/.agents/skills'));
      fs.symlinkSync('../.claude/skills', path.join(d, 'prueba/uno/.agents/skills'));
      w('.agents/otra.md', 'x\n'); mal(orden(['--todo']), /\.agents\/otra\.md: en \.agents\/ solo va el enlace/, 'otra'); rm('.agents/otra.md');
      ok(orden(['--todo']), 'arreglado'); }],
    ['--area solo mira su area', () => { w('prueba/dos/basura.txt', 'x\n'); ok(orden(['--area', 'prueba/uno']), 'uno'); mal(orden(['--area', 'prueba/dos']), /basura\.txt/, 'dos'); rm('prueba/dos/basura.txt'); }],
    ['CLAUDE.md de la raiz que no es enlace falla; CLAUDE.md de area sin @AGENTS.md falla', () => {
      rm('CLAUDE.md'); w('CLAUDE.md', '@AGENTS.md\n'); mal(orden(['--todo']), /CLAUDE\.md de la raiz: tiene que ser un enlace/, 'raiz');
      rm('CLAUDE.md'); fs.symlinkSync('AGENTS.md', path.join(d, 'CLAUDE.md'));
      w('prueba/uno/CLAUDE.md', 'nada\n'); mal(orden(['--todo']), /prueba\/uno\/CLAUDE\.md: tiene que importar/, 'area');
      w('prueba/uno/CLAUDE.md', '@AGENTS.md\n'); ok(orden(['--todo']), 'arreglado'); }],
    ['--staged usa el contenido del index y solo lo preparado', () => {
      ok(orden(['--todo']), 'previo');
      git(['add', '-A'], d); ok(orden(['--staged']), 'staged limpio');
      w('prueba/uno/docs/d.md', ABS + '\n'); git(['add', 'prueba/uno/docs/d.md'], d); w('prueba/uno/docs/d.md', 'arreglado\n');
      mal(orden(['--staged']), /docs\/d\.md:1: ruta absoluta/, 'index'); git(['add', 'prueba/uno/docs/d.md'], d); ok(orden(['--staged']), 'arreglado en el index'); }],
    ['--staged: CLAUDE.md de la raiz convertido en fichero no pasa', () => {
      rm('CLAUDE.md'); w('CLAUDE.md', '@AGENTS.md\n'); git(['add', 'CLAUDE.md'], d); mal(orden(['--staged']), /tiene que ser un enlace/, 'staged');
      rm('CLAUDE.md'); fs.symlinkSync('AGENTS.md', path.join(d, 'CLAUDE.md')); git(['add', 'CLAUDE.md'], d); ok(orden(['--staged']), 'enlace en el index'); }],
    ['--staged: .agents/skills con otro destino no pasa', () => {
      const l = path.join(d, 'prueba/uno/.agents/skills');
      fs.unlinkSync(l); fs.symlinkSync('../docs', l); git(['add', 'prueba/uno/.agents/skills'], d);
      mal(orden(['--staged']), /prueba\/uno\/\.agents\/skills: tiene que ser un enlace simbolico/, 'staged');
      fs.unlinkSync(l); fs.symlinkSync('../.claude/skills', l); git(['add', 'prueba/uno/.agents/skills'], d); ok(orden(['--staged']), 'enlace bueno en el index'); }],
    ['el hook pre-commit bloquea el commit y deja pasar el bueno', () => {
      w('suelto.txt', 'x\n'); git(['add', 'suelto.txt'], d);
      const r = git(['commit', '-q', '-m', 'malo'], d); afirma(r.code !== 0 && /suelto\.txt/.test(r.err + r.out), 'commit malo paso: ' + r.err);
      git(['rm', '-q', '--cached', 'suelto.txt'], d); rm('suelto.txt');
      const b = git(['commit', '-q', '-m', 'bueno'], d); afirma(b.code === 0, 'commit bueno fallo: ' + b.err + b.out); }],
  ];
  await bateria('orden.mjs', casos, rojo);
  limpiaTmp(d);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(AQUI)) {
  try {
    const p = parsea(process.argv.slice(2), ['todo', 'staged', 'prueba', 'rojo', 'ayuda']);
    if (val(p, 'ayuda')) console.log(AYUDA);
    else if (val(p, 'prueba')) await prueba(!!val(p, 'rojo'));
    else {
      let modo = val(p, 'staged') ? 'staged' : 'todo', area = val(p, 'area') || null;
      if (val(p, 'staged') && area) throw new Uso('--staged no se combina con --area');
      if (!val(p, 'todo') && !val(p, 'staged') && !area) {
        const db = abrirDb({ soloLectura: true }); let r; try { r = areaDeCwd(db); } finally { db.close(); }
        if (!r) throw new Uso('sin rol en este directorio: usa --area <a> o --todo');
        area = r.area;
      }
      const f = revisar({ modo, area });
      if (f.length) { console.log('[ORDEN] ' + f.length + ' fallo(s):\n' + f.map((x) => '  - ' + x).join('\n')); process.exitCode = 1; }
      else console.log('[OK] orden (' + (modo === 'staged' ? 'staged' : area || 'todo') + ')');
    }
  } catch (e) {
    if (e instanceof Uso) { console.error('orden.mjs: ' + e.message + '\n' + AYUDA); process.exitCode = 2; }
    else throw e;
  }
}
