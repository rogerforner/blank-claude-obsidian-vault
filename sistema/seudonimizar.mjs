#!/usr/bin/env node
// seudonimizar.mjs: seudonimizacion reversible (seudonimizacion) de un original para que la IA trabaje sin datos que permitan suplantar
// al director. Convierte el original a texto, sistema/seudonimo/motor.py (Presidio + spaCy) detecta y aqui se sustituye por codigos
// estables guardados en el mapa local (fuera del vault). Al final, barrido de residuos: si queda alguno, no escribe nada y sale 1.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parsea, val, Uso, bateria, afirma, tmp, limpiaTmp, ejecuta, abrirDb, areaDeCwd, hoy, RAIZ, RUTA_DB } from './lib.mjs';
import { abrirMapa, leeConfig, raizArchivo, dentroDe, codigoPara, PYTHON, RUTA_MAPA, TIPOS, dni, dniMalo, nie, ibanES, tarjeta, nss, pdfSintetico, casosDni, dniNormal } from './seudonimo/comun.mjs';

const AQUI = fileURLToPath(import.meta.url);
const MOTOR = path.join(path.dirname(AQUI), 'seudonimo', 'motor.py');
const PDFTOTEXT = ['/opt/homebrew/bin/pdftotext', '/usr/local/bin/pdftotext', 'pdftotext'];

const AYUDA = 'Uso: node sistema/seudonimizar.mjs --archivo <ruta en el Archivo> [--area <area>] [--salida <ruta.md>] [--poliza <regex>]...\n'
  + '       node sistema/seudonimizar.mjs <original> [--salida <ruta.md>] [--poliza <regex>]...\n'
  + '  --archivo R  original del Archivo (fuera del vault), con R relativa a su raiz: "01 Hogar/Suministros/factura.pdf".\n'
  + '               Si iCloud lo tiene desalojado, lo descarga antes (brctl download) y espera. Escribe la copia en\n'
  + '               <area>/seudo/<nombre>.md con frontmatter "origen: Archivo/R" y la fecha. Un <original> que cae dentro\n'
  + '               del Archivo se trata igual. La raiz del Archivo: clave "archivo" de config.json (por defecto ~/Documents/Archivo).\n'
  + '  --area A     area de destino (ejemplo/area, general...); por defecto, la del directorio de trabajo\n'
  + '  Convierte el original (pdf, txt, md, csv, tsv, json, eml, docx, doc, rtf, odt, html, xls, xlsx; jpg, png y heic con el OCR de macOS) a texto y sustituye lo que permite suplantar:\n'
  + '    nombres y apellidos (tambien en mayusculas, en castellano y en catalan, con tratamientos Sr./Sra., En/Na/N\') -> iniciales [A. B.] (-2 si chocan);\n'
  + '    DNI/NIE validos (tambien sin el cero inicial, con ceros de mas o partidos por espacios, puntos o guiones; O/I leidos como 0/1) -> [DNI-n]; tarjeta sanitaria [CIP-n],\n'
  + '    NSS [NSS-n], pasaporte [PAS-n]; IBAN valido [IBAN-n ···1234]; tarjeta (Luhn) [TARJ-n ···1234]; poliza, contrato,\n'
  + '    cliente o CUPS [POL-n ···1234]; telefono [TEL-n]; correo [EMAIL-n];\n'
  + '    direccion postal (tambien en mayusculas, abreviada, s/n, punto kilometrico y rural: partida, poligono y parcela) -> [DIR-n Poblacion].\n'
  + '    "~2" detras de un codigo: el mismo dato escrito de otra forma (mayusculas, espacios), para que la vuelta sea exacta.\n'
  + '  No toca importes, fechas, datos medicos, consumos ni nombres de empresas. El mismo dato da siempre el mismo codigo.\n'
  + '  --salida F    escribe el texto seudonimizado en F e imprime el informe; sin --salida (y sin --archivo), texto por stdout e informe por stderr\n'
  + '  --poliza R    patron extra de poliza o contrato (regex de Python; con un grupo, solo se sustituye el grupo)\n'
  + '  Configuracion local opcional (fuera del vault): ~/.local/share/vg-ia/config.json\n'
  + '    {"archivo": "~/Documents/Archivo", "polizas": [regex...], "personas": ["Nombre Apellido"...], "conservar": ["palabra..."]}\n'
  + '  Mapa codigo<->real: ~/.local/share/vg-ia/mapa.db (600). La IA no lo lee; para volver: node sistema/reidentificar.mjs.\n'
  + '  Informe: sustituciones por tipo y barrido de residuos (DNI/NIE tambien sin cero o partidos, con letra valida; IBAN, tarjeta, telefono, correo). Con residuos sale 1 sin escribir.\n'
  + '  Entorno: venv de Python en ~/.local/share/vg-ia/venv (instalacion en README.md, "Seudonimizar"), pdftotext para PDF y openpyxl/xlrd para Excel.\n'
  + '  --prueba [--rojo] | --ayuda.  Salida: 0 bien; 1 residuos o fallo; 2 error de uso.';

