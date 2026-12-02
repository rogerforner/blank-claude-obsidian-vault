#!/usr/bin/env node
// evidencia.mjs: conserva como evidencia los documentos descargados de la web (cuándo se aplica: hechos de tareas.db).
// Sin dependencias. Los modos de red hablan solo con los hosts fijos de este fichero (RED, mas abajo), sin opcion para
// cambiarlos; solo --prueba los sustituye, dentro de su proceso, por un servidor local.
// Salidas: 0 bien, 1 error interno o prueba fallida, 2 uso, 3 red o servicio sin respuesta, 4 comprobacion fallida.
import { readFileSync, writeFileSync, existsSync, mkdtempSync, mkdirSync, rmSync, readdirSync, appendFileSync, copyFileSync, symlinkSync, statSync, realpathSync, lstatSync } from 'node:fs';
import { createHash, randomBytes, generateKeyPairSync, sign as cryptoSign, verify as cryptoVerify, X509Certificate } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { isIP } from 'node:net';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AYUDA = `Uso:
  evidencia.mjs --manifiesto <lote>   crea manifiesto.tsv y manifiesto.tsq a partir de <lote>/lote.tsv
  evidencia.mjs --verificar <lote>    re-hashea los ficheros, comprueba el .tsq y cada .tsr, y la TSL guardada
  evidencia.mjs --sellar <lote>       pide sello RFC 3161 del manifiesto a la ACCV y a FreeTSA (manifiesto.accv.tsr, .freetsa.tsr)
  evidencia.mjs --tsl <lote>          descarga la TSL a TSL-AAAA-MM-DD.xml, anota su sha256 y corre --verificar
  evidencia.mjs --wayback-guardar <lote>    Save Page Now de cada URL del lote (publica la URL); anota wayback.tsv
  evidencia.mjs --wayback-comprobar <lote>  baja la captura id_ y compara su sha256 con el manifiesto (sin captura: 4, pendiente)
  evidencia.mjs --cerrar <lote>       manifiesto-cierre.tsv (hashes de todo el lote), su .tsq y sus dos sellos
  evidencia.mjs --descargar <lote>    descarga las filas cuyo fichero no existe (GET, sin cookies, solo hosts de "# hosts:")
  evidencia.mjs --prueba [--rojo]     bateria de pruebas en un directorio temporal; la parte de red usa un servidor local.
                                      --rojo invierte las aserciones: tiene que salir con 3 (la prueba sabe fallar)
  evidencia.mjs --ayuda
Lote: carpeta con lote.tsv (columnas ruta, url, utc_inicio, utc_fin, cabeceras; separadas por tabulador).
  ruta       relativa al lote, sin salir de el. url: la de descarga, o - si no hay.
  cabeceras  ruta a un fichero con lineas "Nombre: valor" (opcional, - si no hay).
  Las lineas que empiezan por # son comentario; "# hosts: a.com b.com" declara los hosts permitidos.
Cada modo anade una linea a <lote>/registro.log (hora UTC, modo, resultado, hashes).
--manifiesto no sobrescribe un manifiesto existente. En --verificar, una TSL guardada (TSL-*.xml) sirve para
  decir si el firmante de cada .tsr figura como TSA cualificada (QTST) en servicio "granted"; si no figura se
  avisa pero no es fallo. La firma XML de la TSL no se verifica.
Red: hosts fijos en el codigo (tss.accv.es:8318 por http, unica excepcion; freetsa.org, tsl.digital.gob.es, web.archive.org y
  archive.org por https), solo GET y POST sin cookies, redirecciones solo dentro de la lista, 60 s por peticion, tope de 200 MB.
  --descargar, --wayback-guardar y --wayback-comprobar aplican ademas el filtro de URL al documento; los dos primeros exigen
  "# hosts:" en lote.tsv. Un sello o un fichero ya existentes no se sobrescriben.
Salidas: 0 bien, 1 error interno o prueba fallida, 2 uso (incluida una URL o host no permitidos, sin tocar la red), 3 red o
servicio sin respuesta, 4 comprobacion fallida (hash que no casa, sello invalido, manifiesto ya existente, captura
pendiente o distinta, descarga que supera el tope).`;

class Salida extends Error { constructor(codigo, msg) { super(msg); this.codigo = codigo; } }

// ---------- DER ----------
const longitud = (n) => {
  if (n < 128) return Buffer.from([n]);
  const b = []; let x = n;
  while (x > 0) { b.unshift(x & 255); x = Math.floor(x / 256); }
  return Buffer.from([0x80 | b.length, ...b]);
};
const tlv = (tag, ...partes) => { const c = Buffer.concat(partes); return Buffer.concat([Buffer.from([tag]), longitud(c.length), c]); };
const derSeq = (...p) => tlv(0x30, ...p);
const derSet = (...p) => tlv(0x31, ...p);
const derInt = (v) => {
  let b = typeof v === 'number' ? Buffer.from(v.toString(16).padStart(v.toString(16).length % 2 ? v.toString(16).length + 1 : v.toString(16).length, '0'), 'hex') : Buffer.from(v);
  if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
  return tlv(0x02, b);
};
const derOctet = (b) => tlv(0x04, b);
const derBool = (v) => tlv(0x01, Buffer.from([v ? 0xff : 0]));
const derNull = () => Buffer.from([0x05, 0x00]);
const derOid = (s) => {
  const n = s.split('.').map(Number);
  const out = [n[0] * 40 + n[1]];
  for (const x of n.slice(2)) {
    const t = [x & 127]; let y = Math.floor(x / 128);
    while (y > 0) { t.unshift((y & 127) | 128); y = Math.floor(y / 128); }
    out.push(...t);
  }
  return tlv(0x06, Buffer.from(out));
};
const OID = {
  sha256: '2.16.840.1.101.3.4.2.1', sha384: '2.16.840.1.101.3.4.2.2', sha512: '2.16.840.1.101.3.4.2.3', sha1: '1.3.14.3.2.26',
  signedData: '1.2.840.113549.1.7.2', tstInfo: '1.2.840.113549.1.9.16.1.4', messageDigest: '1.2.840.113549.1.9.4',
  contentType: '1.2.840.113549.1.9.3', ecdsaSha256: '1.2.840.10045.4.3.2', cn: '2.5.4.3',
};
const HASH_DE_OID = { [OID.sha256]: 'sha256', [OID.sha384]: 'sha384', [OID.sha512]: 'sha512', [OID.sha1]: 'sha1' };

function leerTlv(buf, off = 0) {
  if (off + 2 > buf.length) throw new Error('DER truncado');
  const tag = buf[off]; let l = buf[off + 1]; let p = off + 2;
  if (l & 0x80) {
    const n = l & 0x7f; if (n === 0 || n > 4 || p + n > buf.length) throw new Error('longitud DER no soportada');
    l = 0; for (let i = 0; i < n; i++) l = l * 256 + buf[p + i];
    p += n;
  }
  if (p + l > buf.length) throw new Error('DER truncado');
  return { tag, ini: off, cont: p, fin: p + l, buf };
}
const contenido = (n) => n.buf.subarray(n.cont, n.fin);
const bruto = (n) => n.buf.subarray(n.ini, n.fin);
function hijos(n) {
  const out = []; let o = n.cont;
  while (o < n.fin) { const h = leerTlv(n.buf, o); out.push(h); o = h.fin; }
  return out;
}
function oidATexto(n) {
  const b = contenido(n); const out = [Math.floor(b[0] / 40), b[0] % 40]; let v = 0;
  for (let i = 1; i < b.length; i++) { v = v * 128 + (b[i] & 127); if (!(b[i] & 128)) { out.push(v); v = 0; } }
  return out.join('.');
}
const hex = (b) => Buffer.from(b).toString('hex');
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const ahora = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

// ---------- Peticion RFC 3161 ----------
export function construirTsq(hashHex, conNonce = true) {
  const imprint = derSeq(derSeq(derOid(OID.sha256), derNull()), derOctet(Buffer.from(hashHex, 'hex')));
  const partes = [derInt(1), imprint];
  if (conNonce) { const n = randomBytes(8); n[0] &= 0x7f; if (n[0] === 0) n[0] = 1; partes.push(derInt(n)); }
  partes.push(derBool(true));
  return derSeq(...partes);
}
function leerTsq(buf) {
  const raiz = leerTlv(buf, 0); const k = hijos(raiz);
  const imp = hijos(k[1]);
  return { alg: HASH_DE_OID[oidATexto(hijos(imp[0])[0])] || '?', imprint: hex(contenido(imp[1])) };
}

