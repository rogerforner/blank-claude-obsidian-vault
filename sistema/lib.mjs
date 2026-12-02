// lib.mjs: utilidades comunes del sistema (raiz, base de datos, area por cwd, bateria de pruebas). Sin dependencias.
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const AQUI = path.dirname(fileURLToPath(import.meta.url));
// VG_RAIZ y VG_DB solo los usan las pruebas (vault temporal).
export const RAIZ = process.env.VG_RAIZ ? path.resolve(process.env.VG_RAIZ) : path.resolve(AQUI, '..');
export const RUTA_DB = process.env.VG_DB ? path.resolve(process.env.VG_DB) : path.join(RAIZ, 'tareas.db');
export const ESTADOS = ['pendiente', 'en_curso', 'bloqueada', 'espera_director', 'hecha', 'descartada'];
export const ABIERTOS = ['pendiente', 'en_curso', 'bloqueada', 'espera_director'];

export const ESQUEMA = `
CREATE TABLE IF NOT EXISTS areas(
  area TEXT PRIMARY KEY, ruta TEXT NOT NULL, descripcion TEXT NOT NULL DEFAULT '', sesion_herdr TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS tareas(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  area TEXT NOT NULL REFERENCES areas(area),
  titulo TEXT NOT NULL CHECK(length(titulo) BETWEEN 1 AND 140),
  estado TEXT NOT NULL DEFAULT 'pendiente' CHECK(estado IN ('pendiente','en_curso','bloqueada','espera_director','hecha','descartada')),
  quien TEXT NOT NULL DEFAULT 'coordinador' CHECK(quien IN ('coordinador','director')),
  prioridad INTEGER NOT NULL DEFAULT 2 CHECK(prioridad BETWEEN 1 AND 3),
  caduca TEXT CHECK(caduca IS NULL OR caduca GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  desde TEXT CHECK(desde IS NULL OR desde GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  leer TEXT NOT NULL DEFAULT '',
  contexto TEXT NOT NULL DEFAULT '' CHECK(length(contexto) <= 800),
  siguiente TEXT NOT NULL DEFAULT '' CHECK(length(siguiente) <= 300),
  creada TEXT NOT NULL, actualizada TEXT NOT NULL, cerrada TEXT,
  resultado TEXT NOT NULL DEFAULT '' CHECK(length(resultado) <= 400),
  origen TEXT);
CREATE TABLE IF NOT EXISTS eventos(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tarea_id INTEGER NOT NULL REFERENCES tareas(id), area TEXT NOT NULL,
  fecha TEXT NOT NULL, tipo TEXT NOT NULL CHECK(tipo IN ('nota','bloqueo','handoff')),
  texto TEXT NOT NULL CHECK(length(texto) BETWEEN 1 AND 400));
CREATE TABLE IF NOT EXISTS decisiones(
  id INTEGER PRIMARY KEY AUTOINCREMENT, area TEXT NOT NULL, fecha TEXT NOT NULL,
  decision TEXT NOT NULL CHECK(length(decision) BETWEEN 1 AND 300), porque TEXT NOT NULL DEFAULT '' CHECK(length(porque) <= 300),
  fuente TEXT NOT NULL DEFAULT '', vigente INTEGER NOT NULL DEFAULT 1 CHECK(vigente IN (0,1)));
CREATE TABLE IF NOT EXISTS hechos(
  id INTEGER PRIMARY KEY AUTOINCREMENT, area TEXT NOT NULL,
  texto TEXT NOT NULL CHECK(length(texto) BETWEEN 1 AND 300), fuente TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS ix_tareas_area ON tareas(area, estado);
CREATE VIRTUAL TABLE IF NOT EXISTS fts_tareas USING fts5(titulo, contexto, resultado, content='tareas', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
CREATE VIRTUAL TABLE IF NOT EXISTS fts_decisiones USING fts5(decision, porque, content='decisiones', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
CREATE VIRTUAL TABLE IF NOT EXISTS fts_hechos USING fts5(texto, content='hechos', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER IF NOT EXISTS t_ai AFTER INSERT ON tareas BEGIN
  INSERT INTO fts_tareas(rowid,titulo,contexto,resultado) VALUES(new.id,new.titulo,new.contexto,new.resultado); END;
CREATE TRIGGER IF NOT EXISTS t_ad AFTER DELETE ON tareas BEGIN
  INSERT INTO fts_tareas(fts_tareas,rowid,titulo,contexto,resultado) VALUES('delete',old.id,old.titulo,old.contexto,old.resultado); END;
CREATE TRIGGER IF NOT EXISTS t_au AFTER UPDATE ON tareas BEGIN
  INSERT INTO fts_tareas(fts_tareas,rowid,titulo,contexto,resultado) VALUES('delete',old.id,old.titulo,old.contexto,old.resultado);
  INSERT INTO fts_tareas(rowid,titulo,contexto,resultado) VALUES(new.id,new.titulo,new.contexto,new.resultado); END;
CREATE TRIGGER IF NOT EXISTS d_ai AFTER INSERT ON decisiones BEGIN
  INSERT INTO fts_decisiones(rowid,decision,porque) VALUES(new.id,new.decision,new.porque); END;
CREATE TRIGGER IF NOT EXISTS d_ad AFTER DELETE ON decisiones BEGIN
  INSERT INTO fts_decisiones(fts_decisiones,rowid,decision,porque) VALUES('delete',old.id,old.decision,old.porque); END;
CREATE TRIGGER IF NOT EXISTS d_au AFTER UPDATE ON decisiones BEGIN
  INSERT INTO fts_decisiones(fts_decisiones,rowid,decision,porque) VALUES('delete',old.id,old.decision,old.porque);
  INSERT INTO fts_decisiones(rowid,decision,porque) VALUES(new.id,new.decision,new.porque); END;
CREATE TRIGGER IF NOT EXISTS h_ai AFTER INSERT ON hechos BEGIN
  INSERT INTO fts_hechos(rowid,texto) VALUES(new.id,new.texto); END;
CREATE TRIGGER IF NOT EXISTS h_ad AFTER DELETE ON hechos BEGIN
  INSERT INTO fts_hechos(fts_hechos,rowid,texto) VALUES('delete',old.id,old.texto); END;
CREATE TRIGGER IF NOT EXISTS h_au AFTER UPDATE ON hechos BEGIN
  INSERT INTO fts_hechos(fts_hechos,rowid,texto) VALUES('delete',old.id,old.texto);
  INSERT INTO fts_hechos(rowid,texto) VALUES(new.id,new.texto); END;
`;

