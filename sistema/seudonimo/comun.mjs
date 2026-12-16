// seudonimo/comun.mjs: lo comun de seudonimizar.mjs y reidentificar.mjs: rutas locales (fuera del vault), mapa codigo<->real y documentos sinteticos de prueba.
// El mapa vive en ~/.local/share/vg-ia/mapa.db (directorio 700, fichero 600). VG_MAPA, VG_SEUDO_CONFIG y VG_SEUDO_PY solo para pruebas.
// Los originales viven en el Archivo (fuera del vault): su raiz, clave "archivo" de config.json, por defecto ~/Documents/Archivo.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const DIR_LOCAL = path.join(os.homedir(), '.local', 'share', 'vg-ia');
export const RUTA_MAPA = process.env.VG_MAPA ? path.resolve(process.env.VG_MAPA) : path.join(DIR_LOCAL, 'mapa.db');
export const RUTA_CONFIG = process.env.VG_SEUDO_CONFIG ? path.resolve(process.env.VG_SEUDO_CONFIG) : path.join(DIR_LOCAL, 'config.json');
export const PYTHON = process.env.VG_SEUDO_PY || path.join(DIR_LOCAL, 'venv', 'bin', 'python');
export const TIPOS = ['PER', 'DNI', 'CIP', 'NSS', 'PAS', 'IBAN', 'TARJ', 'POL', 'TEL', 'EMAIL', 'DIR'];

export const ESQUEMA_MAPA = `
CREATE TABLE IF NOT EXISTS identidades(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tipo TEXT NOT NULL, clave TEXT NOT NULL, grupo TEXT NOT NULL,
  base TEXT NOT NULL UNIQUE, creada TEXT NOT NULL, UNIQUE(tipo, clave));
CREATE TABLE IF NOT EXISTS codigos(
  codigo TEXT PRIMARY KEY, identidad INTEGER NOT NULL REFERENCES identidades(id), real TEXT NOT NULL, UNIQUE(identidad, real));
`;

export function abrirMapa({ crear = false } = {}) {
  if (!crear && !fs.existsSync(RUTA_MAPA)) throw new Error('no hay mapa en ' + RUTA_MAPA + ' (se crea con la primera seudonimizacion)');
  const dir = path.dirname(RUTA_MAPA);
  const viejo = process.umask(0o077);
  try {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const db = new DatabaseSync(RUTA_MAPA);
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
    if (crear) db.exec(ESQUEMA_MAPA);
    fs.chmodSync(RUTA_MAPA, 0o600);
    return db;
  } finally { process.umask(viejo); }
}

export function leeConfig() {
  if (!fs.existsSync(RUTA_CONFIG)) return { polizas: [], personas: [], conservar: [], archivo: null };
  const c = JSON.parse(fs.readFileSync(RUTA_CONFIG, 'utf8'));
  return { polizas: c.polizas || [], personas: c.personas || [], conservar: c.conservar || [], archivo: c.archivo || null, ner: c.ner || null };
}

// Raiz del Archivo de originales (absoluta, con ~ expandida) y su bandeja de entrada.
export function raizArchivo() {
  const r = leeConfig().archivo || path.join('~', 'Documents', 'Archivo');
  return path.resolve(String(r).replace(/^~(?=$|\/)/, os.homedir()));
}
export const BANDEJA = '00 Bandeja';
// ¿Esta 'hijo' dentro de 'padre'? (rutas reales si existen)
function real(p) {
  const abs = path.resolve(p);
  try { return fs.realpathSync(abs); } catch { const padre = path.dirname(abs); return padre === abs ? abs : path.join(real(padre), path.basename(abs)); }
}
export function dentroDe(hijo, padre) {
  const rel = path.relative(real(padre), real(hijo));
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}