// ---------- del original a texto ----------
function decodifica(buf, charset) {
  if (!charset) { try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); } }
  try { return new TextDecoder(charset.toLowerCase()).decode(buf); } catch { return decodifica(buf); }
}
const sinBom = (s) => s.replace(/^﻿/, '');
function pdf(ruta) {
  for (const b of PDFTOTEXT) {
    const r = spawnSync(b, ['-enc', 'UTF-8', ruta, '-'], { encoding: 'utf8', maxBuffer: 1 << 28 });
    if (r.error) continue;
    if (r.status !== 0) throw new Error('pdftotext no puede leer el PDF (exit ' + r.status + ')');
    if (!r.stdout.replace(/\f/g, '').trim()) throw new Uso('el PDF no tiene capa de texto (escaneado): hace falta OCR antes');
    return r.stdout.replace(/\f/g, '\n');
  }
  throw new Error('no hay pdftotext (brew install poppler)');
}
function documento(ruta) {
  let r = spawnSync('textutil', ['-convert', 'txt', '-stdout', ruta], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (!r.error && r.status === 0) return r.stdout;
  r = spawnSync('pandoc', ['-t', 'plain', '--wrap=none', ruta], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (!r.error && r.status === 0) return r.stdout;
  throw new Error('no se puede convertir ' + path.extname(ruta) + ' a texto (ni textutil ni pandoc)');
}
// Correo .eml: cabeceras utiles, texto plano (o HTML sin etiquetas) y nombres de adjuntos.
const qp = (s) => Buffer.from(s.replace(/=\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
const palabras = (s) => s.replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=(?:\s+(?==\?))?/g, (_, cs, e, t) =>
  decodifica(/b/i.test(e) ? Buffer.from(t, 'base64') : qp(t.replace(/_/g, ' ')), cs));
const param = (v, n) => { const m = String(v || '').match(new RegExp(n + '\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))', 'i')); return m ? palabras(m[1] ?? m[2]) : ''; };
function separa(raw) { const m = raw.match(/\r?\n\r?\n/); return m ? [raw.slice(0, m.index), raw.slice(m.index + m[0].length)] : [raw, '']; }
function cabeceras(bloque) {
  const h = {};
  for (const l of bloque.replace(/\r\n/g, '\n').replace(/\n[ \t]+/g, ' ').split('\n')) {
    const i = l.indexOf(':');
    if (i > 0) (h[l.slice(0, i).trim().toLowerCase()] ??= []).push(l.slice(i + 1).trim());
  }
  return h;
}
const deHtml = (s) => s.replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&')
  .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
function parte(h, cuerpo, acc) {
  const ct = (h['content-type'] || ['text/plain'])[0], cte = ((h['content-transfer-encoding'] || [''])[0]).toLowerCase();
  const nombre = param((h['content-disposition'] || [''])[0], 'filename') || param(ct, 'name');
  if (/^multipart\//i.test(ct)) {
    const b = param(ct, 'boundary');
    if (!b) return;
    for (const t of cuerpo.split('--' + b).slice(1)) {
      if (t.startsWith('--')) break;
      const [hh, cc] = separa(t.replace(/^\r?\n/, ''));
      parte(cabeceras(hh), cc, acc);
    }
    return;
  }
  if (/attachment/i.test((h['content-disposition'] || [''])[0]) || (nombre && !/^text\//i.test(ct))) { acc.adjuntos.push(nombre || '(sin nombre)'); return; }
  const bytes = cte === 'base64' ? Buffer.from(cuerpo.replace(/\s+/g, ''), 'base64') : cte === 'quoted-printable' ? qp(cuerpo) : Buffer.from(cuerpo, 'latin1');
  const txt = decodifica(bytes, param(ct, 'charset') || null);
  if (/^text\/html/i.test(ct)) acc.html.push(deHtml(txt)); else if (/^text\//i.test(ct)) acc.plano.push(txt);
}
function eml(buf) {
  const [hb, cuerpo] = separa(buf.toString('latin1'));
  const h = cabeceras(hb), acc = { plano: [], html: [], adjuntos: [] };
  parte(h, cuerpo, acc);
  const cab = [['from', 'De'], ['to', 'Para'], ['cc', 'CC'], ['date', 'Fecha'], ['subject', 'Asunto']]
    .filter(([k]) => h[k]).map(([k, e]) => e + ': ' + palabras(decodifica(Buffer.from(h[k][0], 'latin1'))));
  const texto = (acc.plano.length ? acc.plano : acc.html).join('\n\n').replace(/\r\n/g, '\n').trim();
  return cab.join('\n') + '\n\n' + texto + '\n' + acc.adjuntos.map((a) => '\n[adjunto: ' + a + ']').join('');
}
// Hojas de calculo (extractos bancarios): cada hoja como "## nombre" y una fila por linea con columnas separadas por tabulador.
// Algunos bancos exportan HTML con extension .xls: se trata como documento.
const HOJA_PY = [
  'import sys, datetime',
  'p = sys.argv[1]; out = []',
  'def v(c):',
  '    if c is None: return ""',
  '    if isinstance(c, datetime.datetime): return c.strftime("%Y-%m-%d") if (c.hour, c.minute, c.second) == (0, 0, 0) else c.isoformat(sep=" ")',
  '    if isinstance(c, float) and c.is_integer(): return str(int(c))',
  '    return str(c).strip()',
  'def fila(cs):',
  '    cs = [v(c) for c in cs]',
  '    if any(cs): out.append("\\t".join(cs).rstrip("\\t"))',
  'if p.lower().endswith((".xlsx", ".xlsm")):',
  '    import openpyxl',
  '    wb = openpyxl.load_workbook(p, read_only=True, data_only=True)',
  '    for ws in wb.worksheets:',
  '        out.append("## " + ws.title)',
  '        for r in ws.iter_rows(values_only=True): fila(r)',
  'else:',
  '    import xlrd',
  '    wb = xlrd.open_workbook(p)',
  '    for sh in wb.sheets():',
  '        out.append("## " + sh.name)',
  '        for r in range(sh.nrows):',
  '            cs = []',
  '            for c in sh.row(r):',
  '                if c.ctype == xlrd.XL_CELL_DATE: cs.append(xlrd.xldate.xldate_as_datetime(c.value, wb.datemode))',
  '                else: cs.append(c.value)',
  '            fila(cs)',
  'sys.stdout.write("\\n".join(out) + "\\n")',
].join('\n');
function hoja(ruta) {
  const cab = fs.readFileSync(ruta).subarray(0, 512).toString('latin1');
  if (/^\s*</.test(cab)) return documento(ruta);
  const r = spawnSync(PYTHON, ['-I', '-c', HOJA_PY, ruta], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error('no se puede leer la hoja de calculo: ' + String(r.stderr || '').trim().split('\n').pop() + ' (pip install openpyxl xlrd en el venv)');
  return r.stdout;
}
// Fotos de hojas impresas o manuscritas: OCR local de macOS (Vision) con sistema/seudonimo/ocr.swift. Nada sale del equipo.
function ocr(ruta) {
  const r = spawnSync('xcrun', ['swift', path.join(path.dirname(AQUI), 'seudonimo', 'ocr.swift'), ruta], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error('no se puede leer la imagen con el OCR de macOS: ' + String(r.stderr || r.error || '').trim().split('\n').pop());
  return '<!-- texto de una imagen por OCR: puede tener errores de lectura; los importes y fechas se confirman con el original -->\n' + r.stdout;
}
export function aTexto(ruta) {
  const ext = path.extname(ruta).toLowerCase();
  if (ext === '.pdf') return pdf(ruta);
  if (ext === '.eml') return eml(fs.readFileSync(ruta));
  if (['.docx', '.doc', '.rtf', '.odt', '.html', '.htm', '.webarchive'].includes(ext)) return documento(ruta);
  if (['.xlsx', '.xlsm', '.xls'].includes(ext)) return hoja(ruta);
  if (['.jpg', '.jpeg', '.png', '.heic', '.heif', '.tif', '.tiff'].includes(ext)) return ocr(ruta);
  if (['.txt', '.md', '.csv', '.tsv', '.json', '.xml', '.yaml', '.yml', ''].includes(ext)) return sinBom(decodifica(fs.readFileSync(ruta)));
  throw new Uso('formato no admitido: ' + ext + ' (pdf, txt, md, csv, tsv, json, eml, docx, doc, rtf, odt, html, xls, xlsx, jpg, png, heic)');
}

// ---------- barrido de residuos ----------
const iin = (s) => { const d = s.replace(/\D/g, ''); return /^[3-6]/.test(d) || (+d.slice(0, 4) >= 2221 && +d.slice(0, 4) <= 2720); };
const luhn = (s) => { const d = s.replace(/\D/g, '').split('').map(Number); let t = 0; d.reverse().forEach((x, i) => { if (i % 2) { x *= 2; if (x > 9) x -= 9; } t += x; }); return t % 10 === 0; };
const ibanOk = (s) => { s = s.replace(/[\s-]/g, '').toUpperCase(); if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  return BigInt((s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55))) % 97n === 1n; };
const RESIDUOS = [
  ['DNI', /(?<![\w])\d{2}\.?\d{3}\.?\d{3}[\s-]?[A-Za-z](?![\w])/g],
  ['DNI', /(?<![\w])[XYZxyz][\s-]?\d{7}[\s-]?[A-Za-z](?![\w])/g],
  // DNI/NIE sin cero, con ceros de mas, partidos o con O/I de OCR, solo con la letra buena (lookahead: el tramo en el grupo 1)
  ['DNI', /(?<![\p{L}\p{N}_@./-])(?=((?:[XYZ][ \t\u00a0.\-]{0,3})?\d(?:[ \t\u00a0.\-]{0,3}[0-9OoIl|]){5,9}[ \t\u00a0.\-]{0,3}[A-Za-z])(?![\p{L}\p{N}_@-]|[.,][\p{L}\p{N}_]))/gu, (s) => dniNormal(s) !== null],
  ['IBAN', /(?<![\w])ES\d{2}(?:[ -]?\d{4}){5}(?![\w])/g],
  ['IBAN', /(?<![\w])[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]{4}){2,7}(?:[ -]?[A-Z0-9]{1,4})?(?![\w])/g, ibanOk],
  ['TARJ', /(?<![\w.,])(?:\d{4}[ -]){3}\d{4}(?:\d{1,3})?(?![\w])|(?<![\w.,])\d{15,16}(?![\w])/g, (s) => luhn(s) && iin(s)],
  ['TEL', /(?<![\w+\/.,-])(?:(?:\+|00)34[\s.-]?)?[6789]\d{2}(?:[\s.-]?\d{2,3}){2,3}(?![\w\/-]|[.,]\d)/g,
    (s) => s.replace(/\D/g, '').replace(/^(0034|34)(?=\d{9}$)/, '').length === 9],
  ['TEL', /(?<![\w])\+\d{1,3}[\s.-]?\d(?:[\s.-]?\d){6,13}(?![\w])/g],
  ['EMAIL', /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}/g],
];
export function barrido(texto) {
  const out = [], vistos = [];
  for (const [tipo, re, ok] of RESIDUOS) for (const m of texto.matchAll(re)) {
    const v = m[1] ?? m[0];
    if (ok && !ok(v)) continue;
    const ini = m.index, fin = ini + v.length;
    if (vistos.some((x) => x.tipo === tipo && ini < x.fin && x.ini < fin)) continue;  // el mismo dato visto por dos patrones
    vistos.push({ tipo, ini, fin });
    out.push({ tipo, linea: texto.slice(0, ini).split('\n').length });
  }
  return out;
}

// ---------- seudonimizar ----------
export function seudonimizar(texto, { polizas = [] } = {}) {
  const cfg = leeConfig();
  const db = abrirMapa({ crear: true });
  try {
    const conocidas = db.prepare("SELECT DISTINCT c.real FROM codigos c JOIN identidades i ON i.id = c.identidad WHERE i.tipo = 'PER'").all()
      .map((r) => r.real).filter((x) => x.trim().split(/\s+/).length >= 2);
    const r = spawnSync(PYTHON, ['-I', MOTOR], { input: JSON.stringify({ texto, personas: [...cfg.personas, ...conocidas], polizas: [...cfg.polizas, ...polizas], conservar: cfg.conservar }), encoding: 'utf8', maxBuffer: 1 << 28 });
    if (r.error) throw new Error('no se puede lanzar el motor de Python (' + PYTHON + '): instala el entorno (README.md, "Seudonimizar")');
    if (r.status !== 0) throw new Error('el motor ha fallado (exit ' + r.status + '): ' + String(r.stderr).trim().split('\n').slice(-1)[0]);
    const { spans, modelo } = JSON.parse(r.stdout);
    if (!String(modelo).includes('ca_core_news')) console.error('aviso: sin modelo catalán: los nombres en catalán pueden escaparse (instálalo: README.md, "Seudonimizar")');
    const recuento = Object.fromEntries(TIPOS.map((t) => [t, 0]));
    let salida = '', pos = 0, nuevas = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const s of spans) {
        const real = texto.slice(s.ini, s.fin);
        if (real !== s.valor || s.ini < pos) throw new Error('el motor ha devuelto tramos que no cuadran con el texto');
        const c = codigoPara(db, s.tipo, real, s.poblacion);
        salida += texto.slice(pos, s.ini) + c.codigo;
        pos = s.fin; recuento[s.tipo]++; nuevas += c.nueva;
      }
      salida += texto.slice(pos);
      const residuos = barrido(salida);
      db.exec(residuos.length ? 'ROLLBACK' : 'COMMIT');
      return { salida, recuento, residuos, nuevas, modelo };
    } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
  } finally { db.close(); }
}

function informe(res) {
  const total = Object.values(res.recuento).reduce((a, b) => a + b, 0);
  const tipos = Object.entries(res.recuento).filter(([, n]) => n).map(([t, n]) => t + ' ' + n).join(', ');
  return 'seudonimizado: ' + total + ' sustituciones' + (tipos ? ' (' + tipos + ')' : '') + '; ' + res.nuevas + ' codigos nuevos en el mapa; residuos: ' + res.residuos.length;
}

// ---------- originales del Archivo e iCloud ----------
// iCloud puede tener el original desalojado: fichero sin datos (bandera SF_DATALESS) o, en macOS antiguos, un marcador
// .<nombre>.icloud en su lugar. Se pide la descarga con brctl y se espera. VG_BRCTL y VG_ICLOUD_ESPERA_MS solo para pruebas.
const SF_DATALESS = 0x40000000;
const BRCTL = process.env.VG_BRCTL || 'brctl';
const ESPERA_ICLOUD = Number(process.env.VG_ICLOUD_ESPERA_MS) || 600000;
const marcador = (ruta) => path.join(path.dirname(ruta), '.' + path.basename(ruta) + '.icloud');
export function desalojado(ruta) {
  if (!fs.existsSync(ruta)) return fs.existsSync(marcador(ruta)) ? 'marcador' : null;
  if (process.platform !== 'darwin') return null;
  const r = spawnSync('stat', ['-f', '%Xf', ruta], { encoding: 'utf8' });
  return r.status === 0 && (parseInt(r.stdout.trim(), 16) & SF_DATALESS) ? 'sin datos' : null;
}
const duerme = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function descargaDeICloud(ruta) {
  const como = desalojado(ruta);
  if (!como) return false;
  let r = spawnSync(BRCTL, ['download', ruta], { encoding: 'utf8' });
  if ((r.error || r.status !== 0) && como === 'marcador') r = spawnSync(BRCTL, ['download', marcador(ruta)], { encoding: 'utf8' });
  if (r.error || r.status !== 0) throw new Error('iCloud: brctl download ha fallado (' + (r.error ? r.error.message : 'exit ' + r.status) + ')');
  const fin = Date.now() + ESPERA_ICLOUD;
  while (desalojado(ruta)) {
    if (Date.now() > fin) throw new Error('iCloud no ha descargado el original en ' + Math.round(ESPERA_ICLOUD / 1000) + ' s (sigue desalojado); vuelve a probar con conexion');
    duerme(500);
  }
  return true;
}
// Ruta relativa al Archivo, con / y sin salirse de el.
function relativaAlArchivo(raiz, r) {
  const abs = path.resolve(raiz, r);
  if (!dentroDe(abs, raiz) || path.resolve(raiz) === abs) throw new Uso('--archivo: la ruta tiene que estar dentro del Archivo y ser un fichero');
  return path.relative(path.resolve(raiz), abs).split(path.sep).join('/');
}
function areaDestino(nombre) {
  const db = abrirDb({ soloLectura: true });
  try {
    if (nombre) {
      const a = db.prepare('SELECT area, ruta FROM areas WHERE area = ?').get(nombre);
      if (!a) throw new Uso('--area: no existe en tareas.db: ' + nombre);
      return a;
    }
    const a = areaDeCwd(db);
    if (!a) throw new Uso('sin area: el directorio de trabajo no es la raiz ni un area; usa --area <area>');
    return a;
  } finally { db.close(); }
}
const yamlValor = (s) => (/^[\s'"&*!|>%@`#[\]{},?:-]|: | #|\s$/.test(s) ? JSON.stringify(s) : s);
const origenDe = (texto) => { const m = /^---\n(?:[^\n]*\n)*?origen: (.*)\n/.exec(texto); return m ? m[1] : null; };

function ejecutar(argv) {
  const p = parsea(argv, []);
  const delArchivo = val(p, 'archivo');
  let original = p._[0];
  if (delArchivo ? p._.length : (!original || p._.length > 1)) throw new Uso('uso: node sistema/seudonimizar.mjs --archivo <ruta en el Archivo> [--area <area>] | <original> [--salida <ruta.md>] (--ayuda)');
  const raiz = raizArchivo();
  let rel = null;
  if (delArchivo) rel = relativaAlArchivo(raiz, delArchivo);
  else if (fs.existsSync(raiz) && dentroDe(original, raiz)) rel = relativaAlArchivo(raiz, path.resolve(original));
  if (!rel && val(p, 'area')) throw new Uso('--area solo con un original del Archivo (--archivo)');
  if (rel) {
    if (!fs.existsSync(raiz)) throw new Uso('no existe el Archivo en la raiz configurada (clave "archivo" de config.json)');
    original = path.join(raiz, rel);
    descargaDeICloud(original);
  }
  if (!fs.existsSync(original) || !fs.statSync(original).isFile()) throw new Uso('no existe el fichero: ' + (rel ? 'Archivo/' + rel : original));
  let destino = val(p, 'salida');
  if (rel && !destino) {
    const a = areaDestino(val(p, 'area'));
    destino = path.join(RAIZ, a.ruta, 'seudo', path.basename(rel, path.extname(rel)) + '.md');
  }
  if (destino && fs.existsSync(destino) && fs.realpathSync(destino) === fs.realpathSync(original)) throw new Uso('--salida no puede ser el original');
  if (destino && dentroDe(destino, raiz) && fs.existsSync(raiz)) throw new Uso('la copia seudonimizada no va dentro del Archivo');
  const cabecera = rel ? '---\norigen: ' + yamlValor('Archivo/' + rel) + '\nfecha: ' + hoy() + '\n---\n\n' : '';
  if (rel && fs.existsSync(destino)) {
    const previo = origenDe(fs.readFileSync(destino, 'utf8'));
    if (previo !== yamlValor('Archivo/' + rel)) throw new Uso('ya hay ' + path.relative(process.cwd(), destino) + ' de otro original (' + (previo || 'sin origen') + '): usa --salida <otra ruta>');
  }
  if (barrido(cabecera).length) throw new Uso('la ruta del original tiene datos que no pueden ir al vault (' + barrido(cabecera).map((r) => r.tipo).join(', ') + '): renombra el original en el Archivo');
  const res = seudonimizar(aTexto(original), { polizas: p.f.poliza || [] });
  if (res.residuos.length) {
    const lista = res.residuos.map((r) => r.tipo + ' en la linea ' + r.linea).join('; ');
    console.error('error: ' + res.residuos.length + ' residuos sin seudonimizar, no se ha escrito nada: ' + lista);
    console.error(informe(res));
    process.exitCode = 1;
    return;
  }
  if (destino) {
    fs.mkdirSync(path.dirname(path.resolve(destino)), { recursive: true });
    fs.writeFileSync(destino, cabecera + res.salida);
    console.log(informe(res) + ' -> ' + path.relative(process.cwd(), fs.realpathSync(destino)));
  } else {
    process.stdout.write(res.salida);
    console.error(informe(res));
  }
}

// ---------- pruebas (solo datos sinteticos) ----------
export function sinteticos() {
  const d = { dni1: dni(31415926), dni2: dni(27182818), nie1: nie('Y', 2718281), malo: dniMalo(16180339),
    iban1: ibanES('21000418450200051332'), iban2: ibanES('00491500051234567892'), tarj: tarjeta('400000123456789'), nss: nss('08', '12345678') };
  d.a = 'Contrato de suministro\n\n'
    + 'Don Anselmo Quirós Batet, con DNI ' + d.dni1 + ' y NIE ' + d.nie1 + ', con domicilio en Calle de la Font 14, 3º 2ª, 08720 Vilafranca del Penedès (Barcelona).\n'
    + 'Cuenta de cargo: ' + d.iban1 + '. Tarjeta de pago: ' + d.tarj + '.\n'
    + 'Teléfono de contacto: 612 345 678. Correo: anselmo.quiros@example.com.\n'
    + 'Póliza nº 7788990011 de Seguros Ficticios S.A. Número de cliente: 4455667788.\n'
    + 'NSS ' + d.nss + '. Tarjeta sanitaria: QUBA 0 510101 07. Pasaporte nº PAA123456.\n'
    + 'Referencia interna QX-778899.\n'
    + 'Importe total: 1.234,56 € con fecha 15/03/2026. Diagnóstico: diabetes tipo 2. Consumo de marzo: 350 kWh.\n'
    + 'Firma también su hermana, Brígida Ortuño Llácer, como titular de Iberdrola Clientes S.A.U.\n';
  d.b = '# Seguimiento\n\n'
    + '- Titular: ANSELMO QUIRÓS BATET (DNI ' + d.dni1 + ')\n'
    + '- Cuenta: ' + d.iban1.replace(/ /g, '') + '\n'
    + '- Otra persona: Doña Amparo Quintana Bosch, DNI ' + d.dni2 + ', cuenta ' + d.iban2 + '.\n'
    + '- Contacto: anselmo.quiros@example.com\n';
  d.c = 'Nota rapida\n\nEl DNI ' + d.malo + ' esta mal copiado.\n';
  return d;
}

export function sinteticosCa() {
  const nombres = [
    'Nom i cognoms: Jordina Casals i Pinyol',
    'NOM: ARNAU BOIXADER MASSANA',
    'COGNOMS I NOM: SERRADELL VIDIELLA, MIREIA',
    'A nom de Quimet Bellavista Rovira',
    'A NOM DE LLUCIA FARRERONS ESTRADA',
    "Signat: Oriol Vilaseca d'Armengol",
    'SIGNAT: NÚRIA PUJOLRAS DELS TORRENTS',
    'El Sr. Eudald Montsant Riera i la Sra. Gemma Tarragó Soldevila han signat.',
    "En Pere Garriga Solsona i na Cinta Vallverdú Escoda parlen amb N'Aleix Ginestar Prats.",
    'La Senyora Roser Miralpeix Camprubí viu a Tortosa.',
    'Titular del contracte: Joan Cambra Puig',
    'Signat: Oriol Consell i Mir',
    'CLIENT: JOAN CAMBRA PUIG',
    'Marta Consell Ribes, Pere Escola Vidal i Laia Serra Banc.',
  ];
  const intactos = [
    'CONTRACTE DE SUBMINISTRAMENT', 'TERME DE POTÈNCIA', 'TERME FIX POTÈNCIA CONTRACTADA', 'REBUT MENSUAL',
    "PÒLISSA D'ASSEGURANÇA DE LA LLAR", 'DADES DEL TITULAR', 'CONDICIONS GENERALS', 'NOM DEL CLIENT', 'SIGNAT DIGITALMENT',
    'A NOM DE LA SOCIETAT', 'TITULAR DEL CONTRACTE', 'En Tortosa, a 3 de març de 2026.', "Carrer d'en Robador",
    'Import total: 54,20 € amb venciment el 15/03/2026.', 'Consum de març: 350 kWh', 'Potència contractada: 4,6 kW',
    'Ajuntament de Tortosa', 'MÚTUA GENERAL FICTÍCIA', 'Distribució Elèctrica Fictícia S.L.', 'Agència Tributària de Catalunya',
    'Vivo en Santa Coloma de Gramenet.', 'Treballo en Sant Carles de la Ràpita.',
    'En Sant Joan Despí, a 3 de març de 2026.', 'En Santa Cruz de Tenerife, a 3 de marzo de 2026.', 'En Can Ribes Sabater hi ha la festa.',
    'EN CASO DE IMPAGO, LA COMPAÑÍA PODRÁ RESOLVER EL CONTRATO.', "EN CAS D'IMPAGAMENT ES RESCINDIRÀ EL CONTRACTE.",
    'La botiga és a Na Jordana, al costat del mercat.', "Cala d'en Bou i Na Burguesa", 'SENYOR ALCALDE DE TORTOSA', 'SENYORA REGIDORA DE CULTURA',
    'RESPONSABILITAT CIVIL', 'MÀXIMA DEMANDADA', 'Parròquia de Sant Jaume Apòstol', 'Festa de Sant Joan', 'COGNOMS I NOM',
  ];
  const bilingue = [
    'Titular del contrato / Titular del contracte',
    'La titular, Remei Ferrús Bellmunt, firma el contrato de suministro y acepta las condiciones generales.\tEl titular, en Climent Arasa Fabregat, signa el contracte de subministrament i accepta les condicions generals.',
  ];
  return { nombres, intactos, bilingue };
}

async function prueba(rojo) {
  const d = tmp();
  const env = { VG_MAPA: path.join(d, 'local', 'mapa.db'), VG_SEUDO_CONFIG: path.join(d, 'config.json'), VG_RAIZ: path.join(d, 'vault'), VG_DB: path.join(d, 'vault', 'tareas.db') };
  const ARCH = path.join(d, 'Archivo');
  fs.writeFileSync(env.VG_SEUDO_CONFIG, JSON.stringify({ polizas: ['QX-\\d{6}'], archivo: ARCH }));
  // vault minimo con dos areas y un Archivo sintetico fuera de el
  for (const c of ['vault/prueba/uno', 'vault/prueba/dos', 'Archivo/00 Bandeja', 'Archivo/01 Hogar/Suministros', 'Archivo/02 Banco']) fs.mkdirSync(path.join(d, c), { recursive: true });
  const tareas = path.join(path.dirname(AQUI), 'tareas.mjs');
  for (const [a, desc] of [['general', 'raiz'], ['prueba/uno', 'uno'], ['prueba/dos', 'dos']]) ejecuta(tareas, ['area', a, '--descripcion', desc], { cwd: env.VG_RAIZ, env });
  const enA = (rel, t) => { fs.mkdirSync(path.dirname(path.join(ARCH, rel)), { recursive: true }); fs.writeFileSync(path.join(ARCH, rel), t); return path.join(ARCH, rel); };
  const V = (rel) => path.join(env.VG_RAIZ, rel);
  const leeV = (rel) => fs.readFileSync(V(rel), 'utf8');
  const aEn = (cwd, args, extra = {}) => ejecuta(AQUI, args, { cwd, env: { ...env, ...extra } });
  const cab = (rel) => '---\norigen: Archivo/' + rel + '\nfecha: ' + hoy() + '\n---\n\n';
  const s = sinteticos();
  const w = (n, t) => { fs.writeFileSync(path.join(d, n), t); return path.join(d, n); };
  const a = (args) => ejecuta(AQUI, args, { cwd: d, env });
  const des = (args) => ejecuta(path.join(path.dirname(AQUI), 'reidentificar.mjs'), args, { cwd: d, env });
  const lee = (n) => fs.readFileSync(path.join(d, n), 'utf8');
  const fa = w('a.txt', s.a), fb = w('b.md', s.b), fc = w('c.txt', s.c);
  let ra, rb;
  const reales = [s.dni1, s.nie1, s.iban1, s.tarj, '612 345 678', 'anselmo.quiros@example.com', '7788990011', '4455667788', s.nss,
    'QUBA 0 510101 07', 'PAA123456', 'QX-778899', 'Anselmo', 'Quirós', 'Brígida', 'Ortuño', 'Calle de la Font', '08720'];
  const casos = [
    ['sustituye cada tipo por su codigo', () => {
      ra = a([fa, '--salida', 'a.anon.md']);
      const o = fs.existsSync(path.join(d, 'a.anon.md')) ? lee('a.anon.md') : '';
      const esperados = ['[A. Q. B.]', '[DNI-1]', '[DNI-2]', '[DIR-1 Vilafranca del Penedès (Barcelona)]', '[IBAN-1 ···1332]', '[TARJ-1 ···' + s.tarj.slice(-4) + ']',
        '[TEL-1]', '[EMAIL-1]', '[POL-1 ···0011]', '[POL-2 ···7788]', '[POL-3 ···8899]', '[NSS-1]', '[CIP-1]', '[PAS-1]', '[B. O. L.]'];
      const faltan = esperados.filter((e) => !o.includes(e));
      afirma(ra.code === 0 && faltan.length === 0, 'faltan ' + faltan.join(' ') + ' | ' + ra.out);
    }],
    ['no queda ningun dato real', () => { const o = lee('a.anon.md'); const quedan = reales.filter((x) => o.includes(x)); afirma(quedan.length === 0, 'quedan ' + quedan.length + ' datos'); }],
    ['conserva importes, fechas, salud, consumos y empresas', () => {
      const o = lee('a.anon.md');
      const faltan = ['1.234,56 €', '15/03/2026', 'diabetes tipo 2', '350 kWh', 'Iberdrola Clientes S.A.U.', 'Seguros Ficticios S.A.', 'Contrato de suministro'].filter((x) => !o.includes(x));
      afirma(faltan.length === 0, 'falta ' + faltan.join(', '));
    }],
    ['informe: recuento por tipo y residuos 0', () => afirma(/^seudonimizado: 15 sustituciones \(PER 2, DNI 2, CIP 1, NSS 1, PAS 1, IBAN 1, TARJ 1, POL 3, TEL 1, EMAIL 1, DIR 1\); 15 codigos nuevos en el mapa; residuos: 0 -> a\.anon\.md$/m.test(ra.stdout), ra.out)],
    ['estable entre documentos (y ~2 para otra grafia, -2 si chocan iniciales)', () => {
      rb = a([fb, '--salida', 'b.anon.md']);
      const o = fs.existsSync(path.join(d, 'b.anon.md')) ? lee('b.anon.md') : '';
      const faltan = ['[A. Q. B.~2]', '(DNI [DNI-1])', '[IBAN-1~2 ···1332]', '[A. Q. B.-2]', '[DNI-3]', '[IBAN-2 ···' + s.iban2.slice(-4) + ']', 'Contacto: [EMAIL-1]'].filter((x) => !o.includes(x));
      afirma(rb.code === 0 && faltan.length === 0, 'faltan ' + faltan.join(' ') + ' | ' + rb.out + ' | ' + o);
    }],
    ['ida y vuelta exacta con reidentificar (a la bandeja del Archivo)', () => {
      const r1 = des(['a.anon.md']), r2 = des(['b.anon.md']);
      const bandeja = (n) => fs.readFileSync(path.join(ARCH, '00 Bandeja', n), 'utf8');
      afirma(r1.code === 0 && r2.code === 0 && bandeja('a.anon.md') === s.a && bandeja('b.anon.md') === s.b, r1.out + r2.out);
    }],
    ['reidentificar no saca datos por la salida', () => {
      const r = des(['a.anon.md']);
      afirma(/^hecho: 15 codigos sustituidos/.test(r.stdout) && !reales.some((x) => r.out.includes(x)), r.out);
    }],
    ['residuo: DNI con letra mala, sale 1 y no escribe', () => {
      const r = a([fc, '--salida', 'c.anon.md']);
      afirma(r.code === 1 && /1 residuos.*DNI en la linea 3/.test(r.out) && !fs.existsSync(path.join(d, 'c.anon.md')) && !r.out.includes(s.malo), r.out);
    }],
    ['el mapa queda con permisos 600 y su carpeta 700', () => {
      const m = fs.statSync(env.VG_MAPA).mode & 0o777, c = fs.statSync(path.dirname(env.VG_MAPA)).mode & 0o777;
      afirma(m === 0o600 && c === 0o700, m.toString(8) + ' ' + c.toString(8));
    }],
    ['PDF: lo convierte con pdftotext', () => {
      w('p.pdf', pdfSintetico(['Titular: Anselmo Quiros Batet', 'DNI ' + s.dni1 + ' y telefono 612 345 678']));
      const r = a([path.join(d, 'p.pdf')]);
      afirma(r.code === 0 && /DNI \[DNI-1\] y telefono \[TEL-1\]/.test(r.stdout) && !r.stdout.includes(s.dni1), r.out);
    }],
    ['eml: cabeceras, quoted-printable y asunto codificado', () => {
      w('m.eml', 'From: Anselmo =?UTF-8?Q?Quir=C3=B3s?= Batet <anselmo.quiros@example.com>\r\nTo: otra@example.org\r\nSubject: =?UTF-8?B?' + Buffer.from('Póliza renovada').toString('base64') + '?=\r\n'
        + 'MIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\nTel=C3=A9fono: 612 345 678. Importe 99,90 =E2=82=AC.\r\n');
      const r = a([path.join(d, 'm.eml')]);
      afirma(r.code === 0 && /^De: \[A\. Q\. B\.(~\d)?\] <\[EMAIL-1\]>$/m.test(r.stdout) && /Asunto: Póliza renovada/.test(r.stdout) && /Teléfono: \[TEL-1\]\. Importe 99,90 €/.test(r.stdout), r.out);
    }],
    ['xlsx y csv de un extracto: columnas por tabulador, IBAN y nombre sustituidos, importes y fechas intactos', () => {
      const x = path.join(d, 'e.xlsx');
      const py = 'import openpyxl, datetime, sys\nwb = openpyxl.Workbook(); ws = wb.active; ws.title = "Movimientos"\nws.append(["Fecha", "Concepto", "Importe"])\nws.append([datetime.datetime(2026, 12, 1), "TRANSF. A Anselmo Quiros Batet " + sys.argv[2], -45.5])\nwb.save(sys.argv[1])';
      const cv = spawnSync(PYTHON, ['-I', '-c', py, x, s.iban1]);
      afirma(cv.status === 0, 'openpyxl no crea el xlsx: ' + cv.stderr);
      const r = a([x]);
      afirma(r.code === 0 && /^## Movimientos$/m.test(r.stdout) && /^2026-12-01\tTRANSF\. A \[A\. Q\. B\.(~\d)?\] \[IBAN-\d+ ···\d{4}\]\t-45\.5$/m.test(r.stdout) && !r.stdout.includes(s.iban1), r.out);
      const c = w('e.csv', 'Fecha;Concepto;Importe\n01/12/2026;Bizum a Anselmo Quiros Batet;-12,00\n');
      const rc = a([c]);
      afirma(rc.code === 0 && /01\/12\/2026;Bizum a \[A\. Q\. B\.(~\d)?\];-12,00/.test(rc.stdout), rc.out);
    }],
    ['imagen (OCR de macOS): texto leído y sustituido', () => {
      w('o.pdf', pdfSintetico(['Gastos fijos de Anselmo Quiros Batet', 'Luz 45,30 euros', 'DNI ' + s.dni1]));
      const cv = spawnSync('sips', ['-s', 'format', 'png', '-Z', '1600', path.join(d, 'o.pdf'), '--out', path.join(d, 'o.png')], { encoding: 'utf8' });
      afirma(cv.status === 0, 'sips no convierte el PDF a PNG');
      const r = a([path.join(d, 'o.png')]);
      afirma(r.code === 0 && /Luz 45,30/.test(r.stdout) && /\[DNI-1\]/.test(r.stdout) && !r.stdout.includes(s.dni1) && !/Quiros/.test(r.stdout), r.out);
    }],
    ['docx (textutil)', () => {
      const t = w('w.txt', 'Titular: Brígida Ortuño Llácer, DNI ' + s.dni2 + '.\n');
      const cv = spawnSync('textutil', ['-convert', 'docx', '-output', path.join(d, 'w.docx'), t]);
      afirma(cv.status === 0, 'textutil no convierte a docx');
      const r = a([path.join(d, 'w.docx')]);
      afirma(r.code === 0 && /Titular: \[B\. O\. L\.\], DNI \[DNI-3\]/.test(r.stdout), r.out);
    }],
    ['--salida no pisa el original y errores de uso salen con 2', () => {
      afirma(a([fa, '--salida', fa]).code === 2 && a([]).code === 2 && a(['no-existe.txt']).code === 2 && lee('a.txt') === s.a, 'codigos');
    }],
    ['--archivo: copia en <area>/seudo/<nombre>.md con origen y fecha', () => {
      enA('01 Hogar/Suministros/contrato luz.txt', s.a);
      const r = aEn(V('prueba/uno'), ['--archivo', '01 Hogar/Suministros/contrato luz.txt']);
      const o = fs.existsSync(V('prueba/uno/seudo/contrato luz.md')) ? leeV('prueba/uno/seudo/contrato luz.md') : '';
      afirma(r.code === 0 && o.startsWith(cab('01 Hogar/Suministros/contrato luz.txt')) && o.includes('[DNI-1]') && !reales.some((x) => o.includes(x))
        && /-> seudo\/contrato luz\.md$/m.test(r.stdout), r.out + ' | ' + o.slice(0, 120));
    }],
    ['--area elige el area; una ruta absoluta dentro del Archivo cuenta como del Archivo', () => {
      const f = enA('02 Banco/extracto.txt', s.b);
      const r = aEn(env.VG_RAIZ, [f, '--area', 'prueba/dos']);
      const o = fs.existsSync(V('prueba/dos/seudo/extracto.md')) ? leeV('prueba/dos/seudo/extracto.md') : '';
      afirma(r.code === 0 && o.startsWith(cab('02 Banco/extracto.txt')) && o.includes('[DNI-3]'), r.out);
    }],
    ['no pisa la copia de otro original con el mismo nombre (2); la del mismo original se rehace', () => {
      enA('02 Banco/contrato luz.txt', 'Otro contrato.\n');
      const antes = leeV('prueba/uno/seudo/contrato luz.md');
      const r = aEn(V('prueba/uno'), ['--archivo', '02 Banco/contrato luz.txt']);
      const r2 = aEn(V('prueba/uno'), ['--archivo', '01 Hogar/Suministros/contrato luz.txt']);
      afirma(r.code === 2 && /de otro original/.test(r.out) && r2.code === 0 && leeV('prueba/uno/seudo/contrato luz.md') === antes, r.out + r2.out);
    }],
    ['la copia del Archivo vuelve exacta con reidentificar (cabecera incluida)', () => {
      const r = ejecuta(path.join(path.dirname(AQUI), 'reidentificar.mjs'), ['seudo/contrato luz.md'], { cwd: V('prueba/uno'), env });
      const o = fs.readFileSync(path.join(ARCH, '00 Bandeja', 'contrato luz.md'), 'utf8');
      afirma(r.code === 0 && o === cab('01 Hogar/Suministros/contrato luz.txt') + s.a, r.out);
    }],
    ['iCloud: original desalojado (.icloud) se descarga con brctl y se espera', () => {
      enA('01 Hogar/.desalojado.txt.icloud', 'marcador');
      fs.writeFileSync(path.join(d, 'icloud-fuente.txt'), s.c.replace(s.malo, s.dni2));
      const brctl = path.join(d, 'brctl.sh');
      fs.writeFileSync(brctl, '#!/bin/sh\necho "$@" >> "$(dirname "$0")/brctl.log"\n'
        + '( sleep 1; cp "$(dirname "$0")/icloud-fuente.txt" "$2"; rm -f "$(dirname "$2")/.$(basename "$2").icloud" ) >/dev/null 2>&1 &\n', { mode: 0o755 });
      const r = aEn(V('prueba/uno'), ['--archivo', '01 Hogar/desalojado.txt'], { VG_BRCTL: brctl });
      const log = fs.existsSync(path.join(d, 'brctl.log')) ? fs.readFileSync(path.join(d, 'brctl.log'), 'utf8') : '';
      const o = fs.existsSync(V('prueba/uno/seudo/desalojado.md')) ? leeV('prueba/uno/seudo/desalojado.md') : '';
      afirma(r.code === 0 && /^download .*\/01 Hogar\/desalojado\.txt$/m.test(log) && o.includes('[DNI-3]'), r.out + ' | ' + log);
    }],
    ['iCloud: si no llega a descargarse, sale 1 sin escribir', () => {
      enA('01 Hogar/.nunca.txt.icloud', 'marcador');
      const r = aEn(V('prueba/uno'), ['--archivo', '01 Hogar/nunca.txt'], { VG_BRCTL: '/usr/bin/true', VG_ICLOUD_ESPERA_MS: '1200' });
      afirma(r.code === 1 && /iCloud no ha descargado/.test(r.out) && !fs.existsSync(V('prueba/uno/seudo/nunca.md')), r.out);
    }],
    ['un fichero normal no cuenta como desalojado', () => afirma(desalojado(fa) === null && desalojado(path.join(d, 'no-existe')) === null, 'desalojado')],
    ['fuera del Archivo, sin area, area desconocida o dato en el nombre: 2 y no escribe', () => {
      enA('01 Hogar/dni ' + s.dni1 + '.txt', 'Nada.\n');
      const c = [aEn(V('prueba/uno'), ['--archivo', '../fuera.txt']).code, aEn(d, ['--archivo', '01 Hogar/Suministros/contrato luz.txt']).code,
        aEn(env.VG_RAIZ, ['--archivo', '01 Hogar/Suministros/contrato luz.txt', '--area', 'prueba/nada']).code, aEn(d, [fa, '--area', 'prueba/uno']).code,
        aEn(V('prueba/uno'), ['--archivo', '01 Hogar/dni ' + s.dni1 + '.txt']).code];
      afirma(c.every((x) => x === 2) && !fs.existsSync(V('seudo')) && !fs.existsSync(V('prueba/uno/seudo/dni ' + s.dni1 + '.md')), 'codigos ' + c.join(' '));
    }],
    ['barrido: DNI/NIE sin cero, con ceros de mas, partidos y con O/l de OCR', () => {
      const { positivos, negativos } = casosDni();
      const p = barrido(positivos.join('\n')), n = barrido(negativos.join('\n')).filter((x) => x.tipo === 'DNI');
      afirma(p.length === positivos.length && p.every((x, i) => x.tipo === 'DNI' && x.linea === i + 1) && n.length === 0,
        'positivos ' + p.length + '/' + positivos.length + ', negativos con DNI ' + n.length);
    }],
    ['motor: esos DNI pasan a [DNI-n]; el mismo DNI con otra grafia, ~2', () => {
      const { positivos, negativos } = casosDni();
      const entero = dni(1234567);
      const f = w('n2.txt', positivos.join('\n') + '\n' + entero + '\n' + negativos.join('\n') + '\n');
      const r = ejecuta(AQUI, [f, '--salida', 'n2.anon.md'], { cwd: d, env: { ...env, VG_MAPA: path.join(d, 'mapas', 'n2', 'mapa.db') } });
      const o = fs.existsSync(path.join(d, 'n2.anon.md')) ? lee('n2.anon.md') : '';
      const l = o.split('\n');
      const k = (l[0].match(/^\[DNI-(\d+)\]$/) || [])[1];
      const vivos = positivos.filter((x) => o.includes(x));
      const lit = negativos.filter((x) => !/^612 /.test(x) && !o.includes(x));
      afirma(r.code === 0 && k && l[positivos.length] === '[DNI-' + k + '~2]' && vivos.length === 0 && lit.length === 0, 'k ' + k + ' | vivos ' + vivos.length + ' | negativos tocados ' + lit.join(' ; ') + ' | ' + r.out);
    }],
    ['nombres en mayusculas fuera del mapa -> iniciales; encabezados intactos', () => {
      const nombres = ['EUSEBIA TARRAGÓ MIRALLES', 'ROSENDO PALAU VIDAL ESCRIG', 'FERMÍN LLORACH SUBIRATS'];
      const intactos = ['CONTRATO DE SUMINISTRO', 'FACTURA', 'TERMINO DE POTENCIA', 'CONDICIONES GENERALES', 'DATOS DEL TITULAR', 'IBERDROLA CLIENTES S.A.U.',
        'TITULAR DEL CONTRATO', 'D. CONSEJERO DELEGADO', 'El consejero delegado firma.', 'TITULAR SEGURO HOGAR', 'NOMBRE DEL CLIENTE', 'NOMBRE LA SOCIEDAD',
        'FIRMADO EN BARCELONA', 'SR. JUEZ DE PAZ', 'A NOMBRE DE OTRA PERSONA', 'TITULAR COMUNIDAD DE PROPIETARIOS EDIFICIO SOL'];
      // con Dr./Dra. delante: a iniciales
      const doctores = ['GUMERSINDA TORRALBA ESCUDÉ', 'PANCRACIO VILLALBA MOR'];
      const t = 'Titular: ' + nombres[0] + '\nD. ' + nombres[1] + '\nNombre: ' + nombres[2] + '\n\n' + intactos.join('\n') + '\n\n' + nombres.join('\n') + '\n\n'
        + 'Atendido por la Dra. ' + doctores[0] + '\n\nINFORME MÉDICO\nDR. ' + doctores[1] + '\nCOLEGIADO 12345\n';
      const f = w('n3.txt', t);
      const r = ejecuta(AQUI, [f, '--salida', 'n3.anon.md'], { cwd: d, env: { ...env, VG_MAPA: path.join(d, 'mapas', 'n3', 'mapa.db') } });
      const o = fs.existsSync(path.join(d, 'n3.anon.md')) ? lee('n3.anon.md') : '';
      const palabras = nombres.concat(doctores).join(' ').split(' ').filter((x) => x.length > 2);
      const quedan = palabras.filter((x) => o.includes(x));
      const faltan = ['[E. T. M.]', '[R. P. V. E.]', '[F. L. S.]', 'Dra. [G. T. E.]', 'DR. [P. V. M.]', ...intactos].filter((x) => !o.includes(x));
      afirma(r.code === 0 && quedan.length === 0 && faltan.length === 0, 'quedan ' + quedan.join(' ') + ' | faltan ' + faltan.join(' ; ') + ' | ' + r.out);
    }],
    ['direcciones en mayusculas, abreviadas, s/n, Km y rurales -> [DIR-n]; lo que no es direccion, intacto', () => {
      const pos = ['CALLE DE LA FONT 14, 08720 VILAFRANCA DEL PENEDÈS (BARCELONA)', 'AVDA. DEL MAR 22', 'CL MAJOR 5', 'PZA ESPANYA 1', 'Calle Nueva s/n',
        'Ctra. N-340 Km 1.050', 'PARTIDA LA FONT VELLA, POLÍGONO 7 PARCELA 123', 'polígono 7 parcela 124',
        'CALLE NUEVA SIN NÚMERO', 'PASSATGE DEL REC 3', 'Passatge Pujades 7', 'Ptge. Sant Pere 9', 'PTGE. DE LA FONT 11', 'TRAVESSERA DE GRÀCIA 120', 'Travessera de les Corts 45',
        'URB. LAS PALMERAS, PARCELA 12'];
      const int = ['a costa de 300 euros', 'VÍA DE PAGO 2', 'INCL. 3 UNIDADES', 'Consumo de marzo: 350 kWh', 'CONTRATO DE SUMINISTRO'];
      const f = w('n4.txt', pos.concat(int).join('\n\n') + '\n');
      const r = ejecuta(AQUI, [f, '--salida', 'n4.anon.md'], { cwd: d, env: { ...env, VG_MAPA: path.join(d, 'mapas', 'n4', 'mapa.db') } });
      const o = fs.existsSync(path.join(d, 'n4.anon.md')) ? lee('n4.anon.md') : '';
      const l = o.replace(/\n$/, '').split('\n\n');
      const mal = pos.filter((x, i) => !/^\[DIR-\d+[^\]]*\]$/.test(l[i] || '')).concat(int.filter((x, i) => l[pos.length + i] !== x));
      afirma(r.code === 0 && l.length === pos.length + int.length && mal.length === 0 && (l[0] || '').includes('VILAFRANCA DEL PENEDÈS (BARCELONA)'), 'mal ' + mal.join(' ; ') + ' | ' + r.out);
    }],
    ['motor y filtro.mjs detectan los mismos DNI', () => {
      const { positivos, negativos } = casosDni();
      const t = positivos.join('\n') + '\n' + negativos.join('\n') + '\n';
      const f = w('n5.txt', t);
      const r = ejecuta(AQUI, [f, '--salida', 'n5.anon.md'], { cwd: d, env: { ...env, VG_MAPA: path.join(d, 'mapas', 'n5a', 'mapa.db') } });
      const o = fs.existsSync(path.join(d, 'n5.anon.md')) ? lee('n5.anon.md') : '';
      const hook = ejecuta(path.join(path.dirname(AQUI), 'privacidad', 'hook.mjs'), ['post'], { cwd: d, env: { CLAUDE_CODE_ENTRYPOINT: 'cli', ...env, VG_MAPA: path.join(d, 'mapas', 'n5b', 'mapa.db') },
        input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: f }, tool_use_id: 't1',
          tool_response: { type: 'text', file: { filePath: f, content: t, numLines: 1, startLine: 1, totalLines: 1 } } }) });
      let c = ''; try { c = JSON.parse(hook.stdout).hookSpecificOutput.updatedToolOutput.file.content; } catch { /* sin salida */ }
      const cuenta = (x) => (x.match(/\[DNI-\d+(?:~\d+)?\]/g) || []).length;
      // la linea de telefonos (TEL) solo la sustituye el motor: filtro.mjs no tiene reconocedor de TEL
      const tel = positivos.length + negativos.findIndex((x) => /^612 /.test(x));
      const sinTel = (x) => x.split('\n').filter((_, i) => i !== tel).join('\n');
      afirma(r.code === 0 && sinTel(o) === sinTel(c) && cuenta(o) === positivos.length, 'motor ' + cuenta(o) + ', filtro ' + cuenta(c) + ', esperados ' + positivos.length + ' | ' + r.out);
    }],
    ['catalán: nombres con tratamientos y contextos -> iniciales', () => {
      const { nombres } = sinteticosCa();
      const ctx = new Set(['nom', 'cognoms', 'signat', 'titular', 'del', 'contracte', 'client', 'sra', 'senyora', 'han', 'parlen', 'amb', 'viu', 'tortosa', 'dels', 'la', 'el']);
      const palabras = nombres.join(' ').split(/[^\p{L}]+/u).filter((x) => x.length > 2 && !ctx.has(x.toLowerCase()));
      const f = w('n6.txt', nombres.join('\n\n') + '\n');
      const r = ejecuta(AQUI, [f, '--salida', 'n6.anon.md'], { cwd: d, env: { ...env, VG_MAPA: path.join(d, 'mapas', 'n6', 'mapa.db') } });
      const o = fs.existsSync(path.join(d, 'n6.anon.md')) ? lee('n6.anon.md') : '';
      const quedan = palabras.filter((x) => o.includes(x));
      const faltan = ['Sr. [', 'Sra. [', 'En [', 'na [', "N'[", 'Senyora ['].filter((x) => !o.includes(x));
      afirma(r.code === 0 && quedan.length === 0 && faltan.length === 0, 'quedan ' + quedan.join(' ') + ' | faltan ' + faltan.join(' ; ') + ' | ' + r.out);
    }],
    ['catalán: términos de factura, organismos y contexto intactos', () => {
      const { intactos } = sinteticosCa();
      const f = w('n7.txt', intactos.join('\n\n') + '\n');
      const r = ejecuta(AQUI, [f, '--salida', 'n7.anon.md'], { cwd: d, env: { ...env, VG_MAPA: path.join(d, 'mapas', 'n7', 'mapa.db') } });
      const o = fs.existsSync(path.join(d, 'n7.anon.md')) ? lee('n7.anon.md') : '';
      const l = o.replace(/\n$/, '').split('\n\n');
      const mal = intactos.filter((x, i) => l[i] !== x);
      afirma(r.code === 0 && mal.length === 0, 'cambiadas ' + mal.join(' ; ') + ' | ' + r.out);
    }],
    ['bilingüe: los nombres de las dos lenguas -> iniciales', () => {
      const { bilingue } = sinteticosCa();
      const palabras = ['Remei', 'Ferrús', 'Bellmunt', 'Climent', 'Arasa', 'Fabregat'];
      const f = w('n8.txt', bilingue.join('\n\n') + '\n');
      const r = ejecuta(AQUI, [f, '--salida', 'n8.anon.md'], { cwd: d, env: { ...env, VG_MAPA: path.join(d, 'mapas', 'n8', 'mapa.db') } });
      const o = fs.existsSync(path.join(d, 'n8.anon.md')) ? lee('n8.anon.md') : '';
      const quedan = palabras.filter((x) => o.includes(x));
      afirma(r.code === 0 && quedan.length === 0, 'quedan ' + quedan.join(' ') + ' | ' + r.out);
    }],
    ['mayúsculas, colas en minúscula, nombre invertido y Altra: nombre fuera, contexto intacto', () => {
      const t = 'CONDICIONS PARTICULARS DEL CONTRACTE DE SUBMINISTRAMENT. BO SOCIAL. MÀXIMA DEMANDADA. IMPORT TOTAL.\n\n'
        + 'Ho signa Joan Cambra Puig i\n\nMaria Pons Riera ha pagat el rebut.\n\nCognoms i nom: Bonet Sabaté, Aleix\n\n'
        + 'Apellidos y nombre: Ferrer Calvo, Lucía\n\nLa Sra. Marta Altra Vives viu a Reus.\n\nALTRA DOCUMENTACIÓ ADJUNTA\n';
      const palabras = ['Joan', 'Cambra', 'Puig', 'Maria', 'Pons', 'Riera', 'Bonet', 'Sabaté', 'Aleix', 'Ferrer', 'Calvo', 'Lucía', 'Marta', 'Altra', 'Vives'];
      const f = w('n9.txt', t);
      const r = ejecuta(AQUI, [f, '--salida', 'n9.anon.md'], { cwd: d, env: { ...env, VG_MAPA: path.join(d, 'mapas', 'n9', 'mapa.db') } });
      const o = fs.existsSync(path.join(d, 'n9.anon.md')) ? lee('n9.anon.md') : '';
      const quedan = palabras.filter((x) => o.includes(x));
      const faltan = ['CONDICIONS PARTICULARS DEL CONTRACTE DE SUBMINISTRAMENT. BO SOCIAL. MÀXIMA DEMANDADA. IMPORT TOTAL.', 'Ho signa [', '] i\n',
        '] ha pagat el rebut.', 'Cognoms i nom: [', 'Apellidos y nombre: [', 'Sra. [', 'ALTRA DOCUMENTACIÓ ADJUNTA'].filter((x) => !o.includes(x));
      afirma(r.code === 0 && quedan.length === 0 && faltan.length === 0, 'quedan ' + quedan.join(' ') + ' | faltan ' + faltan.join(' ; ') + ' | ' + r.out);
    }],
    ['término pegado al nombre, nombre tras un solape y etiqueta con salto: nombre fuera, términos intactos', () => {
      const t = 'Apellidos y nombre: Ferrer Calvo, Lucía\nLucía Ferrer firma.\n\nPARTE DEMANDADA MARIA PONS RIERA\n\nPagado por JOSEP CIVIL PONS.\n\n'
        + 'TITULAR JOSEP PONS RIERA\n\nJOSÉ GARCÍA LÓPEZ CLIENTE\n\nApellidos y nombre: de la Fuente Ruiz, Ana\n\nCognoms i nom:\nGarcía López, María\n\n'
        + "L'ALTRA PART CONTRACTANT accepta.\n\nIMPORTE MEDIO DIARIO\nPOTENCIA MAXIMA DEMANDADA\nBONO SOCIAL APLICADO\n\nSR. JUEZ DE PAZ\n\n"
        + 'La Sra. Regidora Puig va dir que no.\n\nSr. Jutge de Pau de Reus\n\nREGIDORA DE MEDI AMBIENT ANNA PUIG\n\nApellidos y nombre:\nDomicilio, Población\n';
      const palabras = ['Ferrer', 'Calvo', 'Lucía', 'MARIA', 'PONS', 'RIERA', 'JOSEP', 'JOSÉ', 'GARCÍA', 'LÓPEZ', 'Fuente', 'Ruiz', 'Ana', 'García', 'López', 'María', 'Puig', 'ANNA', 'PUIG'];
      const f = w('n10.txt', t);
      const r = ejecuta(AQUI, [f, '--salida', 'n10.anon.md'], { cwd: d, env: { ...env, VG_MAPA: path.join(d, 'mapas', 'n10', 'mapa.db') } });
      const o = fs.existsSync(path.join(d, 'n10.anon.md')) ? lee('n10.anon.md') : '';
      const quedan = palabras.filter((x) => new RegExp('(?<![\\p{L}])' + x + '(?![\\p{L}])', 'u').test(o));
      const faltan = ['PARTE DEMANDADA [', 'TITULAR [', '] CLIENTE', "L'ALTRA PART CONTRACTANT accepta.", 'IMPORTE MEDIO DIARIO\nPOTENCIA MAXIMA DEMANDADA\nBONO SOCIAL APLICADO',
        'SR. JUEZ DE PAZ', 'Sra. Regidora [', 'Sr. Jutge de Pau de Reus', 'REGIDORA DE MEDI AMBIENT [', 'Apellidos y nombre:\nDomicilio, Población'].filter((x) => !o.includes(x));
      afirma(r.code === 0 && quedan.length === 0 && faltan.length === 0, 'quedan ' + quedan.join(' ') + ' | faltan ' + faltan.join(' ; ') + ' | ' + r.out);
    }],
  ];
  await bateria('seudonimizar.mjs', casos, rojo);
  limpiaTmp(d);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(AQUI)) {
  const a = process.argv.slice(2);
  if (a.includes('--ayuda')) console.log(AYUDA);
  else if (a.includes('--prueba')) await prueba(a.includes('--rojo'));
  else {
    try { ejecutar(a); }
    catch (e) { if (e instanceof Uso) { console.error('error: ' + e.message); process.exitCode = 2; } else { console.error('error: ' + (e && e.message ? e.message : String(e))); process.exitCode = 1; } }
  }
}