// ---------- Respuesta RFC 3161 ----------
function generalizada(txt) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\.\d+)?Z$/.exec(txt);
  return m ? m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':' + m[6] + (m[7] || '') + 'Z' : txt;
}
export function analizarTsr(buf) {
  const r = { status: null, errores: [] };
  let resp;
  try { resp = leerTlv(buf, 0); } catch (e) { r.errores.push('no es DER: ' + e.message); return r; }
  try {
    const k = hijos(resp);
    r.status = Number(hex(contenido(hijos(k[0])[0])) || '0', 16);
    if (r.status > 1) { r.errores.push('estado ' + r.status + ' (no concedido)'); return r; }
    if (!k[1]) { r.errores.push('sin timeStampToken'); return r; }
    const sd = hijos(hijos(k[1])[1])[0];
    const sk = hijos(sd);
    const encap = sk[2]; const ek = hijos(encap);
    const eOct = hijos(ek[1])[0];
    const tst = contenido(eOct);
    const tk = hijos(leerTlv(tst, 0));
    r.politica = oidATexto(tk[1]);
    const imp = hijos(tk[2]);
    r.imprintAlg = HASH_DE_OID[oidATexto(hijos(imp[0])[0])] || '?';
    r.imprint = hex(contenido(imp[1]));
    const gt = tk.find((x) => x.tag === 0x18);
    r.genTime = gt ? generalizada(contenido(gt).toString('ascii')) : null;
    let certs = []; let si = null;
    for (const x of sk.slice(3)) {
      if (x.tag === 0xa0) certs = hijos(x).map((c) => bruto(c));
      else if (x.tag === 0x31) si = x;
    }
    const s = hijos(hijos(si)[0]);
    const algDig = HASH_DE_OID[oidATexto(hijos(s[2])[0])];
    let i = 3; let attrs = null;
    if (s[i].tag === 0xa0) { attrs = s[i]; i++; }
    const firma = contenido(s[i + 1]);
    let datos = tst;
    if (attrs) {
      const reetiq = Buffer.from(bruto(attrs)); reetiq[0] = 0x31; datos = reetiq;
      let md = null;
      for (const a of hijos(attrs)) {
        const ak = hijos(a);
        if (oidATexto(ak[0]) === OID.messageDigest) md = contenido(hijos(ak[1])[0]);
      }
      const esperado = createHash(algDig).update(tst).digest();
      if (!md || !Buffer.from(md).equals(esperado)) r.errores.push('messageDigest de los atributos firmados no casa con el TSTInfo');
    }
    r.firmante = null;
    for (const c of certs) {
      let x; try { x = new X509Certificate(c); } catch { continue; }
      try {
        if (cryptoVerify(algDig, datos, x.publicKey, firma)) { r.firmante = { huella: sha256(c), sujeto: x.subject.replace(/\n/g, ', '), cert: x }; break; }
      } catch { /* siguiente */ }
    }
    if (!r.firmante) r.errores.push(certs.length ? 'ningun certificado del sello verifica la firma CMS' : 'el sello no trae certificados: firma no verificable');
  } catch (e) { r.errores.push('estructura del sello ilegible: ' + e.message); }
  return r;
}

// ---------- TSL ----------
export function qtstDeTsl(xml) {
  const sinHist = xml.replace(/<(?:\w+:)?ServiceHistory>[\s\S]*?<\/(?:\w+:)?ServiceHistory>/g, '');
  const certs = [];
  for (const m of sinHist.matchAll(/<(?:\w+:)?TSPService>([\s\S]*?)<\/(?:\w+:)?TSPService>/g)) {
    const bloque = m[1];
    const tipo = /<(?:\w+:)?ServiceTypeIdentifier>\s*([^<]+?)\s*</.exec(bloque);
    const estado = /<(?:\w+:)?ServiceStatus>\s*([^<]+?)\s*</.exec(bloque);
    if (!tipo || !estado) continue;
    if (!/\/Svctype\/TSA\/QTST$/.test(tipo[1]) || !/\/granted$/.test(estado[1])) continue;
    for (const c of bloque.matchAll(/<(?:\w+:)?X509Certificate>\s*([^<]+?)\s*</g)) {
      try { certs.push(new X509Certificate(Buffer.from(c[1].replace(/\s+/g, ''), 'base64'))); } catch { /* cert ilegible */ }
    }
  }
  return certs;
}
export function cualificacion(firmante, certsQtst) {
  if (!firmante) return 'sin firmante';
  for (const c of certsQtst) if (sha256(c.raw) === firmante.huella) return 'cualificada (huella del firmante en la TSL)';
  for (const c of certsQtst) { try { if (firmante.cert.verify(c.publicKey)) return 'cualificada (firmante emitido por un certificado QTST de la TSL)'; } catch { /* no */ } }
  return 'NO cualificada (el firmante no figura como QTST granted en la TSL)';
}

// ---------- Filtro de URL ----------
export function filtrarUrl(texto, hosts = null) {
  let u;
  try { u = new URL(texto); } catch { return { ok: false, motivo: 'URL ilegible' }; }
  if (u.protocol !== 'https:') return { ok: false, motivo: 'solo https' };
  if (u.username || u.password) return { ok: false, motivo: 'credenciales en la URL' };
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (isIP(h)) return { ok: false, motivo: 'IP literal' };
  if (h === 'localhost' || /\.(local|localhost|internal|lan|home\.arpa)$/.test(h)) return { ok: false, motivo: 'host local' };
  if (!h.includes('.')) return { ok: false, motivo: 'host sin dominio' };
  if (hosts && !hosts.includes(h)) return { ok: false, motivo: 'host fuera de "# hosts:"' };
  return { ok: true, host: h };
}

// ---------- Lote ----------
function leerLote(lote) {
  const f = path.join(lote, 'lote.tsv');
  if (!existsSync(f)) throw new Salida(2, 'no existe ' + f);
  const filas = []; let hosts = null; let cab = true;
  for (const l of readFileSync(f, 'utf8').split(/\r?\n/)) {
    if (!l.trim()) continue;
    if (l.startsWith('#')) { const m = /^#\s*hosts:\s*(.*)$/i.exec(l); if (m) hosts = m[1].toLowerCase().split(/\s+/).filter(Boolean); continue; }
    const c = l.split('\t');
    if (cab) { cab = false; if (c[0].trim() === 'ruta') continue; }
    filas.push({ ruta: c[0].trim(), url: (c[1] || '-').trim(), ini: (c[2] || '-').trim(), fin: (c[3] || '-').trim(), cab: (c[4] || '-').trim() });
  }
  if (!filas.length) throw new Salida(2, 'lote.tsv sin filas');
  return { filas, hosts };
}
function rutaDentro(lote, rel) {
  const base = path.resolve(lote); const abs = path.resolve(base, rel);
  if (path.isAbsolute(rel) || !(abs === base || abs.startsWith(base + path.sep))) throw new Salida(2, 'ruta fuera del lote: ' + rel);
  return abs;
}
// Rutas de lote.tsv y del manifiesto: relativas al lote, pueden salir de el con ".." (el original vive en el fuentes/ del
// area, junto al lote) siempre que, resueltas con realpath, queden dentro del arbol git que contiene al lote.
// Sin .git en ningun ancestro rige la regla estricta (solo dentro del lote). Lo que el script escribe sigue dentro del lote.
function raizGit(lote) {
  let d = realpathSync(path.resolve(lote));
  for (;;) {
    if (existsSync(path.join(d, '.git'))) return d;
    const p = path.dirname(d); if (p === d) return null;
    d = p;
  }
}
function realFlexible(abs) {
  try { return realpathSync(abs); } catch {
    try { lstatSync(abs); throw new Salida(2, 'ruta fuera del arbol: enlace simbolico roto ' + abs); } catch (e) { if (e instanceof Salida) throw e; }
    const p = path.dirname(abs); if (p === abs) return abs;
    return path.join(realFlexible(p), path.basename(abs));
  }
}
function rutaArbol(lote, rel) {
  const raiz = raizGit(lote);
  if (!raiz) return rutaDentro(lote, rel);
  if (path.isAbsolute(rel)) throw new Salida(2, 'ruta fuera del lote: ' + rel);
  const abs = path.resolve(lote, rel); const r = realFlexible(abs);
  if (!(r === raiz || r.startsWith(raiz + path.sep))) throw new Salida(2, 'ruta fuera del arbol: ' + rel);
  return abs;
}
function cabecera(texto, nombre) {
  const re = new RegExp('^' + nombre + '\\s*:\\s*(.*)$', 'im'); const m = re.exec(texto);
  return m ? m[1].trim().replace(/\t/g, ' ') : '-';
}
function extra(ruta, bin, args) {
  const r = spawnSync(bin, args, { encoding: 'utf8' });
  if (r.error || r.status === null) return null;
  return (r.stdout || '') + (r.stderr || '');
}
function metaPdf(abs) {
  const nd = 'no disponible';
  if (!abs.toLowerCase().endsWith('.pdf')) return { cd: nd, md: nd, pr: nd, firma: nd };
  const info = extra(abs, 'pdfinfo', [abs]);
  const lin = (t, k) => { const m = new RegExp('^' + k + ':\\s*(.*)$', 'm').exec(t || ''); return m ? m[1].trim().replace(/\t/g, ' ') : nd; };
  const sig = extra(abs, 'pdfsig', [abs]);
  return {
    cd: info === null ? nd : lin(info, 'CreationDate'), md: info === null ? nd : lin(info, 'ModDate'),
    pr: info === null ? nd : lin(info, 'Producer'),
    firma: sig === null ? nd : sig.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 3).join(' | ').replace(/\t/g, ' ').slice(0, 200).replace(/'[^']*'/, "'<fichero>'"),
  };
}
function registrar(lote, modo, resultado, hashes = '') {
  appendFileSync(path.join(lote, 'registro.log'), ahora() + '\t' + modo + '\t' + resultado + '\t' + hashes + '\n');
}
const COLUMNAS = ['sha256', 'bytes', 'ruta', 'url', 'utc_inicio', 'utc_fin', 'last_modified', 'etag', 'content_type', 'content_length', 'date', 'pdf_creation_date', 'pdf_mod_date', 'pdf_producer', 'pdf_firma'];

