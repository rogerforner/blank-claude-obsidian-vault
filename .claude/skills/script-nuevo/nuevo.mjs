#!/usr/bin/env node
// nuevo.mjs (skill script-nuevo): crea scripts/<nombre>.mjs del area con --ayuda y --prueba, y lo apunta en el AGENTS.md del area.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = fileURLToPath(import.meta.url);
const SISTEMA = path.resolve(path.dirname(AQUI), '../../../sistema');
const { RAIZ, abrirDb, areaDeCwd, parsea, val, bateria, afirma, tmp, limpiaTmp, ejecuta } = await import(path.join(SISTEMA, 'lib.mjs'));

const AYUDA = `Uso: node "\${CLAUDE_SKILL_DIR}/nuevo.mjs" <nombre> --que "lo que hace, una linea" [--area <espacio>/<area>]
Crea <area>/scripts/<nombre>.mjs (nombre en minusculas, cifras y guiones) con el esqueleto comun: --ayuda, --prueba [--rojo]
con la bateria de sistema/lib.mjs en un temporal, y la orden principal por rellenar. Lo apunta en el AGENTS.md del area,
seccion "## Scripts" (la crea si falta), y avisa si el AGENTS.md pasa de 3.000 bytes. El area sale del cwd o de --area.
Se niega si el script ya existe. No commitea. --prueba [--rojo] | --ayuda`;

function sale(msg) { console.log(msg); process.exit(1); }

function esqueleto(nombre, que, libRel) {
  return `#!/usr/bin/env node
// ${nombre}.mjs: ${que}
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsea, bateria, afirma, tmp, limpiaTmp, ejecuta } from '${libRel}';

const AQUI = fileURLToPath(import.meta.url);
const AYUDA = 'Uso: node scripts/${nombre}.mjs [opciones]\\n${que.replace(/'/g, "\\'")}\\n--prueba [--rojo] | --ayuda';

export function principal(argv) {
  const p = parsea(argv);
  // TODO: la operacion repetida, determinista y con salida corta.
  return 'hecho';
}

async function prueba(rojo) {
  const d = tmp();
  const casos = [
    // TODO: un caso por comportamiento, y al menos uno que falle si la operacion se rompe.
    ['responde', () => { const r = ejecuta(AQUI, [], { cwd: d }); afirma(r.code === 0 && /hecho/.test(r.out), r.out); }],
  ];
  await bateria('${nombre}.mjs', casos, rojo);
  limpiaTmp(d);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(AQUI)) {
  const a = process.argv.slice(2);
  if (a.includes('--ayuda')) console.log(AYUDA);
  else if (a.includes('--prueba')) await prueba(a.includes('--rojo'));
  else console.log(principal(a));
}
`;
}

function nuevo(argv) {
  const p = parsea(argv);
  const nombre = p._[0];
  const que = val(p, 'que');
  if (!nombre || !que) sale('uso: nuevo.mjs <nombre> --que "lo que hace" (--ayuda)');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(nombre)) sale('nombre invalido: minusculas, cifras y guiones, sin .mjs');
  const db = abrirDb({ soloLectura: true });
  let ar;
  try {
    const forzada = val(p, 'area');
    ar = forzada ? db.prepare('SELECT area, ruta FROM areas WHERE area = ?').get(forzada) : areaDeCwd(db, process.env.CLAUDE_PROJECT_DIR || process.cwd());
  } finally { db.close(); }
  if (!ar) sale('sin area: abre la sesion en un area o usa --area');
  const dir = path.join(RAIZ, ar.ruta, 'scripts');
  const f = path.join(dir, nombre + '.mjs');
  if (fs.existsSync(f)) sale(path.relative(RAIZ, f) + ' ya existe: no se pisa');
  let libRel = path.relative(dir, path.join(RAIZ, 'sistema', 'lib.mjs')).split(path.sep).join('/');
  if (!libRel.startsWith('.')) libRel = './' + libRel;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(f, esqueleto(nombre, que, libRel));
  const ag = path.join(RAIZ, ar.ruta, 'AGENTS.md');
  let t = fs.existsSync(ag) ? fs.readFileSync(ag, 'utf8') : '';
  const linea = '- \`scripts/' + nombre + '.mjs\`: ' + que;
  if (/^## Scripts\s*$/m.test(t)) {
    const i = t.search(/^## Scripts\s*$/m);
    const fin = t.indexOf('\n## ', i + 1);
    const corte = fin < 0 ? t.length : fin;
    const antes = t.slice(0, corte).replace(/\n*$/, '\n');
    t = antes + linea + '\n' + (fin < 0 ? '' : '\n' + t.slice(corte + 1));
  } else t = t.replace(/\n*$/, '\n') + (t ? '\n' : '') + '## Scripts\n' + linea + '\n';
  fs.writeFileSync(ag, t);
  console.log('creado ' + path.relative(RAIZ, f) + ' y apuntado en ' + path.relative(RAIZ, ag) + '. Rellena los TODO, corre --prueba y --prueba --rojo.');
  if (Buffer.byteLength(t) > 3000) console.log('AVISO: ' + path.relative(RAIZ, ag) + ' pasa de 3.000 bytes (' + Buffer.byteLength(t) + '): acortalo.');
}

