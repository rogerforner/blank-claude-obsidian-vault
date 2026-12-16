#!/usr/bin/env node
// privacidad/lote.mjs: adaptador de la capa 2 para un valor JSON. Lee el valor, seudonimiza cada cadena con el filtro y lo devuelve.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bateria, afirma, tmp, limpiaTmp } from '../lib.mjs';
import { dni, nie, ibanES } from '../seudonimo/comun.mjs';
import { prepara, filtrar, recorre, pideNer, noPersona, pareceNavegador } from './filtro.mjs';
import { leeConfig } from '../seudonimo/comun.mjs';

const AQUI = fileURLToPath(import.meta.url);
const AYUDA = 'Uso: node sistema/privacidad/lote.mjs [--entrada FICHERO] | --prueba [--rojo] | --ayuda\n'
  + '  Lee un valor JSON (de FICHERO, que borra en cuanto lo lee, o de stdin si no hay --entrada), seudonimiza cada cadena\n'
  + '  con el filtro de la capa 2 (mismo mapa y mismos marcadores; no toca el base64) y escribe por stdout\n'
  + '  {"valor": ..., "cambiado": n}, con n = numero de cadenas cambiadas.\n'
  + '  Falla cerrado: cualquier error da salida 1 y stdout vacio. Con VG_MOD_PRUEBA=1 y sin VG_MAPA no toca el mapa real.\n'
  + '  --prueba [--rojo] | --ayuda.  Salida: 0 bien; 1 fallo.';

async function lote(a) {
  if (process.env.VG_MOD_PRUEBA === '1' && !process.env.VG_MAPA) throw new Error('en pruebas no se toca el mapa real');
  let texto;
  const i = a.indexOf('--entrada');
  if (i >= 0) {
    const f = a[i + 1];
    if (!f) throw new Error('falta el valor de --entrada');
    try { texto = fs.readFileSync(f, 'utf8'); } finally { try { fs.unlinkSync(f); } catch { /* nada */ } }
  } else texto = fs.readFileSync(0, 'utf8');
  const valor = JSON.parse(texto);
  // Salida de navegador: nombres nuevos con el servicio de nombres, como el hook PostToolUse (#181). Sin servicio, falla cerrado.
  const extra = new Map();
  const nav = [];
  recorre(valor, (s) => { if (pareceNavegador(s)) nav.push(s); return s; });
  if (nav.length) {
    const cfg = leeConfig();
    const limite = Date.now() + 15000;
    for (const s of new Set(nav)) {
      const queda = limite - Date.now();
      if (queda < 200) throw new Error('el servicio de nombres no ha terminado a tiempo');
      extra.set(s, (await pideNer({ op: 'analiza', texto: s, personas: [], polizas: cfg.polizas, conservar: cfg.conservar }, queda)).spans.filter((x) => !(x.tipo === 'PER' && noPersona(x.valor, cfg))));
    }
  }
  const cx = prepara();
  try {
    let n = 0;
    const [nuevo] = recorre(valor, (s) => { const r = filtrar(s, cx, extra.get(s)).salida; if (r !== s) n++; return r; });
    return JSON.stringify({ valor: nuevo, cambiado: n }) + '\n';
  } finally { cx.cierra(); }
}

async function prueba(rojo) {
  const d = tmp();
  const mapa = path.join(d, 'mapa', 'prueba.sqlite');
  const config = path.join(d, 'config.json');
  fs.writeFileSync(config, JSON.stringify({ polizas: ['QX-\\d{6}'] }));
  const run = (args, input, env = { VG_MAPA: mapa }) => {
    const e = { ...process.env, VG_SEUDO_CONFIG: config, VG_MOD_PRUEBA: '1' };
    delete e.VG_MAPA;
    const r = spawnSync(process.execPath, [AQUI, ...args], { env: { ...e, ...env }, input, encoding: 'utf8' });
    return { code: r.status, stdout: r.stdout || '', err: r.stderr || '' };
  };
  const D = dni(31415926), N = nie('Y', 2718281), I = ibanES('21000418450200051332');
  const b64 = 'QUJD'.repeat(200);
  const casos = [
    ['salida de navegador sin servicio de nombres: falla cerrado (salida 1, nada por stdout); texto normal, sin servicio', () => {
      const sin = { VG_MAPA: mapa, VG_PRESIDIO_SOCK: path.join(d, 'no-hay.sock') };
      const r = run([], JSON.stringify({ stdout: '- generic [ref=e41]: texto' }), sin);
      afirma(r.code === 1 && r.stdout === '', 'salida ' + r.code + ' ' + r.stdout);
      const n = run([], JSON.stringify({ stdout: 'sin refs de navegador' }), sin);
      afirma(n.code === 0 && JSON.parse(n.stdout).cambiado === 0, 'normal ' + n.code + ' ' + n.err);
    }],
    ['DNI e IBAN ficticios dan marcador', () => {
      const r = run([], JSON.stringify({ a: 'dni ' + D + ' y ' + N, b: ['iban ' + I] }));
      afirma(r.code === 0, 'salida ' + r.code + ' ' + r.err);
      const j = JSON.parse(r.stdout);
      afirma(!r.stdout.includes(D) && !r.stdout.includes(I) && !r.stdout.includes(N), 'queda un dato real');
      afirma(/\[DNI-\d+\]/.test(j.valor.a) && /\[IBAN-\d+/.test(j.valor.b[0]) && j.cambiado === 2, 'sin marcadores: ' + r.stdout);
    }],
    ['el mismo dato da el mismo marcador', () => {
      const x = JSON.parse(run([], JSON.stringify('uno ' + D)).stdout).valor;
      const y = JSON.parse(run([], JSON.stringify(['otro ' + D])).stdout).valor[0];
      const m = x.match(/\[DNI-\d+\]/), n = y.match(/\[DNI-\d+\]/);
      afirma(m && n && m[0] === n[0], x + ' / ' + y);
    }],
    ['el base64 queda intacto', () => {
      const v = { base64: b64 + D, otro: b64 };
      const r = run([], JSON.stringify(v));
      const j = JSON.parse(r.stdout);
      afirma(r.code === 0 && j.valor.base64 === v.base64 && j.valor.otro === b64 && j.cambiado === 0, 'cambio el base64');
    }],
    ['JSON roto da salida 1 sin stdout', () => {
      const r = run([], '{"a": ');
      afirma(r.code === 1 && r.stdout === '', 'salida ' + r.code + ' stdout ' + r.stdout);
    }],
    ['guarda del mapa', () => {
      const r = run([], '"x"', {});
      afirma(r.code === 1 && r.stdout === '' && r.err.includes('en pruebas no se toca el mapa real'), 'salida ' + r.code + ' ' + r.err);
    }],
    ['--entrada borra el fichero', () => {
      const f = path.join(d, 'entrada.json');
      fs.writeFileSync(f, JSON.stringify({ k: D }));
      const r = run(['--entrada', f], '');
      afirma(r.code === 0 && JSON.parse(r.stdout).cambiado === 1 && !fs.existsSync(f), 'fichero sigue o salida ' + r.code);
    }],
  ];
  try { await bateria('privacidad/lote.mjs', casos, rojo); } finally { limpiaTmp(d); }
  if (process.exitCode) process.exitCode = 1;
}

const a = process.argv.slice(2);
try {
  if (a.includes('--ayuda')) console.log(AYUDA);
  else if (a.includes('--prueba')) await prueba(a.includes('--rojo'));
  else process.stdout.write(await lote(a));
} catch (e) { console.error('lote: ' + (e && e.message ? e.message : String(e))); process.exitCode = 1; }