function modoManifiesto(lote) {
  const { filas } = leerLote(lote);
  const man = path.join(lote, 'manifiesto.tsv');
  if (existsSync(man) || existsSync(path.join(lote, 'manifiesto.tsq'))) throw new Salida(4, 'ya existe un manifiesto en ' + lote + ': no se sobrescribe');
  const out = [COLUMNAS.join('\t')];
  for (const f of filas) {
    const abs = rutaArbol(lote, f.ruta);
    if (!existsSync(abs) || !statSync(abs).isFile()) throw new Salida(4, 'no existe el fichero ' + f.ruta);
    const dat = readFileSync(abs);
    let cabs = '';
    if (f.cab !== '-') { const ca = rutaArbol(lote, f.cab); if (!existsSync(ca)) throw new Salida(4, 'no existe el fichero de cabeceras ' + f.cab); cabs = readFileSync(ca, 'utf8'); }
    const m = metaPdf(abs);
    out.push([sha256(dat), dat.length, f.ruta, f.url, f.ini, f.fin, cabecera(cabs, 'Last-Modified'), cabecera(cabs, 'ETag'), cabecera(cabs, 'Content-Type'), cabecera(cabs, 'Content-Length'), cabecera(cabs, 'Date'), m.cd, m.md, m.pr, m.firma].join('\t'));
  }
  const txt = out.join('\n') + '\n';
  writeFileSync(man, txt);
  const h = sha256(Buffer.from(txt));
  writeFileSync(path.join(lote, 'manifiesto.tsq'), construirTsq(h, true));
  registrar(lote, '--manifiesto', 'ok ' + filas.length + ' ficheros', 'manifiesto.tsv=' + h);
  console.log('[OK] manifiesto.tsv (' + filas.length + ' ficheros) sha256=' + h);
  console.log('[OK] manifiesto.tsq');
  return 0;
}

function modoVerificar(lote) {
  const man = path.join(lote, 'manifiesto.tsv');
  if (!existsSync(man)) throw new Salida(2, 'no hay manifiesto.tsv en ' + lote);
  let fallos = 0;
  const L = (ok, txt) => { console.log((ok ? '[OK] ' : '[FALLA] ') + txt); if (!ok) fallos++; };
  const manBytes = readFileSync(man); const hMan = sha256(manBytes);
  const filas = manBytes.toString('utf8').split('\n').filter(Boolean).slice(1).map((l) => l.split('\t'));
  for (const c of filas) {
    let abs; try { abs = rutaArbol(lote, c[2]); } catch { L(false, c[2] + ' ruta fuera del lote o del arbol'); continue; }
    if (!existsSync(abs)) { L(false, c[2] + ' falta'); continue; }
    const h = sha256(readFileSync(abs));
    L(h === c[0], c[2] + (h === c[0] ? ' hash coincide ' + h : ' hash distinto: manifiesto ' + c[0] + ', ahora ' + h));
  }
  const tsq = path.join(lote, 'manifiesto.tsq');
  if (existsSync(tsq)) {
    try { const q = leerTsq(readFileSync(tsq)); L(q.imprint === hMan, 'manifiesto.tsq imprint ' + (q.imprint === hMan ? 'casa con el manifiesto' : 'NO casa con el manifiesto')); }
    catch (e) { L(false, 'manifiesto.tsq ilegible: ' + e.message); }
  } else console.log('[AVISO] sin manifiesto.tsq');
  const tsls = readdirSync(lote).filter((n) => /^TSL-.*\.xml$/.test(n)).sort();
  const qtst = tsls.length ? qtstDeTsl(readFileSync(path.join(lote, tsls[tsls.length - 1]), 'utf8')) : null;
  if (qtst) console.log('[INFO] TSL ' + tsls[tsls.length - 1] + ': ' + qtst.length + ' certificados QTST granted');
  const tsrs = readdirSync(lote).filter((n) => n.endsWith('.tsr')).sort();
  if (!tsrs.length) console.log('[AVISO] sin ficheros .tsr: el manifiesto aun no esta sellado');
  for (const n of tsrs) {
    const r = analizarTsr(readFileSync(path.join(lote, n)));
    const errs = [...r.errores];
    const esCierre = n.startsWith('manifiesto-cierre.');
    const objetivo = esCierre ? (existsSync(path.join(lote, 'manifiesto-cierre.tsv')) ? sha256(readFileSync(path.join(lote, 'manifiesto-cierre.tsv'))) : null) : hMan;
    if (objetivo === null) errs.push('no existe manifiesto-cierre.tsv');
    else if (r.imprint && (r.imprintAlg !== 'sha256' || r.imprint !== objetivo)) errs.push('messageImprint no casa con el sha256 del ' + (esCierre ? 'cierre' : 'manifiesto'));
    if (errs.length) { L(false, n + ': ' + errs.join('; ')); continue; }
    L(true, n + ' concedido, genTime ' + r.genTime + ', politica ' + r.politica + ', firmante ' + r.firmante.sujeto + ' (' + r.firmante.huella.slice(0, 16) + '), imprint casa, firma CMS valida');
    console.log('[INFO] ' + n + ' cualificacion: ' + (qtst ? cualificacion(r.firmante, qtst) : 'sin TSL guardada, no comprobada'));
  }
  registrar(lote, '--verificar', fallos ? 'fallos=' + fallos : 'ok', 'manifiesto.tsv=' + hMan);
  if (fallos) throw new Salida(4, fallos + ' comprobaciones fallidas');
  return 0;
}

// ---------- Red ----------
// Unicos hosts del codigo. Sin opcion de CLI ni variable de entorno para cambiarlos.
const RED = {
  accv: 'http://tss.accv.es:8318/tsa',            // unica URL http: del codigo (puerto 8318 de la ACCV)
  freetsa: 'https://freetsa.org/tsr',
  tsl: 'https://tsl.digital.gob.es/TSL.xml',
  wbSave: 'https://web.archive.org/save/',
  wbWeb: 'https://web.archive.org/web/',
};
const HOSTS_ARCHIVE = ['web.archive.org', 'archive.org'];
const TOPE_BYTES = 200 * 1024 * 1024;
const TIMEOUT_MS = 60000;
const USER_AGENT = 'evidencia.mjs/1.0 (Node)';
const CTX_REAL = { reescribir: (u) => u, tope: TOPE_BYTES };

// Una peticion: valida cada destino (el inicial y los de cada redireccion), sin cookies, sin credenciales.
async function pedir(ctx, { url, metodo = 'GET', cuerpo = null, cabeceras = {}, permitidos, excepcionHttp = null }) {
  let actual = url; let saltos = 0;
  for (;;) {
    if (actual !== excepcionHttp) {
      const f = filtrarUrl(actual, permitidos);
      if (!f.ok) throw new Salida(2, 'destino no permitido (' + f.motivo + '): ' + actual);
    }
    let r;
    try {
      r = await fetch(ctx.reescribir(actual), { method: metodo, body: cuerpo, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'User-Agent': USER_AGENT, ...cabeceras } });
    } catch (e) { throw new Salida(3, 'sin respuesta de ' + new URL(actual).host + ': ' + ((e && e.cause && e.cause.code) || (e && e.message))); }
    const loc = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && loc) {
      if (r.body) await r.body.cancel().catch(() => {});
      if (metodo !== 'GET') throw new Salida(3, 'redireccion inesperada a una peticion ' + metodo + ' de ' + new URL(actual).host);
      if (++saltos > 5) throw new Salida(3, 'demasiadas redirecciones desde ' + url);
      actual = new URL(loc, actual).href;
      continue;
    }
    const declarado = Number(r.headers.get('content-length') || 0);
    if (declarado > ctx.tope) { if (r.body) await r.body.cancel().catch(() => {}); throw new Salida(4, 'la respuesta supera el tope de ' + ctx.tope + ' bytes'); }
    const trozos = []; let total = 0;
    try {
      if (r.body) for await (const c of r.body) {
        total += c.length;
        if (total > ctx.tope) throw new Salida(4, 'la respuesta supera el tope de ' + ctx.tope + ' bytes');
        trozos.push(Buffer.from(c));
      }
    } catch (e) { if (e instanceof Salida) throw e; throw new Salida(3, 'respuesta cortada de ' + new URL(actual).host + ': ' + (e && e.message)); }
    return { status: r.status, headers: r.headers, cuerpo: Buffer.concat(trozos), url: actual };
  }
}

function exigirManifiesto(lote, nombre = 'manifiesto') {
  if (!existsSync(path.join(lote, nombre + '.tsv')) || !existsSync(path.join(lote, nombre + '.tsq'))) throw new Salida(2, 'faltan ' + nombre + '.tsv o ' + nombre + '.tsq en ' + lote + ' (primero ' + (nombre === 'manifiesto' ? '--manifiesto' : '--cerrar') + ')');
}