export function abrirDb({ soloLectura = false, ruta = RUTA_DB } = {}) {
  if (soloLectura) {
    const db = new DatabaseSync(ruta, { readOnly: true });
    return db;
  }
  const db = new DatabaseSync(ruta);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(ESQUEMA);
  // Migracion: 'desde' (no antes de AAAA-MM-DD) llego despues; las bases viejas la reciben aqui.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('tareas') WHERE name = 'desde'").get())
    db.exec("ALTER TABLE tareas ADD COLUMN desde TEXT CHECK(desde IS NULL OR desde GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')");
  return db;
}

// ---------- fechas (hora local del reloj de la maquina) ----------
const fmt = (o) => new Intl.DateTimeFormat('sv-SE', o);
export const ahora = () => fmt({ year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date());
export const hoy = () => fmt({ year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export const diaSemana = () => new Intl.DateTimeFormat('es-ES', { weekday: 'short' }).format(new Date()).replace('.', '');

// ---------- textos ----------
// Recorta a un maximo de bytes UTF-8 sin partir caracteres.
export function recorta(s, bytes) {
  s = String(s ?? '').replace(/\s+/g, ' ').trim();
  if (Buffer.byteLength(s) <= bytes) return s;
  let out = '';
  for (const ch of s) { if (Buffer.byteLength(out + ch + '…') > bytes) break; out += ch; }
  return out + '…';
}
const RUTA_ABS = [/\/Users\/[^\s/]+\//, /\/Volumes\/[^\s/]+\//, /[A-Za-z]:\\[A-Za-z]/];
export const tieneRutaAbsoluta = (s) => RUTA_ABS.some((r) => r.test(String(s)));

// ---------- area segun el cwd ----------
// Devuelve { area, ruta } o null (sin rol). La raiz es 'general'; <espacio>/<area> registrada, su area; el resto, sin rol.
export function areaDeCwd(db, cwd = process.cwd()) {
  let real;
  try { real = fs.realpathSync(cwd); } catch { real = path.resolve(cwd); }
  let raiz;
  try { raiz = fs.realpathSync(RAIZ); } catch { raiz = RAIZ; }
  const rel = path.relative(raiz, real);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  const filas = db.prepare('SELECT area, ruta FROM areas').all();
  let mejor = null;
  for (const f of filas) {
    if (f.ruta === '.') continue;
    if (rel === f.ruta || rel.startsWith(f.ruta + path.sep)) { if (!mejor || f.ruta.length > mejor.ruta.length) mejor = f; }
  }
  if (mejor) return mejor;
  const g = filas.find((f) => f.ruta === '.');
  const primero = rel.split(path.sep)[0];
  if (g && (rel === '' || ['docs', 'fuentes', 'scripts', 'trabajo', 'sistema', '.claude'].includes(primero))) return g;
  return null;
}

// ---------- pruebas ----------
export const T = { rojo: false };
// Aserciones de las baterias. Con --rojo se invierten: toda asercion que pasa falla, y la bateria tiene que salir con 3.
export function afirma(cond, msg) {
  if (T.rojo ? cond : !cond) throw new Error((T.rojo ? '[rojo] ' : '') + msg);
}
export function tmp(prefijo = 'vg-prueba-') { return fs.mkdtempSync(path.join(os.tmpdir(), prefijo)); }
// Borra solo directorios temporales propios de las pruebas.
export function limpiaTmp(d) {
  if (path.basename(d).startsWith('vg-prueba-') && path.dirname(d) === fs.realpathSync(os.tmpdir())) fs.rmSync(d, { recursive: true, force: true });
  else if (path.basename(d).startsWith('vg-prueba-') && d.startsWith(os.tmpdir())) fs.rmSync(d, { recursive: true, force: true });
}
export function ejecuta(script, args, { cwd, env = {}, input } = {}) {
  const r = spawnSync(process.execPath, [script, ...args], { cwd, env: { ...process.env, ...env }, input, encoding: 'utf8' });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), stdout: r.stdout || '' };
}
export async function bateria(nombre, casos, rojo = false) {
  T.rojo = rojo;
  let fallos = 0;
  for (const [d, fn] of casos) {
    try { await fn(); console.log('[OK] ' + d); } catch (e) { fallos++; console.log('[FALLA] ' + d + ': ' + (e && e.message)); }
  }
  console.log(nombre + ': ' + (casos.length - fallos) + '/' + casos.length + ' casos' + (rojo ? ' (modo --rojo: tiene que salir con 3)' : ''));
  process.exitCode = fallos ? 3 : 0;
}
export function git(args, cwd, opts = {}) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', ...opts });
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}
export class Uso extends Error {}
// Parser de argumentos: --k v, --k=v, banderas booleanas declaradas. Devuelve { _: [], f: {k: [valores]} }.
export function parsea(argv, booleanas = []) {
  const r = { _: [], f: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--') && a.length > 2) {
      let k = a.slice(2); let v;
      const eq = k.indexOf('=');
      if (eq >= 0) { v = k.slice(eq + 1); k = k.slice(0, eq); }
      else if (booleanas.includes(k)) v = true;
      else { if (i + 1 >= argv.length) throw new Uso('falta el valor de --' + k); v = argv[++i]; }
      (r.f[k] ||= []).push(v);
    } else r._.push(a);
  }
  return r;
}
export const val = (p, k) => (p.f[k] ? p.f[k][p.f[k].length - 1] : undefined);
