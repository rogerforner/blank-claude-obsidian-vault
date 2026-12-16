#!/usr/bin/env node
// privacidad/hook.mjs: entrada de los hooks de Claude Code de la capa 2 (la logica esta en filtro.mjs). Solo importa modulos de
// Node para poder fallar cerrado: si filtro.mjs no carga o falla, retiene en vez de dejar pasar. Medido: con un hook PostToolUse
// que sale con error, Claude Code entrega al modelo la salida original aunque onFailure sea "block".
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const AQUI = fileURLToPath(import.meta.url);
const FILTRO = process.env.VG_FILTRO ? path.resolve(process.env.VG_FILTRO) : path.join(path.dirname(AQUI), 'filtro.mjs'); // VG_FILTRO: solo pruebas
const AVISO = '[retenido: el filtro de privacidad ha fallado; avisa al director]';
const AYUDA = 'Uso: node sistema/privacidad/hook.mjs post|prompt|pre|pantalla   (JSON del hook por stdin)\n'
  + '       node sistema/privacidad/hook.mjs --prueba [--rojo] | --ayuda\n'
  + '  Lo llaman los hooks de .claude/settings.json (PostToolUse, UserPromptSubmit, PreToolUse, MessageDisplay) y delega en filtro.mjs\n'
  + '  (node sistema/privacidad/filtro.mjs --ayuda). Si filtro.mjs no carga o falla, falla cerrado:\n'
  + '    post      la salida de la herramienta se sustituye por "' + AVISO + '" (misma forma)\n'
  + '    pre       deniega la llamada;  prompt  bloquea el mensaje;  pantalla  muestra el texto sin rehidratar\n'
  + '  Salida: 0 (con o sin JSON); 1 si la entrada no es JSON (onFailure "block"); 2 error de uso.';

// Misma forma: toda cadena por el aviso salvo las que parecen valores de enumeracion (minusculas, sin cifras ni espacios: un nombre propio
// corto como remitente tambien se tapa),
// los discriminantes "type" (medido: si cambian, Claude Code rechaza la reescritura y entrega la salida original) y el binario (base64).
function tapa(v, k = '') {
  if (typeof v === 'string') return k === 'type' || k === 'base64' || /^[a-z_.-]{0,40}$/.test(v) ? v : AVISO;
  if (Array.isArray(v)) return v.map((x) => tapa(x, k));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([kk, x]) => [kk, tapa(x, kk)]));
  return v;
}
export function cerrado(ev, entrada, motivo) {
  if (ev === 'post') return { hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: tapa(entrada.tool_response) } };
  if (ev === 'pre') return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'El filtro de privacidad ha fallado (' + motivo + '): no se ejecuta nada hasta arreglarlo; avisa al director.' } };
  if (ev === 'prompt') return { decision: 'block', reason: 'Mensaje retenido: el filtro de privacidad ha fallado (' + motivo + '). Revisa con: node sistema/privacidad/filtro.mjs --canario' };
  return null;
}

async function principal(ev) {
  let entrada;
  try { entrada = JSON.parse(fs.readFileSync(0, 'utf8')); } catch (e) { console.error('hook de privacidad: la entrada no es JSON'); process.exitCode = 1; return; }
  let r;
  try {
    const f = await import(FILTRO);
    r = await f.HOOKS[ev](entrada);
  } catch (e) {
    const motivo = String((e && e.message) || e).split('\n')[0].slice(0, 160);
    console.error('hook de privacidad: ' + motivo);
    r = cerrado(ev, entrada, motivo);
  }
  if (r) process.stdout.write(JSON.stringify(r));
}

async function prueba(rojo) {
  const { bateria, afirma, tmp, limpiaTmp } = await import('../lib.mjs');
  const d = tmp();
  const env = { ...process.env, VG_MAPA: path.join(d, 'mapa.db'), VG_SEUDO_CONFIG: path.join(d, 'config.json') };
  fs.writeFileSync(env.VG_SEUDO_CONFIG, '{}');
  const roto = { ...env, VG_FILTRO: path.join(d, 'no-existe.mjs') };
  const h = (ev, obj, e = env, input) => {
    const r = spawnSync(process.execPath, [AQUI, ev], { input: input ?? JSON.stringify(obj), env: e, encoding: 'utf8' });
    let j = null; try { j = r.stdout.trim() ? JSON.parse(r.stdout) : null; } catch { /* no es JSON */ }
    return { code: r.status, out: r.stdout + r.stderr, stdout: r.stdout, j };
  };
  const lectura = { hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: 'x.md' },
    tool_response: { type: 'text', file: { filePath: 'x.md', content: 'IBAN ES91 2100 0418 4502 0005 1332', numLines: 1, startLine: 1, totalLines: 1 } } };
  const casos = [
    ['delega en filtro.mjs: post sustituye', () => { const r = h('post', lectura); afirma(r.code === 0 && r.j && r.j.hookSpecificOutput.updatedToolOutput.file.content === 'IBAN [IBAN-1 ···1332]', r.out); }],
    ['filtro roto, post: retiene con la misma forma', () => {
      const r = h('post', lectura, roto); const u = r.j && r.j.hookSpecificOutput.updatedToolOutput;
      afirma(r.code === 0 && u && u.type === 'text' && u.file.content === AVISO && u.file.filePath === 'x.md' && u.file.numLines === 1 && !r.stdout.includes('ES91'), r.out);
    }],
    ['filtro roto, pre: deniega', () => { const r = h('pre', { tool_name: 'Bash', tool_input: { command: 'ls' } }, roto); afirma(r.j && r.j.hookSpecificOutput.permissionDecision === 'deny', r.out); }],
    ['filtro roto, prompt: bloquea', () => { const r = h('prompt', { prompt: 'hola' }, roto); afirma(r.j && r.j.decision === 'block', r.out); }],
    ['filtro roto, pantalla: no cambia nada', () => { const r = h('pantalla', { delta: 'x' }, roto); afirma(r.code === 0 && r.stdout === '', r.out); }],
    ['entrada que no es JSON: sale 1', () => afirma(h('post', null, env, 'no json').code === 1, 'codigo')],
    ['evento desconocido: sale 2', () => afirma(h('otro', {}).code === 2, 'codigo')],
  ];
  await bateria('privacidad/hook.mjs', casos, rojo);
  limpiaTmp(d);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(AQUI)) {
  const a = process.argv.slice(2);
  if (a.includes('--ayuda')) console.log(AYUDA);
  else if (a.includes('--prueba')) await prueba(a.includes('--rojo'));
  else if (['post', 'prompt', 'pre', 'pantalla'].includes(a[0]) && a.length === 1) await principal(a[0]);
  else { console.error('error: uso: node sistema/privacidad/hook.mjs post|prompt|pre|pantalla (--ayuda)'); process.exitCode = 2; }
}
