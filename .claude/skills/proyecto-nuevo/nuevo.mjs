#!/usr/bin/env node
// nuevo.mjs (skill proyecto-nuevo): prepara un repositorio de codigo FUERA del vault con el perfil proyecto (ligero).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = fileURLToPath(import.meta.url);
const SISTEMA = path.resolve(path.dirname(AQUI), '../../../sistema');
const { RAIZ, parsea, val, bateria, afirma, tmp, limpiaTmp, ejecuta, git } = await import(path.join(SISTEMA, 'lib.mjs'));

const AYUDA = `Uso: node "\${CLAUDE_SKILL_DIR}/nuevo.mjs" <carpeta> --nombre N --descripcion "D" [--push-libre]
Prepara <carpeta> (fuera del vault; se crea si falta) como proyecto de codigo con el perfil ligero:
AGENTS.md (de sistema/plantilla-AGENTS-proyecto.md: {{nombre}}, {{descripcion}}, {{push}}), CLAUDE.md ("@AGENTS.md"),
.claude/settings.json (sin hooks del vault ni filtro de privacidad; mantiene las denegaciones de credenciales, Archivo, mapa,
segundo proveedor, sudo y rm -rf; git push y git remote add denegados salvo --push-libre), .gitignore con .env* y settings.local.json,
y git init si no es repositorio. Se niega dentro del vault o si ya hay AGENTS.md, CLAUDE.md o .claude/settings.json. No commitea.
--prueba [--rojo] | --ayuda`;

const PUSH = ['Bash(git push:*)', 'PowerShell(git push:*)', 'Bash(git remote add:*)', 'PowerShell(git remote add:*)'];
// Del perfil del vault solo se quedan las denegaciones que protegen credenciales, datos personales y el sistema; fuera, lo que frena programar.
const FUERA = /^(Bash\(curl|Bash\(wget|PowerShell\(Invoke-|Workflow$|ScheduleWakeup$|ReportFindings$|mcp__claude_ai_)/;

function sale(msg) { console.log(msg); process.exit(1); }
const dentro = (hijo, padre) => { const r = path.relative(padre, hijo); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
const real = (p) => { let x = path.resolve(p); const resto = []; while (!fs.existsSync(x)) { resto.unshift(path.basename(x)); x = path.dirname(x); } return path.join(fs.realpathSync(x), ...resto); };

export function settingsProyecto(raiz, pushLibre) {
  const s = JSON.parse(fs.readFileSync(path.join(raiz, '.claude', 'settings.json'), 'utf8'));
  const deny = (s.permissions?.deny || []).filter((d) => !FUERA.test(d) && !(pushLibre && PUSH.includes(d)));
  if (!pushLibre) for (const d of PUSH) if (!deny.includes(d)) deny.push(d);
  const o = { permissions: { defaultMode: 'bypassPermissions', deny } };
  for (const k of ['model', 'effortLevel', 'modelSettings', 'outputStyle', 'attribution', 'deniedMcpServers']) if (s[k] !== undefined) o[k] = s[k];
  o.env = { CLAUDE_CODE_DISABLE_FAST_MODE: '1' };
  return o;
}

export function nuevo(argv) {
  const p = parsea(argv, ['push-libre']);
  const carpeta = p._[0]; const nombre = val(p, 'nombre'); const desc = val(p, 'descripcion');
  if (!carpeta || !nombre || !desc) sale('uso: nuevo.mjs <carpeta> --nombre N --descripcion "D" (--ayuda)');
  const dir = real(carpeta.replace(/^~(?=\/|$)/, os.homedir()));
  if (dentro(dir, fs.realpathSync(RAIZ))) sale('la carpeta esta dentro del vault: un proyecto de codigo vive fuera, en su propio repositorio');
  for (const f of ['AGENTS.md', 'CLAUDE.md', path.join('.claude', 'settings.json')]) if (fs.existsSync(path.join(dir, f))) sale(f + ' ya existe en la carpeta: no se pisa');
  const plantilla = path.join(SISTEMA, 'plantilla-AGENTS-proyecto.md');
  const pushLibre = !!p.f['push-libre'];
  const agents = fs.readFileSync(plantilla, 'utf8').replace(/\{\{nombre\}\}/g, nombre).replace(/\{\{descripcion\}\}/g, desc)
    .replace(/\{\{push\}\}/g, pushLibre ? ' El push al remoto está autorizado por el director: no para.' : ' También el push a un remoto.');
  if (Buffer.byteLength(agents) > 3000) sale('el AGENTS.md resultante pasa de 3.000 bytes: acorta la descripcion');
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), agents);
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '@AGENTS.md\n');
  fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), JSON.stringify(settingsProyecto(RAIZ, pushLibre), null, 2) + '\n');
  const gi = path.join(dir, '.gitignore');
  const prev = fs.existsSync(gi) ? fs.readFileSync(gi, 'utf8') : '';
  const faltan = ['.env*', '.claude/settings.local.json'].filter((l) => !prev.split('\n').includes(l));
  if (faltan.length) fs.writeFileSync(gi, prev + (prev && !prev.endsWith('\n') ? '\n' : '') + faltan.join('\n') + '\n');
  const esRepo = git(['rev-parse', '--is-inside-work-tree'], dir).out === 'true';
  if (!esRepo) { const g = git(['init', '-b', 'main'], dir); if (g.code !== 0) sale('git init falla: ' + g.err); }
  console.log('proyecto ' + nombre + ' preparado (' + (esRepo ? 'repositorio existente' : 'git init') + (pushLibre ? ', push libre' : ', push denegado') + '). Falta: completar "Dónde está cada cosa" en AGENTS.md y abrir la sesión en esa carpeta.');
}

