#!/usr/bin/env node
// crear.mjs (skill area-nueva): crea <espacio>/<area>/ desde sistema/plantilla-AGENTS-area.md y la da de alta en tareas.db.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = fileURLToPath(import.meta.url);
const SISTEMA = path.resolve(path.dirname(AQUI), '../../../sistema');
const { RAIZ, parsea, val, bateria, afirma, tmp, limpiaTmp, ejecuta } = await import(path.join(SISTEMA, 'lib.mjs'));
const TAREAS = path.join(SISTEMA, 'tareas.mjs');

const AYUDA = `Uso: node "\${CLAUDE_SKILL_DIR}/crear.mjs" <espacio>/<area> --descripcion "D" [--sesion NOMBRE]
Crea <espacio>/<area>/ con AGENTS.md (de sistema/plantilla-AGENTS-area.md: sustituye {{area}}, {{descripcion}} y {{sesion}}),
CLAUDE.md ("@AGENTS.md") y .claude/settings.json (el de la raiz con sus hooks apuntando a ../../sistema/),
y la da de alta con tareas.mjs area. No crea carpetas vacias: docs/, fuentes/, scripts/ y trabajo/ nacen con su primer fichero.
Se niega si el nombre no es <espacio>/<area> en minusculas, si la carpeta ya tiene AGENTS.md o si el area ya existe en la base.
No commitea. --prueba [--rojo] | --ayuda`;

function sale(msg) { console.log(msg); process.exit(1); }

export function crear(argv) {
  const p = parsea(argv);
  const area = p._[0];
  const desc = val(p, 'descripcion');
  if (!area || !desc) sale('uso: crear.mjs <espacio>/<area> --descripcion "D" (--ayuda)');
  if (!/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/.test(area)) sale('nombre invalido: tiene que ser <espacio>/<area> en minusculas, cifras y guiones');
  const sesion = val(p, 'sesion') || area.split('/')[1];
  const dir = path.join(RAIZ, area);
  if (fs.existsSync(path.join(dir, 'AGENTS.md'))) sale(area + ' ya tiene AGENTS.md: no se pisa');
  const plantilla = path.join(RAIZ, 'sistema', 'plantilla-AGENTS-area.md');
  if (!fs.existsSync(plantilla)) sale('falta sistema/plantilla-AGENTS-area.md');
  const ya = ejecuta(TAREAS, ['sql', 'SELECT area FROM areas WHERE area = ' + "'" + area + "'"], { cwd: RAIZ });
  if (ya.code === 0 && ya.stdout.includes(area)) sale(area + ' ya esta dada de alta en tareas.db');
  const sust = (s) => s.replace(/\{\{\s*area\s*\}\}/gi, area).replace(/\{\{\s*descripcion\s*\}\}/gi, desc).replace(/\{\{\s*sesion\s*\}\}/gi, sesion);
  const agents = sust(fs.readFileSync(plantilla, 'utf8'));
  if (Buffer.byteLength(agents) > 3000) sale('el AGENTS.md resultante pasa de 3.000 bytes: acorta la plantilla o la descripcion');
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), agents);
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '@AGENTS.md\n');
  const raizSet = path.join(RAIZ, '.claude', 'settings.json');
  if (fs.existsSync(raizSet)) {
    const s = JSON.parse(fs.readFileSync(raizSet, 'utf8'));
    // los hooks de la raiz (arranque y privacidad), con la ruta a sistema/ vista desde el area
    const arriba = (v) => (typeof v === 'string' ? v.split('${CLAUDE_PROJECT_DIR}/sistema/').join('${CLAUDE_PROJECT_DIR}/../../sistema/')
      : Array.isArray(v) ? v.map(arriba) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, arriba(x)])) : v);
    s.hooks = arriba(s.hooks || {});
    if (!(s.hooks.SessionStart || []).length) s.hooks.SessionStart = [{ hooks: [{ type: 'command', command: 'node "${CLAUDE_PROJECT_DIR}/../../sistema/arranque.mjs"' }] }];
    // un area no edita el nucleo comun
    if (s.permissions && Array.isArray(s.permissions.deny) && !s.permissions.deny.includes('Edit(//**/sistema/**)')) s.permissions.deny.push('Edit(//**/sistema/**)');
    fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), JSON.stringify(s, null, 2) + '\n');
  }
  const r = ejecuta(TAREAS, ['area', area, '--descripcion', desc, '--sesion', sesion], { cwd: RAIZ });
  if (r.code !== 0) sale('tareas.mjs area falla: ' + r.out);
  console.log(r.out.trim());
  console.log('creados: ' + area + '/AGENTS.md, CLAUDE.md' + (fs.existsSync(raizSet) ? ', .claude/settings.json' : '') + '. Falta: commit por pathspec (' + area + ' tareas.db) y abrir su pestana en Herdr.');
}