async function prueba(rojo) {
  const d = tmp();
  const env = { VG_RAIZ: d, VG_DB: path.join(d, 'tareas.db') };
  fs.mkdirSync(path.join(d, 'sistema'), { recursive: true });
  fs.copyFileSync(path.join(SISTEMA, 'lib.mjs'), path.join(d, 'sistema', 'lib.mjs'));
  const uno = path.join(d, 'prueba', 'uno');
  fs.mkdirSync(uno, { recursive: true });
  fs.writeFileSync(path.join(uno, 'AGENTS.md'), '# prueba/uno\n\n## Scripts\n- `scripts/viejo.mjs`: otro\n\n## Reglas\n- una\n');
  const T = path.join(SISTEMA, 'tareas.mjs');
  ejecuta(T, ['area', 'general', '--descripcion', 'raiz'], { cwd: d, env }); ejecuta(T, ['area', 'prueba/uno', '--descripcion', 'uno'], { cwd: d, env });
  const c = (a, cwd = uno) => ejecuta(AQUI, a, { cwd, env: { ...env, CLAUDE_PROJECT_DIR: '' } });
  const nuevoF = path.join(uno, 'scripts', 'contar.mjs');
  const casos = [
    ['nombre invalido: se niega', () => { const r = c(['Contar.mjs', '--que', 'x']); afirma(r.code === 1 && /nombre invalido/.test(r.out), r.out); }],
    ['fuera de un area: se niega', () => { const r = c(['contar', '--que', 'x'], path.join(d, 'prueba')); afirma(r.code === 1 && /sin area/.test(r.out), r.out); }],
    ['crea el script y lo apunta en su seccion', () => { const r = c(['contar', '--que', 'Cuenta cosas']); const ag = fs.readFileSync(path.join(uno, 'AGENTS.md'), 'utf8');
      afirma(r.code === 0 && fs.existsSync(nuevoF) && /- `scripts\/viejo\.mjs`: otro\n- `scripts\/contar\.mjs`: Cuenta cosas\n\n## Reglas/.test(ag), r.out + ag); }],
    ['el esqueleto pasa su --prueba y da --ayuda', () => { const r = ejecuta(nuevoF, ['--prueba'], { cwd: uno }); const h = ejecuta(nuevoF, ['--ayuda'], { cwd: uno });
      afirma(r.code === 0 && /1\/1 casos/.test(r.out) && /Cuenta cosas/.test(h.out), r.out + h.out); }],
    ['el esqueleto falla en --rojo', () => { const r = ejecuta(nuevoF, ['--prueba', '--rojo'], { cwd: uno }); afirma(r.code === 3, r.out); }],
    ['segunda vez: no pisa', () => { const r = c(['contar', '--que', 'x']); afirma(r.code === 1 && /ya existe/.test(r.out), r.out); }],
  ];
  await bateria('nuevo.mjs', casos, rojo);
  limpiaTmp(d);
}

const a = process.argv.slice(2);
if (a.includes('--ayuda')) console.log(AYUDA);
else if (a.includes('--prueba')) await prueba(a.includes('--rojo'));
else nuevo(a);