async function prueba(rojo) {
  const d = tmp(); const fuera = tmp();
  const env = { VG_RAIZ: d, VG_DB: path.join(d, 'tareas.db') };
  fs.mkdirSync(path.join(d, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(d, 'sistema'), { recursive: true });
  fs.copyFileSync(path.join(SISTEMA, 'plantilla-AGENTS-proyecto.md'), path.join(d, 'sistema', 'plantilla-AGENTS-proyecto.md'));
  fs.writeFileSync(path.join(d, '.claude', 'settings.json'), JSON.stringify({ model: 'opus', attribution: { commit: '', pr: '' },
    permissions: { defaultMode: 'bypassPermissions', deny: ['Read(~/.ssh/**)', 'Bash(git push:*)', 'Bash(curl:*)', 'Workflow', 'Read(~/Documents/Archivo/**)', 'Bash(agy:*)'] },
    hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'node x/privacidad/hook.mjs pre' }] }] }, skillOverrides: { simplify: 'off' } }));
  const c = (a) => ejecuta(AQUI, a, { cwd: d, env });
  const web = path.join(fuera, 'web');
  const casos = [
    ['dentro del vault: se niega', () => { const r = c([path.join(d, 'proyectos', 'web'), '--nombre', 'web', '--descripcion', 'x']); afirma(r.code === 1 && /dentro del vault/.test(r.out) && !fs.existsSync(path.join(d, 'proyectos')), r.out); }],
    ['crea el proyecto fuera, sin hooks y con push denegado', () => {
      const r = c([web, '--nombre', 'web', '--descripcion', 'Web de prueba']);
      const st = JSON.parse(fs.readFileSync(path.join(web, '.claude', 'settings.json'), 'utf8'));
      const ag = fs.readFileSync(path.join(web, 'AGENTS.md'), 'utf8');
      afirma(r.code === 0 && st.hooks === undefined && st.skillOverrides === undefined && st.permissions.deny.includes('Bash(git push:*)')
        && st.permissions.deny.includes('Read(~/Documents/Archivo/**)') && st.permissions.deny.includes('Bash(agy:*)') && st.permissions.deny.includes('Read(~/.ssh/**)')
        && !st.permissions.deny.includes('Bash(curl:*)') && !st.permissions.deny.includes('Workflow') && st.env.CLAUDE_CODE_DISABLE_FAST_MODE === '1'
        && /^# web\n\nWeb de prueba\n/.test(ag) && /También el push a un remoto\./.test(ag) && !/\{\{/.test(ag)
        && fs.readFileSync(path.join(web, 'CLAUDE.md'), 'utf8') === '@AGENTS.md\n' && fs.existsSync(path.join(web, '.git'))
        && /^\.env\*$/m.test(fs.readFileSync(path.join(web, '.gitignore'), 'utf8')), r.out + JSON.stringify(st)); }],
    ['segunda vez: no pisa', () => { const r = c([web, '--nombre', 'web', '--descripcion', 'otra']); afirma(r.code === 1 && /no se pisa/.test(r.out), r.out); }],
    ['--push-libre: sin denegacion de push y lo dice el AGENTS.md', () => {
      const w2 = path.join(fuera, 'web2'); const r = c([w2, '--nombre', 'web2', '--descripcion', 'x', '--push-libre']);
      const st = JSON.parse(fs.readFileSync(path.join(w2, '.claude', 'settings.json'), 'utf8'));
      afirma(r.code === 0 && !st.permissions.deny.some((x) => /git push|remote add/.test(x)) && /push al remoto está autorizado/.test(fs.readFileSync(path.join(w2, 'AGENTS.md'), 'utf8')), r.out); }],
    ['repositorio existente: no reinicia git y respeta su .gitignore', () => {
      const w3 = path.join(fuera, 'web3'); fs.mkdirSync(w3); git(['init', '-b', 'dev'], w3); fs.writeFileSync(path.join(w3, '.gitignore'), 'node_modules/');
      const r = c([w3, '--nombre', 'web3', '--descripcion', 'x']);
      afirma(r.code === 0 && /repositorio existente/.test(r.out) && git(['branch', '--show-current'], w3).out === 'dev' && fs.readFileSync(path.join(w3, '.gitignore'), 'utf8') === 'node_modules/\n.env*\n.claude/settings.local.json\n', r.out); }],
    ['plantilla real por debajo de 3.000 bytes con una descripcion normal', () => afirma(Buffer.byteLength(fs.readFileSync(path.join(SISTEMA, 'plantilla-AGENTS-proyecto.md'))) < 2700, 'plantilla grande')],
  ];
  await bateria('nuevo.mjs', casos, rojo);
  limpiaTmp(d); limpiaTmp(fuera);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(AQUI)) {
  const a = process.argv.slice(2);
  if (a.includes('--ayuda')) console.log(AYUDA);
  else if (a.includes('--prueba')) await prueba(a.includes('--rojo'));
  else nuevo(a);
}