// ---------- codigos (los usan seudonimizar.mjs y privacidad/filtro.mjs: el mismo dato da siempre el mismo codigo) ----------
const PARTICULAS = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'i', 'da', 'das', 'do', 'dos', 'van', 'von', 'di', 'le', 'el', 'dels']);
export const sinAcentos = (s) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '');
const normal = (s) => sinAcentos(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// DNI/NIE en forma canonica (DDDDDDDDL o XDDDDDDDL) o null. Separadores [\s.-] fuera; prefijo X/Y/Z opcional y letra final (solo en
// mayuscula si habia separadores entre las cifras); en el cuerpo O/o -> 0 e I/l/| -> 1 (como mucho 2, y al menos 6 cifras de verdad);
// ceros de la izquierda fuera mientras sobren de 8 (7 con prefijo) y relleno a 8 (7): valen 7 cifras (6 con prefijo). Letra mod 23.
// Misma especificacion que dni_normal() de seudonimo/motor.py.
const LETRAS_DNI = 'TRWAGMYFPDXBNJZSQVHLCKE';
export function dniNormal(s) {
  const t = String(s).normalize('NFKC').trim();
  if (/^\d{2}[.\-/]\d{2}[.\-/]\d{4}\b/.test(t)) return null;  // fecha dd.mm.aaaa seguida de letra
  const m = /^([XYZxyz]?)[\s\u00a0.\-]*([0-9OoIl|](?:[\s\u00a0.\-]*[0-9OoIl|])*)[\s\u00a0.\-]*([A-Za-z])$/.exec(t);
  if (!m) return null;
  let [, pre, cuerpo, letra] = m;
  if (/[\s\u00a0.\-]/.test(cuerpo) && (pre !== pre.toUpperCase() || letra !== letra.toUpperCase())) return null;
  cuerpo = cuerpo.replace(/[\s\u00a0.\-]/g, '');
  const confusiones = (cuerpo.match(/[OoIl|]/g) || []).length;
  if (confusiones > 2 || cuerpo.length - confusiones < 6) return null;
  let b = cuerpo.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
  pre = pre.toUpperCase(); letra = letra.toUpperCase();
  const largo = pre ? 7 : 8;
  while (b.length > largo && b[0] === '0') b = b.slice(1);
  if (b.length > largo || b.length < largo - 1) return null;
  b = b.padStart(largo, '0');
  const num = pre ? 'XYZ'.indexOf(pre) + b : b;
  return LETRAS_DNI[Number(num) % 23] === letra ? pre + b + letra : null;
}
function clave(tipo, real) {
  if (tipo === 'PER' || tipo === 'DIR') return normal(real);
  if (tipo === 'DNI') { const n = dniNormal(real); if (n) return n; }
  if (tipo === 'EMAIL') return real.trim().toLowerCase();
  if (tipo === 'TEL') { let d = real.replace(/\D/g, ''); if (d.startsWith('0034')) d = d.slice(4); else if (d.length === 11 && d.startsWith('34')) d = d.slice(2); return d; }
  return real.toUpperCase().replace(/[^A-Z0-9]/g, '');
}
const iniciales = (real) => real.split(/[\s\-]+/).filter((w) => w && !PARTICULAS.has(w.toLowerCase())).slice(0, 4)
  .map((w) => sinAcentos(w[0]).toUpperCase() + '.').join(' ');
export function codigoPara(db, tipo, real, poblacion) {
  const k = clave(tipo, real);
  let id = db.prepare('SELECT id, base FROM identidades WHERE tipo = ? AND clave = ?').get(tipo, k);
  let nueva = 0;
  if (!id) {
    const grupo = tipo === 'PER' ? iniciales(real) : tipo;
    const n = db.prepare('SELECT COUNT(*) AS n FROM identidades WHERE tipo = ? AND grupo = ?').get(tipo, grupo).n + 1;
    const base = tipo === 'PER' ? (n > 1 ? grupo + '-' + n : grupo) : tipo + '-' + n;
    const r = db.prepare('INSERT INTO identidades(tipo, clave, grupo, base, creada) VALUES (?, ?, ?, ?, ?)').run(tipo, k, grupo, base, new Date().toISOString());
    id = { id: Number(r.lastInsertRowid), base };
  }
  const c = db.prepare('SELECT codigo FROM codigos WHERE identidad = ? AND real = ?').get(id.id, real);
  if (c) return { codigo: c.codigo, nueva };
  const v = db.prepare('SELECT COUNT(*) AS n FROM codigos WHERE identidad = ?').get(id.id).n + 1;
  const cola = ['IBAN', 'TARJ', 'POL'].includes(tipo) ? ' ···' + real.replace(/[^A-Za-z0-9]/g, '').slice(-4)
    : tipo === 'DIR' && poblacion ? ' ' + poblacion.replace(/[\[\]\n]/g, '') : '';
  const codigo = '[' + id.base + (v > 1 ? '~' + v : '') + cola + ']';
  db.prepare('INSERT INTO codigos(codigo, identidad, real) VALUES (?, ?, ?)').run(codigo, id.id, real);
  return { codigo, nueva: 1 };
}

// Marcas que parecen codigos (para reidentificar y para el informe). Cualquier [..] corto: se busca tal cual en el mapa.
export const RE_MARCA = /\[[^\[\]\n]{2,80}\]/g;
export const RE_CODIGO_TIPO = /^\[(?:DNI|CIP|NSS|PAS|IBAN|TARJ|POL|TEL|EMAIL|DIR)-\d+/;

// ---------- datos sinteticos para las pruebas (inventados; nunca datos reales) ----------
const LETRAS = 'TRWAGMYFPDXBNJZSQVHLCKE';
export const dni = (n) => String(n).padStart(8, '0') + LETRAS[n % 23];
export const dniMalo = (n) => String(n).padStart(8, '0') + LETRAS[(n + 1) % 23];
export const nie = (pre, n) => pre + String(n).padStart(7, '0') + LETRAS[Number('XYZ'.indexOf(pre) + String(n).padStart(7, '0')) % 23];
// Casos de DNI/NIE sinteticos para las pruebas, siempre construidos con dni(), nie() y dniMalo(): nunca literales.
export function casosDni() {
  const letra = (n) => LETRAS[n % 23];
  const s8 = (n) => String(n).padStart(8, '0');
  const g44 = (n, l) => s8(n).slice(0, 4) + ' ' + s8(n).slice(4) + ' ' + l;
  const g233 = (n, l) => s8(n).slice(0, 2) + ' ' + s8(n).slice(2, 5) + ' ' + s8(n).slice(5) + ' ' + l;
  const s7 = String(2345678);
  const nx = nie('X', 1234567);
  const ocr = s8(40516273).replace('0', 'O').replace('1', 'l') + letra(40516273);
  const gsep = (n, sep) => s8(n).slice(0, 4) + sep + s8(n).slice(4) + sep + letra(n);
  // fecha dd.mm.2026 cuyas 8 cifras dan justo la letra que la sigue ("PERIODO DEL dd.mm.2026 A 28.02.2026")
  let fecha = '';
  for (let m = 1; m <= 12 && !fecha; m++) for (let d = 1; d <= 28 && !fecha; d++) {
    const dd = String(d).padStart(2, '0'), mm = String(m).padStart(2, '0');
    if (letra(Number(dd + mm + '2026')) === 'A') fecha = dd + '.' + mm + '.2026';
  }
  const positivos = [
    dni(1234567).slice(1),
    s7[0] + '.' + s7.slice(1, 4) + '.' + s7.slice(4) + '-' + letra(2345678),
    '0' + dni(7654321),
    '00' + dni(23456789),
    g44(24681357, letra(24681357)),
    g233(13572468, letra(13572468)),
    s8(11223344).split('').join(' ') + ' ' + letra(11223344),
    nx[0] + ' ' + nx.slice(1, 4) + ' ' + nx.slice(4, 8) + ' ' + nx[8],
    ocr,
    dni(4567812).slice(1).toLowerCase(),
    gsep(36925814, '\u00a0'),
    gsep(25814736, '\t'),
    gsep(14725836, '   '),
    s8(52046813).replace('0', 'o') + letra(52046813),
  ];
  const negativos = [
    g44(35792468, dniMalo(35792468).slice(-1)),
    '612 345 678 y 699 111 222',
    '123456789Z',
    'entre 10 20 30 40 y 50',
    '1.234,56 €',
    '15 03 2026',
    '2026-12-01',
    'B12345678',
    dniMalo(3456789).slice(1),
    'PERIODO DEL ' + fecha + ' A 28.02.2026',
  ];
  return { positivos, negativos };
}
export function ibanES(bban) {
  const r = BigInt((bban + 'ES00').replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55)));
  const cc = String(98n - (r % 97n)).padStart(2, '0');
  return ('ES' + cc + bban).replace(/(.{4})/g, '$1 ').trim();
}
export function tarjeta(pref15) {
  const d = pref15.split('').map(Number);
  let s = 0;
  for (let i = 0; i < d.length; i++) { let x = d[d.length - 1 - i]; if (i % 2 === 0) { x *= 2; if (x > 9) x -= 9; } s += x; }
  return (pref15 + ((10 - (s % 10)) % 10)).replace(/(.{4})/g, '$1 ').trim();
}
// PDF minimo valido (una pagina, Helvetica, solo ASCII), con xref calculado.
export function pdfSintetico(lineas) {
  const cont = 'BT /F1 11 Tf 50 750 Td 14 TL ' + lineas.map((l) => '(' + l.replace(/[\\()]/g, (c) => '\\' + c) + ') Tj T*').join(' ') + ' ET';
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', '<< /Length ' + cont.length + ' >>\nstream\n' + cont + '\nendstream'];
  let s = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(s.length); s += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
  const x = s.length;
  s += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  return s + 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + x + '\n%%EOF\n';
}
export function nss(prov, num) {
  const b = Number(num), a = Number(prov);
  const n = b < 10000000 ? b + a * 10000000 : Number(prov + num);
  return prov + '/' + num + '/' + String(n % 97).padStart(2, '0');
}