// Pide el sello de <base>.tsq a las dos TSA; guarda lo que responde bien y sale 3 si alguna falla.
async function sellarBase(lote, base, ctx, modo) {
  const imprint = leerTsq(readFileSync(path.join(lote, base + '.tsq'))).imprint;
  const tsq = readFileSync(path.join(lote, base + '.tsq'));
  const servicios = [{ id: 'accv', url: RED.accv, exc: RED.accv, host: 'tss.accv.es' }, { id: 'freetsa', url: RED.freetsa, exc: null, host: 'freetsa.org' }];
  let fallos = 0; const res = []; const hashes = [];
  for (const s of servicios) {
    const destino = path.join(lote, base + '.' + s.id + '.tsr');
    if (existsSync(destino)) { console.log('[INFO] ' + base + '.' + s.id + '.tsr ya existe: no se pide otra vez'); res.push(s.id + '=existente'); continue; }
    try {
      const r = await pedir(ctx, { url: s.url, metodo: 'POST', cuerpo: tsq, cabeceras: { 'Content-Type': 'application/timestamp-query', Accept: 'application/timestamp-reply' }, permitidos: [s.host], excepcionHttp: s.exc });
      if (r.status !== 200) throw new Salida(3, 'HTTP ' + r.status);
      const a = analizarTsr(r.cuerpo);
      if (a.errores.length) throw new Salida(3, 'respuesta no valida: ' + a.errores.join('; '));
      if (a.imprintAlg !== 'sha256' || a.imprint !== imprint) throw new Salida(3, 'el sello no corresponde a nuestra peticion (messageImprint distinto)');
      writeFileSync(destino, r.cuerpo);
      const h = sha256(r.cuerpo); hashes.push(base + '.' + s.id + '.tsr=' + h);
      console.log('[OK] ' + base + '.' + s.id + '.tsr genTime ' + a.genTime + ' sha256=' + h);
      res.push(s.id + '=ok');
    } catch (e) {
      if (e instanceof Salida && e.codigo === 2) throw e;
      fallos++; res.push(s.id + '=fallo');
      console.error('[FALLA] ' + s.id + ': ' + (e && e.message));
    }
  }
  registrar(lote, modo, res.join(' '), hashes.join(' '));
  if (fallos) throw new Salida(3, fallos + ' de ' + servicios.length + ' sellos sin obtener (los obtenidos quedan guardados; repite el modo para el resto)');
  return 0;
}
async function modoSellar(lote, ctx) { exigirManifiesto(lote); return sellarBase(lote, 'manifiesto', ctx, '--sellar'); }

async function modoTsl(lote, ctx) {
  const r = await pedir(ctx, { url: RED.tsl, permitidos: ['tsl.digital.gob.es'] });
  if (r.status !== 200) throw new Salida(3, 'la TSL responde HTTP ' + r.status);
  if (!/TrustServiceStatusList/.test(r.cuerpo.toString('utf8', 0, 4000))) throw new Salida(3, 'la respuesta no parece una TSL');
  const destino = path.join(lote, 'TSL-' + ahora().slice(0, 10) + '.xml'); const h = sha256(r.cuerpo);
  if (existsSync(destino) && sha256(readFileSync(destino)) !== h) throw new Salida(4, destino + ' ya existe con otro contenido: no se sobrescribe');
  writeFileSync(destino, r.cuerpo);
  registrar(lote, '--tsl', 'ok ' + r.cuerpo.length + ' bytes', path.basename(destino) + '=' + h);
  console.log('[OK] ' + path.basename(destino) + ' sha256=' + h);
  return modoVerificar(lote);
}

function urlsDelLote(lote, exigirHosts) {
  const { filas, hosts } = leerLote(lote);
  if (exigirHosts && (!hosts || !hosts.length)) throw new Salida(2, 'este modo exige una linea "# hosts:" en lote.tsv');
  for (const f of filas) { if (f.url === '-') continue; const v = filtrarUrl(f.url, hosts); if (!v.ok) throw new Salida(2, f.ruta + ': URL no permitida (' + v.motivo + '): ' + f.url); }
  return { filas, hosts };
}

async function modoDescargar(lote, ctx) {
  const { filas, hosts } = urlsDelLote(lote, true);
  const pend = filas.filter((f) => f.url !== '-' && !existsSync(rutaArbol(lote, f.ruta)));
  if (!pend.length) { console.log('[INFO] ningun fichero pendiente de descarga'); return 0; }
  for (const f of pend) {
    const ini = ahora();
    const r = await pedir(ctx, { url: f.url, permitidos: hosts });
    const fin = ahora();
    if (r.status !== 200) throw new Salida(3, f.url + ' responde HTTP ' + r.status);
    const abs = rutaArbol(lote, f.ruta);
    const cabAbs = f.cab !== '-' ? rutaArbol(lote, f.cab) : abs + '.cabeceras.txt';
    if (existsSync(cabAbs)) throw new Salida(4, 'ya existe ' + path.relative(lote, cabAbs) + ': no se sobrescribe');
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, r.cuerpo);
    writeFileSync(cabAbs, [...r.headers].map(([k, v]) => k + ': ' + v).join('\n') + '\n');
    const h = sha256(r.cuerpo);
    registrar(lote, '--descargar', 'ok ' + f.ruta + ' ' + r.cuerpo.length + ' bytes', f.ruta + '=' + h);
    console.log('[OK] ' + f.ruta + ' ' + r.cuerpo.length + ' bytes sha256=' + h);
    console.log('[INFO] utc_inicio=' + ini + ' utc_fin=' + fin + ' cabeceras=' + path.relative(lote, cabAbs) + ' (rellenalos en lote.tsv antes de --manifiesto)');
  }
  return 0;
}

async function modoWaybackGuardar(lote, ctx) {
  const { filas, hosts } = urlsDelLote(lote, true);
  const wb = path.join(lote, 'wayback.tsv');
  // Repetible: las URL con fila y marca de tiempo en wayback.tsv no se piden otra vez.
  const hechas = new Map();
  if (existsSync(wb)) for (const l of readFileSync(wb, 'utf8').split('\n').filter(Boolean).slice(1)) { const c = l.split('\t'); if (/^\d{14}$/.test(c[0]) && c[1]) hechas.set(c[1], c[0]); }
  let fallos = 0; let yaEstaban = 0; let capturadas = 0;
  for (const f of filas) {
    if (f.url === '-') continue;
    if (hechas.has(f.url)) { yaEstaban++; console.log('[INFO] ya capturada ' + hechas.get(f.url) + ' ' + f.url); continue; }
    try {
      const r = await pedir(ctx, { url: RED.wbSave + f.url, permitidos: HOSTS_ARCHIVE });
      if (r.status >= 400) throw new Salida(3, 'Save Page Now responde HTTP ' + r.status);
      const m = /\/web\/(\d{14})/.exec(r.url) || /\/web\/(\d{14})/.exec(r.headers.get('content-location') || '');
      if (!m) throw new Salida(3, 'Save Page Now no devolvio marca de tiempo');
      if (!existsSync(wb)) writeFileSync(wb, 'timestamp\turl\tregistrado_utc\n');
      appendFileSync(wb, m[1] + '\t' + f.url + '\t' + ahora() + '\n');
      registrar(lote, '--wayback-guardar', 'ok ' + m[1], f.url);
      console.log('[OK] ' + f.url + ' capturada ' + m[1]);
      capturadas++; hechas.set(f.url, m[1]);
    } catch (e) {
      if (e instanceof Salida && e.codigo === 2) throw e;
      fallos++; console.error('[FALLA] ' + f.url + ': ' + (e && e.message));
      registrar(lote, '--wayback-guardar', 'fallo', f.url);
    }
  }
  console.log('[INFO] resumen: ' + yaEstaban + ' ya estaban, ' + capturadas + ' capturadas ahora, ' + fallos + ' fallan');
  if (fallos) throw new Salida(3, fallos + ' URL sin captura');
  return 0;
}

async function modoWaybackComprobar(lote, ctx) {
  exigirManifiesto(lote);
  const wb = path.join(lote, 'wayback.tsv');
  if (!existsSync(wb)) throw new Salida(2, 'no hay wayback.tsv en ' + lote + ' (primero --wayback-guardar)');
  const man = readFileSync(path.join(lote, 'manifiesto.tsv'), 'utf8').split('\n').filter(Boolean).slice(1).map((l) => l.split('\t'));
  const ultimas = new Map();
  for (const l of readFileSync(wb, 'utf8').split('\n').filter(Boolean).slice(1)) { const c = l.split('\t'); ultimas.set(c[1], c[0]); }
  let malas = 0; let red = 0;
  // Con filas repetidas de una URL se comprueba la mas reciente (la ultima del fichero).
  for (const c of man) if (c[3] && c[3] !== '-' && !ultimas.has(c[3])) { console.log('[FALLA] ' + c[3] + ': sin ninguna captura en wayback.tsv'); malas++; }
  for (const [url, ts] of ultimas) {
    const fila = man.find((c) => c[3] === url);
    if (!fila) { console.log('[FALLA] ' + url + ': no figura en el manifiesto'); malas++; continue; }
    try {
      const r = await pedir(ctx, { url: RED.wbWeb + ts + 'id_/' + url, permitidos: HOSTS_ARCHIVE });
      if (r.status === 404) { console.log('[PENDIENTE] ' + url + ': la captura ' + ts + ' aun no existe'); malas++; registrar(lote, '--wayback-comprobar', 'pendiente ' + ts, url); continue; }
      if (r.status !== 200) throw new Salida(3, 'HTTP ' + r.status);
      const h = sha256(r.cuerpo);
      if (h !== fila[0]) { console.log('[FALLA] ' + url + ': la captura ' + ts + ' tiene sha256 ' + h + ' y el manifiesto ' + fila[0]); malas++; registrar(lote, '--wayback-comprobar', 'distinta ' + ts, url + '=' + h); continue; }
      console.log('[OK] ' + url + ': la captura ' + ts + ' coincide (' + h + ')');
      registrar(lote, '--wayback-comprobar', 'coincide ' + ts, url + '=' + h);
    } catch (e) {
      if (e instanceof Salida && e.codigo === 2) throw e;
      red++; console.error('[FALLA] ' + url + ': ' + (e && e.message));
    }
  }
  if (malas) throw new Salida(4, malas + ' capturas pendientes, distintas o sin fila en el manifiesto');
  if (red) throw new Salida(3, red + ' comprobaciones sin respuesta');
  return 0;
}