async function prueba(rojo) {
  const d = tmp();
  const env = { VG_RAIZ: d, VG_DB: path.join(d, 'tareas.db') };
  fs.mkdirSync(path.join(d, 'sistema'), { recursive: true });
  fs.mkdirSync(path.join(d, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(d, '.claude', 'settings.json'), JSON.stringify({ permissions: { deny: ['Bash(rm -rf:*)'] }, hooks: { SessionStart: [], PostToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'node "${CLAUDE_PROJECT_DIR}/sistema/privacidad/hook.mjs" post' }] }] } }));
  ejecuta(TAREAS, ['area', 'general', '--descripcion', 'raiz'], { cwd: d, env });
  const c = (a) => ejecuta(AQUI, a, { cwd: d, env });
  const casos = [
    ['sin plantilla: se niega', () => { const r = c(['prueba/nueva', '--descripcion', 'x']); afirma(r.code === 1 && /falta sistema\/plantilla/.test(r.out) && !fs.existsSync(path.join(d, 'prueba', 'nueva')), r.out); }],
    ['nombre invalido: se niega', () => { fs.writeFileSync(path.join(d, 'sistema', 'plantilla-AGENTS-area.md'), '# {{area}}\n\n{{descripcion}}\n'); const r = c(['Prueba/Nueva Area', '--descripcion', 'x']); afirma(r.code === 1 && /nombre invalido/.test(r.out), r.out); }],
    ['crea el area y la da de alta', () => { const r = c(['prueba/nueva', '--descripcion', 'Area de prueba']);
      const ag = fs.readFileSync(path.join(d, 'prueba', 'nueva', 'AGENTS.md'), 'utf8');
      const st = JSON.parse(fs.readFileSync(path.join(d, 'prueba', 'nueva', '.claude', 'settings.json'), 'utf8'));
      const ar = ejecuta(TAREAS, ['areas'], { cwd: d, env }).out;
      afirma(r.code === 0 && ag === '# prueba/nueva\n\nArea de prueba\n' && fs.readFileSync(path.join(d, 'prueba', 'nueva', 'CLAUDE.md'), 'utf8') === '@AGENTS.md\n'
        && st.permissions.deny[0] === 'Bash(rm -rf:*)' && st.permissions.deny.includes('Edit(//**/sistema/**)') && /\.\.\/\.\.\/sistema\/arranque\.mjs/.test(st.hooks.SessionStart[0].hooks[0].command)
        && st.hooks.PostToolUse[0].hooks[0].command === 'node "${CLAUDE_PROJECT_DIR}/../../sistema/privacidad/hook.mjs" post'
        && /prueba\/nueva \| prueba\/nueva \| sesion nueva/.test(ar), r.out + ar); }],
    ['el rol por cwd ya es el area nueva', () => { const r = ejecuta(TAREAS, ['siguiente'], { cwd: path.join(d, 'prueba', 'nueva'), env }); afirma(r.code === 0, r.out); }],
    ['segunda vez: no pisa', () => { const r = c(['prueba/nueva', '--descripcion', 'otra']); afirma(r.code === 1 && /ya tiene AGENTS\.md/.test(r.out), r.out); }],
  ];
  await bateria('crear.mjs', casos, rojo);
  limpiaTmp(d);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(AQUI)) {
  const a = process.argv.slice(2);
  if (a.includes('--ayuda')) console.log(AYUDA);
  else if (a.includes('--prueba')) await prueba(a.includes('--rojo'));
  else crear(a);
}
