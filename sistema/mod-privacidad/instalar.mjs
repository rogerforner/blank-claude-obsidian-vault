#!/usr/bin/env node
// mod-privacidad/instalar.mjs: instala el mod mod-privacidad para todas las sesiones de Claude Code de este usuario.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bateria, afirma, tmp, limpiaTmp } from '../lib.mjs';

const AQUI = fileURLToPath(import.meta.url);
const MOD = path.dirname(AQUI);
const LOTE = path.resolve(MOD, '..', 'privacidad', 'lote.mjs');
const ENLACE = () => path.join(os.homedir(), '.local', 'share', 'vg-ia', 'lote.mjs');
const AJUSTES = () => path.join(os.homedir(), '.claude', 'settings.json');
const ID = 'mod-privacidad@local';
const AYUDA = `Uso: node sistema/mod-privacidad/instalar.mjs --instalar [--binarios retener|dejar] | --estado | --desinstalar | --prueba [--rojo] | --ayuda
  --instalar    1) enlace ~/.local/share/vg-ia/lote.mjs -> sistema/privacidad/lote.mjs (el mod instalado corre desde la cache de
                Claude Code y encuentra el filtro por ese enlace); 2) catalogo local (esta carpeta) y el plugin ${ID}
                a nivel de usuario: todas las sesiones de Claude Code (terminal, Desktop, VS Code); 3) VG_MOD_BINARIOS en el env
                de ~/.claude/settings.json (por defecto dejar, decision del director: imagenes y PDF salen tal cual; retener los
                retiene y la IA deja de verlos).
                Tras cambiar el mod: --instalar otra vez (actualiza la copia de la cache). Las sesiones abiertas no lo cargan: reiniciarlas.
  --estado      enlace, plugin instalado y activado, y VG_MOD_BINARIOS
  --desinstalar quita el plugin, el catalogo y el enlace (deja VG_MOD_BINARIOS)`;

const claude = (...a) => spawnSync('claude', a, { encoding: 'utf8' });
export function ponBinarios(texto, modo) {
  const s = texto.trim() ? JSON.parse(texto) : {};
  s.env = { ...(s.env || {}), VG_MOD_BINARIOS: modo };
  return JSON.stringify(s, null, 2) + '\n';
}
function estado() {
  const l = fs.existsSync(ENLACE()) ? fs.realpathSync(ENLACE()) : null;
  const lista = claude('plugin', 'list').stdout || '';
  const s = fs.existsSync(AJUSTES()) ? JSON.parse(fs.readFileSync(AJUSTES(), 'utf8')) : {};
  const inst = lista.includes('mod-privacidad');
  const ok = l === fs.realpathSync(LOTE) && inst && (s.enabledPlugins || {})[ID] !== false;
  return { ok, texto: 'enlace ' + (l === fs.realpathSync(LOTE) ? 'OK' : 'FALTA') + '; plugin ' + (inst ? 'instalado' : 'NO instalado')
    + ((s.enabledPlugins || {})[ID] === false ? ' (desactivado)' : '') + '; VG_MOD_BINARIOS=' + ((s.env || {}).VG_MOD_BINARIOS || 'dejar (por defecto)') };
}
function instalar(binarios) {
  fs.mkdirSync(path.dirname(ENLACE()), { recursive: true, mode: 0o700 });
  try { fs.unlinkSync(ENLACE()); } catch { /* no estaba */ }
  fs.symlinkSync(LOTE, ENLACE());
  const m = claude('plugin', 'marketplace', 'add', MOD, '--scope', 'user');
  if (m.status !== 0 && !/already/i.test(m.stdout + m.stderr)) return 'catalogo: ' + (m.stderr || m.stdout).trim();
  claude('plugin', 'marketplace', 'update', 'local');
  const i = claude('plugin', 'install', ID, '--scope', 'user');
  if (i.status !== 0 && !/already/i.test(i.stdout + i.stderr)) return 'instalar: ' + (i.stderr || i.stdout).trim();
  claude('plugin', 'update', ID);
  claude('plugin', 'enable', ID);
  fs.mkdirSync(path.dirname(AJUSTES()), { recursive: true });
  fs.writeFileSync(AJUSTES(), ponBinarios(fs.existsSync(AJUSTES()) ? fs.readFileSync(AJUSTES(), 'utf8') : '', binarios));
  return null;
}

async function prueba(rojo) {
  const d = tmp();
  const casos = [
    ['ponBinarios: conserva lo demas del env y de los ajustes', () => {
      const r = JSON.parse(ponBinarios(JSON.stringify({ theme: 'dark', env: { A: '1' } }), 'retener'));
      afirma(r.theme === 'dark' && r.env.A === '1' && r.env.VG_MOD_BINARIOS === 'retener', JSON.stringify(r));
      afirma(JSON.parse(ponBinarios('', 'dejar')).env.VG_MOD_BINARIOS === 'dejar', 'vacio');
    }],
    ['motor.js busca el adaptador por el enlace de ~/.local/share/vg-ia y admite VG_LOTE', () => {
      const m = fs.readFileSync(path.join(MOD, 'hooks', 'motor.js'), 'utf8');
      afirma(m.includes("'/.local/share/vg-ia/lote.mjs'") && m.includes("$.env.get('VG_LOTE')"), 'motor.js');
    }],
    ['el catalogo local declara el plugin con su nombre', () => {
      const c = JSON.parse(fs.readFileSync(path.join(MOD, '.claude-plugin', 'marketplace.json'), 'utf8'));
      afirma(c.name === 'local' && c.plugins.some((p) => p.name === 'mod-privacidad' && p.source === './'), JSON.stringify(c));
    }],
  ];
  await bateria('mod-privacidad/instalar.mjs', casos, rojo);
  limpiaTmp(d);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(AQUI)) {
  const a = process.argv.slice(2);
  if (!a.length || a.includes('--ayuda')) console.log(AYUDA);
  else if (a.includes('--prueba')) await prueba(a.includes('--rojo'));
  else if (a.includes('--estado')) { const e = estado(); console.log(e.texto); process.exitCode = e.ok ? 0 : 1; }
  else if (a.includes('--instalar')) {
    const i = a.indexOf('--binarios'); const b = i >= 0 ? a[i + 1] : 'dejar';
    if (!['retener', 'dejar'].includes(b)) { console.log('--binarios: retener | dejar'); process.exitCode = 2; }
    else { const err = instalar(b); const e = estado(); console.log(err ? 'falla ' + err : 'instalado: ' + e.texto); process.exitCode = err || !e.ok ? 1 : 0; }
  } else if (a.includes('--desinstalar')) {
    claude('plugin', 'uninstall', ID, '--scope', 'user'); claude('plugin', 'marketplace', 'remove', 'local');
    try { fs.unlinkSync(ENLACE()); } catch { /* no estaba */ }
    console.log('desinstalado: ' + estado().texto);
  } else { console.log('opcion desconocida (--ayuda)'); process.exitCode = 2; }
}