async function modoCerrar(lote, ctx) {
  exigirManifiesto(lote);
  const tsv = path.join(lote, 'manifiesto-cierre.tsv'); const tsq = path.join(lote, 'manifiesto-cierre.tsq');
  if (existsSync(path.join(lote, 'manifiesto-cierre.accv.tsr')) && existsSync(path.join(lote, 'manifiesto-cierre.freetsa.tsr'))) throw new Salida(4, 'el lote ya esta cerrado con los dos sellos');
  if (!existsSync(tsv)) {
    // Solo los ficheros del lote: los originales externos (referenciados con ../) ya estan en manifiesto.tsv, cuyo hash entra aqui.
    const nombres = readdirSync(lote, { recursive: true }).map(String).filter((n) => !path.basename(n).startsWith('manifiesto-cierre.') && statSync(path.join(lote, n)).isFile()).sort();
    const filas = ['sha256\tbytes\truta'];
    for (const n of nombres) { const d = readFileSync(path.join(lote, n)); filas.push(sha256(d) + '\t' + d.length + '\t' + n); }
    const txt = filas.join('\n') + '\n';
    writeFileSync(tsv, txt);
    const h = sha256(Buffer.from(txt));
    writeFileSync(tsq, construirTsq(h, true));
    registrar(lote, '--cerrar', 'ok ' + nombres.length + ' ficheros', 'manifiesto-cierre.tsv=' + h);
    console.log('[OK] manifiesto-cierre.tsv (' + nombres.length + ' ficheros) sha256=' + h);
  } else console.log('[INFO] manifiesto-cierre.tsv ya existe: solo se piden los sellos que faltan');
  return sellarBase(lote, 'manifiesto-cierre', ctx, '--cerrar');
}

// ---------- Prueba ----------
function certPrueba(par) {
  const nombre = derSeq(derSet(derSeq(derOid(OID.cn), tlv(0x0c, Buffer.from('TSA de prueba')))));
  const alg = derSeq(derOid(OID.ecdsaSha256));
  const utc = (s) => tlv(0x17, Buffer.from(s));
  const tbs = derSeq(tlv(0xa0, derInt(2)), derInt(1), alg, nombre, derSeq(utc('200101000000Z'), utc('491231000000Z')), nombre, Buffer.from(par.publicKey.export({ type: 'spki', format: 'der' })));
  const firma = cryptoSign('sha256', tbs, par.privateKey);
  return derSeq(tbs, alg, tlv(0x03, Buffer.from([0]), firma));
}
function tsrPrueba(hashHex, par, cert, estado = 0) {
  const tst = derSeq(derInt(1), derOid('1.2.3.4.5'), derSeq(derSeq(derOid(OID.sha256), derNull()), derOctet(Buffer.from(hashHex, 'hex'))), derInt(7), tlv(0x18, Buffer.from('20261125120000Z')));
  const attrs = tlv(0xa0, derSeq(derOid(OID.contentType), derSet(derOid(OID.tstInfo))), derSeq(derOid(OID.messageDigest), derSet(derOctet(createHash('sha256').update(tst).digest()))));
  const aFirmar = Buffer.from(attrs); aFirmar[0] = 0x31;
  const firma = cryptoSign('sha256', aFirmar, par.privateKey);
  const si = derSeq(derInt(1), tlv(0x80, Buffer.from('prueba')), derSeq(derOid(OID.sha256), derNull()), attrs, derSeq(derOid(OID.ecdsaSha256)), derOctet(firma));
  const sd = derSeq(derInt(3), derSet(derSeq(derOid(OID.sha256), derNull())), derSeq(derOid(OID.tstInfo), tlv(0xa0, derOctet(tst))), tlv(0xa0, cert), derSet(si));
  const token = derSeq(derOid(OID.signedData), tlv(0xa0, sd));
  return derSeq(derSeq(derInt(estado)), token);
}
function tslPrueba(certDer, extraTipo = 'QTST', estado = 'granted') {
  return '<?xml version="1.0"?><TrustServiceStatusList xmlns="http://uri.etsi.org/02231/v2#"><TSPService><ServiceInformation>' +
    '<ServiceTypeIdentifier>http://uri.etsi.org/TrstSvc/Svctype/TSA/' + extraTipo + '</ServiceTypeIdentifier>' +
    '<ServiceStatus>http://uri.etsi.org/TrstSvc/TrustedList/Svcstatus/' + estado + '</ServiceStatus>' +
    '<ServiceDigitalIdentity><DigitalId><X509Certificate>' + certDer.toString('base64') + '</X509Certificate></DigitalId></ServiceDigitalIdentity>' +
    '</ServiceInformation></TSPService></TrustServiceStatusList>';
}

async function pruebaRed(tmp, caso) {
  const par = generarPar(); const cert = certPrueba(par);
  const hits = [];
  const estado = { caidoFreetsa: false };
  const CONT = { 'https://fabricante.example.com/a.txt': { '120000': 'primer documento\n', '130000': 'otro contenido\n' }, 'https://fabricante.example.com/b.txt': { '120000': 'x\n' } };
  const srv = createServer((req, res) => {
    const trozos = [];
    req.on('data', (c) => trozos.push(c));
    req.on('end', () => {
      const cuerpo = Buffer.concat(trozos); const u = req.url; hits.push(req.method + ' ' + u);
      const resp = (code, body, cab = {}) => { res.writeHead(code, cab); res.end(body); };
      if (req.method === 'POST' && (u === '/tss.accv.es:8318/tsa' || u === '/freetsa.org/tsr')) {
        if (u === '/freetsa.org/tsr' && estado.caidoFreetsa) return resp(503, 'caido');
        return resp(200, tsrPrueba(leerTsq(cuerpo).imprint, par, cert), { 'Content-Type': 'application/timestamp-reply' });
      }
      if (u === '/tsl.digital.gob.es/TSL.xml') return resp(200, tslPrueba(cert), { 'Content-Type': 'application/xml' });
      const s = '/web.archive.org/save/';
      if (u.startsWith(s)) return resp(302, '', { Location: 'https://web.archive.org/web/20261125120000/' + u.slice(s.length) });
      if (u.startsWith('/web.archive.org/web/20261125120000/')) return resp(200, 'pagina archivada');
      const m = /^\/web\.archive\.org\/web\/2026112513?(\d{4})id_\/(.*)$/.exec(u);
      if (m && m[1] === '0000' && u.includes('20261125130000id_')) return resp(200, CONT[m[2]]['130000']);
      if (u.startsWith('/web.archive.org/web/20261125120000id_/')) return resp(200, CONT[u.slice('/web.archive.org/web/20261125120000id_/'.length)]['120000']);
      if (u.startsWith('/web.archive.org/web/20261125140000id_/')) return resp(404, 'no');
      if (u === '/fabricante.example.com/doc.bin') return resp(200, 'contenido descargado\n', { 'Last-Modified': 'Tue, 03 Nov 2026 10:00:00 GMT', 'Content-Type': 'application/octet-stream' });
      if (u === '/fabricante.example.com/redir.bin') return resp(302, '', { Location: 'https://evil.example.org/x' });
      if (u === '/fabricante.example.com/grande.bin') return resp(200, Buffer.alloc(3000, 1));
      return resp(404, 'no');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const puerto = srv.address().port;
  const reescribir = (x) => { const y = new URL(x); return 'http://127.0.0.1:' + puerto + '/' + y.host + y.pathname + y.search; };
  const ctx = { reescribir, tope: TOPE_BYTES };
  const corre = async (fn) => {
    const o = console.log; const e = console.error; const salida = [];
    console.log = (...a) => salida.push(a.join(' ')); console.error = (...a) => salida.push(a.join(' '));
    try { return { code: await fn(), out: salida.join('\n') }; }
    catch (x) { if (x instanceof Salida) return { code: x.codigo, out: salida.join('\n') + '\n' + x.message }; throw x; }
    finally { console.log = o; console.error = e; }
  };
  const nuevo = (nombre, filas, hosts = 'fabricante.example.com', ficheros = {}) => {
    const d = path.join(tmp, nombre); mkdirSync(d);
    for (const [n, c] of Object.entries(ficheros)) writeFileSync(path.join(d, n), c);
    writeFileSync(path.join(d, 'lote.tsv'), (hosts ? '# hosts: ' + hosts + '\n' : '') + 'ruta\turl\tutc_inicio\tutc_fin\tcabeceras\n' + filas.join('\n') + '\n');
    return d;
  };
  try {
    // sello
    const lS = nuevo('red-sellar', ['a.txt\thttps://fabricante.example.com/a.txt\t-\t-\t-'], 'fabricante.example.com', { 'a.txt': 'primer documento\n' });
    caso('sellar_sin_manifiesto_sale_2_sin_red', (await corre(() => modoSellar(lS, ctx))).code === 2 && hits.length === 0, JSON.stringify(hits));
    modoManifiesto(lS);
    const s1 = await corre(() => modoSellar(lS, ctx));
    caso('sellar_sello_devuelto_y_guardado', s1.code === 0 && existsSync(path.join(lS, 'manifiesto.accv.tsr')) && existsSync(path.join(lS, 'manifiesto.freetsa.tsr')), s1.out);
    caso('sellar_peticion_a_accv_http_y_freetsa', hits.includes('POST /tss.accv.es:8318/tsa') && hits.includes('POST /freetsa.org/tsr'), JSON.stringify(hits));
    const s2 = await corre(() => modoVerificar(lS));
    caso('sellar_los_sellos_guardados_verifican', s2.code === 0 && (s2.out.match(/firma CMS valida/g) || []).length === 2, s2.out);
    const lC = nuevo('red-caido', ['a.txt\t-\t-\t-\t-'], null, { 'a.txt': 'x\n' });
    modoManifiesto(lC); estado.caidoFreetsa = true;
    const s3 = await corre(() => modoSellar(lC, ctx));
    caso('sellar_servicio_caido_sale_3_y_guarda_el_otro', s3.code === 3 && existsSync(path.join(lC, 'manifiesto.accv.tsr')) && !existsSync(path.join(lC, 'manifiesto.freetsa.tsr')), 'salida ' + s3.code + ' ' + s3.out);
    estado.caidoFreetsa = false;
    const s4 = await corre(() => modoSellar(lC, ctx));
    caso('sellar_repetido_completa_lo_que_falta', s4.code === 0 && existsSync(path.join(lC, 'manifiesto.freetsa.tsr')), s4.out);
    const lX = nuevo('red-sin-servicio', ['a.txt\t-\t-\t-\t-'], null, { 'a.txt': 'x\n' });
    modoManifiesto(lX);
    const cerrado = await corre(() => modoSellar(lX, { reescribir: (x) => 'http://127.0.0.1:1/' + new URL(x).host, tope: TOPE_BYTES }));
    caso('sellar_sin_respuesta_de_red_sale_3', cerrado.code === 3, 'salida ' + cerrado.code);

    // TSL
    const t1 = await corre(() => modoTsl(lS, ctx));
    caso('tsl_descarga_registra_y_verifica_cualificada', t1.code === 0 && readdirSync(lS).some((n) => /^TSL-\d{4}-\d{2}-\d{2}\.xml$/.test(n)) && /cualificacion: cualificada/.test(t1.out) && /--tsl\tok[^\n]*\tTSL-\S+=[0-9a-f]{64}/.test(readFileSync(path.join(lS, 'registro.log'), 'utf8')), t1.out);

    // Wayback
    const w1 = await corre(() => modoWaybackGuardar(lS, ctx));
    caso('wayback_guardar_anota_marca_de_tiempo', w1.code === 0 && /^20261125120000\thttps:\/\/fabricante\.example\.com\/a\.txt\t/m.test(readFileSync(path.join(lS, 'wayback.tsv'), 'utf8')), w1.out);
    const w2 = await corre(() => modoWaybackComprobar(lS, ctx));
    caso('wayback_captura_igual_sale_0', w2.code === 0, w2.out);
    const mkWb = (nombre, ts) => { const d = nuevo(nombre, ['a.txt\thttps://fabricante.example.com/a.txt\t-\t-\t-'], 'fabricante.example.com', { 'a.txt': 'primer documento\n' }); modoManifiesto(d); writeFileSync(path.join(d, 'wayback.tsv'), 'timestamp\turl\tregistrado_utc\n' + ts + '\thttps://fabricante.example.com/a.txt\t2026-11-25T12:00:00Z\n'); return d; };
    const w3 = await corre(() => modoWaybackComprobar(mkWb('red-wb-distinta', '20261125130000'), ctx));
    caso('rojo_wayback_captura_con_hash_distinto_sale_4', w3.code === 4 && /\[FALLA\]/.test(w3.out), 'salida ' + w3.code + ' ' + w3.out);
    const w4 = await corre(() => modoWaybackComprobar(mkWb('red-wb-pendiente', '20261125140000'), ctx));
    caso('wayback_sin_captura_aun_sale_4_pendiente', w4.code === 4 && /PENDIENTE/.test(w4.out), 'salida ' + w4.code + ' ' + w4.out);
    const lH = nuevo('red-wb-sin-hosts', ['a.txt\thttps://fabricante.example.com/a.txt\t-\t-\t-'], null, { 'a.txt': 'x\n' });
    const n0 = hits.length;
    const w5 = await corre(() => modoWaybackGuardar(lH, ctx));
    caso('wayback_guardar_sin_hosts_declarados_sale_2_sin_red', w5.code === 2 && hits.length === n0, 'salida ' + w5.code);
    // reintentos y filas duplicadas
    const UA = 'https://fabricante.example.com/a.txt'; const UB = 'https://fabricante.example.com/b.txt';
    const mkDos = (nombre, wbFilas) => { const d = nuevo(nombre, ['a.txt\t' + UA + '\t-\t-\t-', 'b.txt\t' + UB + '\t-\t-\t-'], 'fabricante.example.com', { 'a.txt': 'primer documento\n', 'b.txt': 'x\n' }); modoManifiesto(d); if (wbFilas) writeFileSync(path.join(d, 'wayback.tsv'), 'timestamp\turl\tregistrado_utc\n' + wbFilas.map(([ts, u]) => ts + '\t' + u + '\t2026-11-25T12:00:00Z\n').join('')); return d; };
    const lR = mkDos('red-wb-reintento', [['20261125120000', UA]]);
    const nr = hits.length;
    const r1 = await corre(() => modoWaybackGuardar(lR, ctx));
    const pidos = hits.slice(nr).filter((h) => h.includes('/web.archive.org/save/'));
    caso('wayback_reintento_salta_las_capturadas_y_pide_solo_la_que_falta', r1.code === 0 && pidos.length === 1 && pidos[0].endsWith('/b.txt') && /ya capturada 20261125120000 /.test(r1.out) && /1 ya estaban, 1 capturadas ahora, 0 fallan/.test(r1.out) && readFileSync(path.join(lR, 'wayback.tsv'), 'utf8').split('\n').filter(Boolean).length === 3, r1.out + ' ' + pidos.join(','));
    const nr2 = hits.length;
    const r2 = await corre(() => modoWaybackGuardar(lR, ctx));
    caso('wayback_reintento_sin_nada_que_hacer_sale_0_sin_red', r2.code === 0 && hits.length === nr2 && /2 ya estaban, 0 capturadas ahora, 0 fallan/.test(r2.out), 'salida ' + r2.code + ' ' + r2.out);
    const lDup = mkDos('red-wb-duplicadas', [['20261125130000', UA], ['20261125120000', UA], ['20261125120000', UB], ['20261125120000', UB]]);
    const r3 = await corre(() => modoWaybackComprobar(lDup, ctx));
    caso('wayback_comprobar_con_filas_duplicadas_no_falla_por_ello', r3.code === 0 && !/FALLA/.test(r3.out), 'salida ' + r3.code + ' ' + r3.out);
    const r4 = await corre(() => modoCerrar(lDup, ctx));
    caso('cerrar_con_wayback_con_filas_duplicadas_sale_0', r4.code === 0, 'salida ' + r4.code + ' ' + r4.out);
    const r5 = await corre(() => modoWaybackComprobar(mkDos('red-wb-falta-una', [['20261125120000', UA]]), ctx));
    caso('rojo_wayback_comprobar_con_url_sin_captura_no_sale_0', r5.code === 4 && /sin ninguna captura/.test(r5.out), 'salida ' + r5.code + ' ' + r5.out);

    // cierre
    const c1 = await corre(() => modoCerrar(lS, ctx));
    const cierre = readFileSync(path.join(lS, 'manifiesto-cierre.tsv'), 'utf8');
    caso('cerrar_hashes_de_todo_el_lote_y_dos_sellos', c1.code === 0 && ['manifiesto.tsv', 'manifiesto.tsq', 'manifiesto.accv.tsr', 'manifiesto.freetsa.tsr', 'wayback.tsv', 'registro.log', 'a.txt'].every((n) => cierre.includes('\t' + n + '\n')) && /TSL-/.test(cierre) && existsSync(path.join(lS, 'manifiesto-cierre.accv.tsr')) && existsSync(path.join(lS, 'manifiesto-cierre.freetsa.tsr')), c1.out);
    const c2 = await corre(() => modoVerificar(lS));
    caso('verificar_tras_cerrar_comprueba_los_sellos_del_cierre', c2.code === 0 && (c2.out.match(/firma CMS valida/g) || []).length === 4, c2.out);
    const c3 = await corre(() => modoCerrar(lS, ctx));
    caso('cerrar_lote_ya_cerrado_sale_4', c3.code === 4, 'salida ' + c3.code);
    const lA = path.join(tmp, 'red-cierre-alterado'); mkdirSync(lA);
    for (const n of readdirSync(lS)) copyFileSync(path.join(lS, n), path.join(lA, n));
    const cv = readFileSync(path.join(lA, 'manifiesto-cierre.tsv')); cv[0] = cv[0] === 0x30 ? 0x31 : 0x30; writeFileSync(path.join(lA, 'manifiesto-cierre.tsv'), cv);
    caso('rojo_cierre_alterado_no_casa_con_su_sello_sale_4', (await corre(() => modoVerificar(lA))).code === 4, 'no');

    // descarga
    const lD = nuevo('red-descargar', ['doc.bin\thttps://fabricante.example.com/doc.bin\t-\t-\tdoc.cab']);
    const d1 = await corre(() => modoDescargar(lD, ctx));
    caso('descargar_guarda_fichero_y_cabeceras', d1.code === 0 && readFileSync(path.join(lD, 'doc.bin'), 'utf8') === 'contenido descargado\n' && /last-modified: Tue, 03 Nov 2026/i.test(readFileSync(path.join(lD, 'doc.cab'), 'utf8')), d1.out);
    const d1b = await corre(() => modoDescargar(lD, ctx));
    caso('descargar_no_repite_lo_que_ya_existe', d1b.code === 0 && /ningun fichero pendiente/.test(d1b.out), d1b.out);
    const n1 = hits.length;
    const d2 = await corre(() => modoDescargar(nuevo('red-redir', ['redir.bin\thttps://fabricante.example.com/redir.bin\t-\t-\t-']), ctx));
    caso('descargar_redireccion_a_host_no_permitido_sale_2', d2.code === 2 && !hits.slice(n1).some((h) => h.includes('evil.example.org')), 'salida ' + d2.code + ' ' + d2.out);
    const n2 = hits.length;
    const d3 = await corre(() => modoDescargar(nuevo('red-sin-hosts', ['doc.bin\thttps://fabricante.example.com/doc.bin\t-\t-\t-'], null), ctx));
    const d4 = await corre(() => modoDescargar(nuevo('red-host-ajeno', ['doc.bin\thttps://otro.example.com/doc.bin\t-\t-\t-']), ctx));
    const d5 = await corre(() => modoDescargar(nuevo('red-http', ['doc.bin\thttp://fabricante.example.com/doc.bin\t-\t-\t-']), ctx));
    caso('descargar_sin_hosts_host_ajeno_o_http_salen_2_sin_tocar_la_red', d3.code === 2 && d4.code === 2 && d5.code === 2 && hits.length === n2, [d3.code, d4.code, d5.code, hits.length - n2].join(','));
    const d6 = await corre(() => modoDescargar(nuevo('red-grande', ['grande.bin\thttps://fabricante.example.com/grande.bin\t-\t-\t-']), { reescribir, tope: 1000 }));
    caso('descargar_por_encima_del_tope_sale_4_y_no_guarda', d6.code === 4 && !existsSync(path.join(tmp, 'red-grande', 'grande.bin')), 'salida ' + d6.code);
    caso('red_el_tope_real_es_200_MB_y_el_timeout_60_s', TOPE_BYTES === 209715200 && TIMEOUT_MS === 60000, 'no');
  } finally { await new Promise((r) => srv.close(r)); }
}

async function modoPrueba(rojo = false) {
  const yo = fileURLToPath(import.meta.url);
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'evidencia-prueba-'));
  let fallos = 0;
  const caso = (nombre, cond0, detalle = '') => { const cond = rojo ? !cond0 : cond0; console.log((cond ? '[OK] ' : '[FALLA] ') + nombre + (cond ? '' : ' ' + detalle)); if (!cond) fallos++; };
  const cli = (...args) => { const r = spawnSync(process.execPath, [yo, ...args], { encoding: 'utf8' }); return { code: r.status, out: (r.stdout || '') + (r.stderr || '') }; };
  try {
    const lote = path.join(tmp, 'lote'); mkdirSync(lote);
    writeFileSync(path.join(lote, 'a.txt'), 'primer documento\n');
    writeFileSync(path.join(lote, 'b.bin'), Buffer.from([1, 2, 3, 4, 5]));
    writeFileSync(path.join(lote, 'a.cab'), 'Last-Modified: Tue, 03 Nov 2026 10:00:00 GMT\nETag: "abc"\nContent-Type: text/plain\nContent-Length: 17\nDate: Wed, 25 Nov 2026 11:00:00 GMT\n');
    writeFileSync(path.join(lote, 'lote.tsv'), '# hosts: fabricante.example.com\nruta\turl\tutc_inicio\tutc_fin\tcabeceras\na.txt\thttps://fabricante.example.com/a.txt\t2026-11-25T11:00:00Z\t2026-11-25T11:00:01Z\ta.cab\nb.bin\t-\t-\t-\t-\n');
    const m = cli('--manifiesto', lote);
    caso('manifiesto_dos_ficheros', m.code === 0 && existsSync(path.join(lote, 'manifiesto.tsv')) && existsSync(path.join(lote, 'manifiesto.tsq')), m.out);
    const filas = readFileSync(path.join(lote, 'manifiesto.tsv'), 'utf8').trim().split('\n').slice(1).map((l) => l.split('\t'));
    caso('manifiesto_hashes_y_cabeceras', filas.length === 2 && filas[0][0] === sha256(Buffer.from('primer documento\n')) && filas[0][6].startsWith('Tue, 03 Nov 2026') && filas[0][7] === '"abc"' && filas[1][6] === '-' && filas[1][14] === 'no disponible', JSON.stringify(filas));
    const hRef = sha256(Buffer.from('x'));
    const ref = Buffer.from('3039020101303130 0d06096086480165030402010500 0420'.replace(/\s/g, '') + hRef + '0101ff', 'hex');
    caso('tsq_der_referencia', construirTsq(hRef, false).equals(ref), hex(construirTsq(hRef, false)));
    const q = readFileSync(path.join(lote, 'manifiesto.tsq'));
    caso('tsq_con_nonce_de_8_bytes', q.length === ref.length + 10 && leerTsq(q).imprint === sha256(readFileSync(path.join(lote, 'manifiesto.tsv'))), String(q.length));
    const o = spawnSync('openssl', ['ts', '-query', '-data', path.join(lote, 'a.txt'), '-sha256', '-cert', '-no_nonce'], { encoding: 'buffer' });
    if (o.status === 0 && o.stdout) caso('tsq_igual_a_openssl_sin_nonce', construirTsq(sha256(readFileSync(path.join(lote, 'a.txt'))), false).equals(o.stdout), 'difiere de openssl');
    else console.log('[OMITIDO] tsq_igual_a_openssl_sin_nonce (openssl ts no disponible; solo contraste)');
    const m2 = cli('--manifiesto', lote);
    caso('manifiesto_existente_no_se_sobrescribe', m2.code === 4, 'salida ' + m2.code);
    const v0 = cli('--verificar', lote);
    caso('verificar_sin_sello_ok', v0.code === 0, v0.out);

    // sello sintetico firmado
    const par = generarPar(); const cert = certPrueba(par);
    const hMan = sha256(readFileSync(path.join(lote, 'manifiesto.tsv')));
    writeFileSync(path.join(lote, 'manifiesto.prueba.tsr'), tsrPrueba(hMan, par, cert));
    const v1 = cli('--verificar', lote);
    caso('tsr_firma_valida_e_imprint_casa', v1.code === 0 && /firma CMS valida/.test(v1.out), v1.out);
    const a = analizarTsr(readFileSync(path.join(lote, 'manifiesto.prueba.tsr')));
    caso('tsr_genTime_y_politica', a.genTime === '2026-11-25T12:00:00Z' && a.politica === '1.2.3.4.5', JSON.stringify([a.genTime, a.politica]));
    caso('tsl_con_huella_cualificada', /^cualificada \(huella/.test(cualificacion(a.firmante, qtstDeTsl(tslPrueba(cert)))), 'no');
    caso('tsl_sin_huella_no_cualificada', /^NO cualificada/.test(cualificacion(a.firmante, qtstDeTsl(tslPrueba(certPrueba(generarPar()))))), 'no');
    caso('tsl_servicio_no_QTST_o_withdrawn_se_ignora', qtstDeTsl(tslPrueba(cert, 'TSS')).length === 0 && qtstDeTsl(tslPrueba(cert, 'QTST', 'withdrawn')).length === 0, 'no');
    writeFileSync(path.join(lote, 'TSL-2026-11-25.xml'), tslPrueba(cert));
    const v2 = cli('--verificar', lote);
    caso('verificar_con_tsl_dice_cualificada', v2.code === 0 && /cualificacion: cualificada/.test(v2.out), v2.out);
    writeFileSync(path.join(lote, 'TSL-2026-11-25.xml'), tslPrueba(certPrueba(generarPar())));
    const v3 = cli('--verificar', lote);
    caso('verificar_con_tsl_ajena_avisa_no_cualificada', v3.code === 0 && /cualificacion: NO cualificada/.test(v3.out), v3.out);

    // rojos
    const l2 = path.join(tmp, 'lote-alterado'); mkdirSync(l2);
    for (const n of readdirSync(lote)) copyFileSync(path.join(lote, n), path.join(l2, n));
    const alt = readFileSync(path.join(l2, 'a.txt')); alt[0] ^= 1; writeFileSync(path.join(l2, 'a.txt'), alt);
    const v4 = cli('--verificar', l2);
    caso('rojo_fichero_alterado_un_byte_sale_4', v4.code === 4 && /\[FALLA\] a\.txt/.test(v4.out), 'salida ' + v4.code + ' ' + v4.out);
    const l3 = path.join(tmp, 'lote-imprint'); mkdirSync(l3);
    for (const n of readdirSync(lote)) copyFileSync(path.join(lote, n), path.join(l3, n));
    writeFileSync(path.join(l3, 'manifiesto.prueba.tsr'), tsrPrueba(sha256(Buffer.from('otro')), par, cert));
    const v5 = cli('--verificar', l3);
    caso('rojo_tsr_con_imprint_distinto_sale_4', v5.code === 4 && /messageImprint/.test(v5.out), 'salida ' + v5.code);
    const l4 = path.join(tmp, 'lote-firma'); mkdirSync(l4);
    for (const n of readdirSync(lote)) copyFileSync(path.join(lote, n), path.join(l4, n));
    const tsrMal = Buffer.from(tsrPrueba(hMan, par, cert)); const pos = tsrMal.indexOf(Buffer.from('20261125120000Z')); tsrMal[pos + 5] ^= 1;
    writeFileSync(path.join(l4, 'manifiesto.prueba.tsr'), tsrMal);
    const v6 = cli('--verificar', l4);
    caso('rojo_tsr_con_tstinfo_alterado_sale_4', v6.code === 4, 'salida ' + v6.code + ' ' + v6.out);
    const l5 = path.join(tmp, 'lote-denegado'); mkdirSync(l5);
    for (const n of readdirSync(lote)) copyFileSync(path.join(lote, n), path.join(l5, n));
    writeFileSync(path.join(l5, 'manifiesto.prueba.tsr'), tsrPrueba(hMan, par, cert, 2));
    caso('rojo_tsr_rechazado_por_la_tsa_sale_4', cli('--verificar', l5).code === 4, 'no');
    caso('registro_log_con_modos', /--manifiesto/.test(readFileSync(path.join(lote, 'registro.log'), 'utf8')) && /--verificar/.test(readFileSync(path.join(lote, 'registro.log'), 'utf8')), 'no');

    // filtro de URL
    const H = ['fabricante.example.com'];
    caso('url_https_con_host_permitido', filtrarUrl('https://fabricante.example.com/a.pdf', H).ok, 'no');
    caso('url_http_rechazada', !filtrarUrl('http://fabricante.example.com/a.pdf', H).ok, 'no');
    caso('url_con_credenciales_rechazada', !filtrarUrl('https://u:p@fabricante.example.com/a.pdf', H).ok, 'no');
    caso('url_ip_192_168_1_10_rechazada', !filtrarUrl('https://192.168.1.10/a.pdf').ok, 'no');
    caso('url_ip_decimal_rechazada', !filtrarUrl('https://2130706433/a.pdf').ok, 'no');
    caso('url_ipv6_rechazada', !filtrarUrl('https://[::1]/a.pdf').ok, 'no');
    caso('url_localhost_rechazada', !filtrarUrl('https://localhost/a.pdf').ok, 'no');
    caso('url_punto_local_rechazada', !filtrarUrl('https://impresora.local/a.pdf').ok, 'no');
    caso('url_host_fuera_de_hosts_rechazada', !filtrarUrl('https://otro.example.com/a.pdf', H).ok, 'no');

    // originales fuera del lote, dentro del arbol git
    {
      const ar = path.join(tmp, 'arbol'); mkdirSync(path.join(ar, '.git'), { recursive: true }); mkdirSync(path.join(ar, 'docs')); mkdirSync(path.join(ar, 'lote'));
      writeFileSync(path.join(ar, 'docs', 'x.pdf'), 'original externo\n');
      writeFileSync(path.join(tmp, 'fuera.txt'), 'fuera del arbol\n');
      const lt = path.join(ar, 'lote');
      writeFileSync(path.join(lt, 'lote.tsv'), 'ruta\turl\tutc_inicio\tutc_fin\tcabeceras\n../docs/x.pdf\t-\t-\t-\t-\n');
      const me = cli('--manifiesto', lt);
      caso('arbol_original_externo_manifiesto_0', me.code === 0 && readFileSync(path.join(lt, 'manifiesto.tsv'), 'utf8').includes('\t../docs/x.pdf\t'), me.out);
      caso('arbol_original_externo_verificar_0', cli('--verificar', lt).code === 0, 'no');
      writeFileSync(path.join(ar, 'docs', 'x.pdf'), 'original externo!\n');
      caso('arbol_original_externo_alterado_sale_4', cli('--verificar', lt).code === 4, 'no');
      const l2 = path.join(ar, 'lote2'); mkdirSync(l2);
      writeFileSync(path.join(l2, 'lote.tsv'), 'ruta\n../../fuera.txt\n');
      caso('arbol_ruta_fuera_del_arbol_sale_2', cli('--manifiesto', l2).code === 2, 'no');
      const l3 = path.join(ar, 'lote3'); mkdirSync(l3); symlinkSync(path.join(tmp, 'fuera.txt'), path.join(l3, 'enl'));
      writeFileSync(path.join(l3, 'lote.tsv'), 'ruta\nenl\n');
      caso('arbol_enlace_que_sale_del_arbol_sale_2', cli('--manifiesto', l3).code === 2, 'no');
      const sn = path.join(tmp, 'sin'); mkdirSync(path.join(sn, 'lote'), { recursive: true }); writeFileSync(path.join(sn, 'x'), 'x');
      writeFileSync(path.join(sn, 'lote', 'lote.tsv'), 'ruta\n../x\n');
      caso('sin_git_ruta_fuera_del_lote_sale_2', cli('--manifiesto', path.join(sn, 'lote')).code === 2, 'no');
    }

    // uso
    caso('opcion_desconocida_sale_2', cli('--nada').code === 2, 'no');
    caso('modo_sin_lote_sale_2', cli('--manifiesto').code === 2, 'no');
    caso('lote_inexistente_sale_2', cli('--verificar', path.join(tmp, 'no-existe')).code === 2, 'no');
    caso('ayuda_sale_0_y_lista_modos', (() => { const r = cli('--ayuda'); return r.code === 0 && ['--manifiesto', '--verificar', '--sellar', '--tsl', '--wayback-guardar', '--wayback-comprobar', '--cerrar', '--descargar', '--prueba'].every((m) => r.out.includes(m)); })(), 'no');
    for (const m of ['--sellar', '--tsl', '--wayback-guardar', '--wayback-comprobar', '--cerrar', '--descargar']) caso('modo_' + m.slice(2) + '_sin_lote_sale_2', cli(m).code === 2, 'no');
    await pruebaRed(tmp, caso);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  console.log(fallos ? 'PRUEBA: ' + fallos + ' casos fallan' : 'PRUEBA: todos los casos pasan');
  return fallos ? (rojo ? 3 : 1) : 0;
}
function generarPar() { return generateKeyPairSync('ec', { namedCurve: 'P-256' }); }

// ---------- Principal ----------
const MODOS_RED = { '--sellar': modoSellar, '--tsl': modoTsl, '--wayback-guardar': modoWaybackGuardar, '--wayback-comprobar': modoWaybackComprobar, '--cerrar': modoCerrar, '--descargar': modoDescargar };
async function principal(argv) {
  const [modo, lote, ...resto] = argv;
  if (modo === '--ayuda' || modo === '-h') { console.log(AYUDA); return 0; }
  if (modo === '--prueba') {
    if (!lote) return modoPrueba();
    if (lote === '--rojo' && !resto.length) return modoPrueba(true);
    throw new Salida(2, '--prueba solo admite --rojo');
  }
  if (modo === '--manifiesto' || modo === '--verificar' || MODOS_RED[modo]) {
    if (!lote || resto.length) throw new Salida(2, modo + ' pide exactamente una carpeta de lote');
    if (!existsSync(lote) || !statSync(lote).isDirectory()) throw new Salida(2, 'no existe la carpeta ' + lote);
    if (modo === '--manifiesto') return modoManifiesto(lote);
    if (modo === '--verificar') return modoVerificar(lote);
    return MODOS_RED[modo](lote, CTX_REAL);
  }
  throw new Salida(2, modo ? 'opcion desconocida: ' + modo : 'falta el modo');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principal(process.argv.slice(2)).then((c) => process.exit(c), (e) => {
    if (e instanceof Salida) { console.error(e.message); if (e.codigo === 2) console.error('Ver --ayuda.'); process.exit(e.codigo); }
    console.error('Error interno: ' + (e && e.stack || e)); process.exit(1);
  });
}
