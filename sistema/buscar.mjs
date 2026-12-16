#!/usr/bin/env node
// buscar.mjs: busqueda hibrida en docs/, scripts/ y seudo/ de cada area y de la raiz: por palabras (FTS5) y por significado
// (vectores de un modelo local), mezcladas por rango reciproco. Indice local gitignored (sistema/indice.local.db),
// incremental por mtime y tamano. PDF con pdftotext; texto y markdown directos.
// fuentes/ y privado/ NO se indexan: guardan originales con datos personales sin seudonimizar, y el indice (y lo que devuelve
// a un agente) no debe contenerlos. Lo que haga falta buscar de ellos va a seudo/, ya seudonimizado.
// Devuelve como mucho 8 resultados "ruta:linea  fragmento" (fragmento <= 240 caracteres), nunca ficheros enteros.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { RAIZ, RUTA_DB, areaDeCwd, parsea, val, Uso, bateria, afirma, tmp, limpiaTmp, ejecuta } from './lib.mjs';

const AQUI = fileURLToPath(import.meta.url);
const RUTA_INDICE = path.join(RAIZ, 'sistema', 'indice.local.db');
const VERSION_INDICE = 2; // 2: sin fuentes/ ni privado/, con fragmentos y vectores
const CARPETAS = ['docs', 'scripts', 'seudo'];
const EXCLUIDAS = new Set(['fuentes', 'privado']); // en cualquier nivel: nunca se recorren
const MAX_RESULTADOS = 8;
const MAX_FRAGMENTO = 240;
const CANDIDATOS = 50; // de cada lista antes de mezclar
const K_RRF = 60;
const TAM = 800, SOLAPE = 200; // fragmentos para los vectores, en caracteres
const MIN_SIM = 0.47; // por debajo, no se da como parecido (bge-m3 en este vault: sin relacion <= 0,46; con relacion >= 0,5)
const MAX_TEXTO = 5 * 1024 * 1024; // ficheros de texto mayores no se indexan
const TEXTO = new Set(['.md', '.txt', '.csv', '.tsv', '.json', '.yaml', '.yml', '.mjs', '.js', '.cjs', '.ts', '.sh', '.zsh', '.py',
  '.html', '.htm', '.xml', '.eml', '.conf', '.cfg', '.ini', '.toml', '.sql', '.log', '.service', '.j2', '.jinja', '']);
const PDFTOTEXT = ['/opt/homebrew/bin/pdftotext', '/usr/local/bin/pdftotext', 'pdftotext'];

// Modelo local: venv de Python y cache de Hugging Face fuera del vault (de esta maquina). Sin red al buscar.
const VG_LOCAL = path.join(os.homedir(), '.local', 'share', 'vg-ia');
const VENV = process.env.VG_EMB_VENV || path.join(VG_LOCAL, 'venv-emb');
const HF_HOME = process.env.VG_EMB_HF || path.join(VG_LOCAL, 'hf');
const PYTHON = path.join(VENV, 'bin', 'python');
const MODELO = 'BAAI/bge-m3'; // multilingue, 1024 dimensiones, agrupacion CLS; elegido midiendo frente a e5-small y e5-base
const LOTE_VECTORES = 1024;

const AYUDA = 'Uso: node sistema/buscar.mjs "texto" [--area [A]] [--solo-palabras | --solo-significado] [--reindexar]\n'
  + '  Busca en docs/, scripts/ y seudo/ de todas las areas (del registro de tareas.db) y de la raiz.\n'
  + '  fuentes/ y privado/ no se indexan nunca (datos personales sin seudonimizar); lo buscable de ellos va a seudo/.\n'
  + '  Por defecto mezcla dos busquedas (fusion por rango reciproco):\n'
  + '    palabras: todas en la misma linea, sin acentos y por prefijo ("calef" encuentra "calefaccion");\n'
  + '    significado: fragmentos de ~' + TAM + ' caracteres parecidos a la pregunta aunque no compartan palabras.\n'
  + '  --solo-palabras     solo la de palabras (no arranca el modelo: rapida)\n'
  + '  --solo-significado  solo la de significado\n'
  + '  --area A            solo el area A (p. ej. ejemplo/area); --area sin valor: la del cwd\n'
  + '  --reindexar         rehace el indice entero (sin texto: solo reindexa)\n'
  + '  --instalar          crea el venv y descarga el modelo (una vez por maquina; necesita red)\n'
  + '  --prueba [--rojo] | --ayuda\n'
  + '  Salida: hasta ' + MAX_RESULTADOS + ' lineas "ruta:linea  fragmento" (rutas relativas a la raiz; en un PDF, linea del texto extraido).\n'
  + '  El indice (sistema/indice.local.db) se pone al dia solo en cada busqueda: solo relee lo que cambio de mtime o tamano.\n'
  + '  Por stderr, "indice: N actualizados, M retirados" y "vectores: N calculados" cuando cambia algo.\n'
  + '  Modelo: ' + MODELO + ', en ~/.local/share/vg-ia/ (venv-emb y hf); sin el, avisa y busca solo por palabras.';

// ---------- ambito: areas y sus carpetas ----------
function areasRegistradas() {
  if (!fs.existsSync(RUTA_DB)) return [{ area: 'general', ruta: '.' }];
  const db = new DatabaseSync(RUTA_DB, { readOnly: true });
  try { return db.prepare('SELECT area, ruta FROM areas ORDER BY ruta').all(); } finally { db.close(); }
}

function areaPorCwd() {
  if (!fs.existsSync(RUTA_DB)) throw new Uso('no hay tareas.db: no se puede saber el area del cwd; usa --area A');
  const db = new DatabaseSync(RUTA_DB, { readOnly: true });
  try { const a = areaDeCwd(db); if (!a) throw new Uso('sin rol: el cwd no es la raiz ni un area; usa --area A'); return a; } finally { db.close(); }
}

// Prefijos (relativos a la raiz) de las carpetas del ambito.
function prefijos(areas) {
  const r = [];
  for (const a of areas) for (const c of CARPETAS) r.push(a.ruta === '.' ? c : path.join(a.ruta, c));
  return r;
}
const excluida = (rel) => rel.split(path.sep).some((s) => EXCLUIDAS.has(s));

function recorre(rel, fuera) {
  const abs = path.join(RAIZ, rel);
  let ents;
  try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    if (e.name.startsWith('.') || e.name === 'node_modules' || EXCLUIDAS.has(e.name)) continue;
    const r = path.join(rel, e.name);
    if (e.isDirectory()) recorre(r, fuera);
    else if (e.isFile()) fuera.push(r);
  }
}

// ---------- extraccion ----------
let rutaPdf;
function pdftotext() {
  if (rutaPdf !== undefined) return rutaPdf;
  rutaPdf = null;
  for (const p of PDFTOTEXT) { const r = spawnSync(p, ['-v'], { encoding: 'utf8' }); if (!r.error) { rutaPdf = p; break; } }
  if (!rutaPdf) console.error('aviso: no esta pdftotext (poppler); los PDF no se indexan');
  return rutaPdf;
}

// Devuelve el texto del fichero, o null si no se indexa.
function extrae(abs, tam) {
  const ext = path.extname(abs).toLowerCase();
  if (ext === '.pdf') {
    const p = pdftotext(); if (!p) return null;
    const r = spawnSync(p, ['-layout', '-enc', 'UTF-8', abs, '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return r.status === 0 ? r.stdout.replace(/\f/g, '\n') : null;
  }
  if (!TEXTO.has(ext) || tam > MAX_TEXTO) return null;
  const b = fs.readFileSync(abs);
  if (b.subarray(0, 8000).includes(0)) return null; // binario
  return b.toString('utf8');
}

// Fragmentos de ~tam caracteres que se solapan ~solape, cortados por lineas (las muy largas, en trozos), con su linea de inicio.
export function trozos(texto, tam = TAM, solape = SOLAPE) {
  const u = [];
  const media = Math.floor(tam / 2);
  texto.split(/\r?\n/).forEach((t, i) => {
    if (t.length <= media) u.push({ l: i + 1, t });
    else for (let k = 0; k < t.length; k += media) u.push({ l: i + 1, t: t.slice(k, k + media) });
  });
  const out = [];
  let i = 0;
  while (i < u.length) {
    while (i < u.length && !/[\p{L}\p{N}]/u.test(u[i].t)) i++; // que la linea de inicio tenga contenido
    if (i >= u.length) break;
    let j = i, n = 0;
    while (j < u.length && (j === i || n + u[j].t.length + 1 <= tam)) { n += u[j].t.length + 1; j++; }
    out.push({ linea: u[i].l, texto: u.slice(i, j).map((x) => x.t).join('\n') });
    if (j >= u.length) break;
    let k = j, m = 0;
    while (k - 1 > i && m + u[k - 1].t.length + 1 <= solape) { k--; m += u[k].t.length + 1; }
    i = k;
  }
  return out;
}

// ---------- modelo local ----------
const PY = String.raw`
import sys, os, json
textos = json.load(sys.stdin)
modelo, disp = sys.argv[1], sys.argv[2]
import torch
from transformers import AutoTokenizer, AutoModel
if disp == 'auto':
    disp = 'mps' if len(textos) > 64 and torch.backends.mps.is_available() else 'cpu'
tok = AutoTokenizer.from_pretrained(modelo, local_files_only=True)
m = AutoModel.from_pretrained(modelo, local_files_only=True).eval().to(disp)
orden = sorted(range(len(textos)), key=lambda i: len(textos[i]))
out = [b''] * len(textos)
with torch.inference_mode():
    for k in range(0, len(orden), 16):
        idx = orden[k:k + 16]
        b = tok([textos[i] for i in idx], padding=True, truncation=True, max_length=512, return_tensors='pt').to(disp)
        v = torch.nn.functional.normalize(m(**b).last_hidden_state[:, 0].float(), dim=-1).cpu().numpy().astype('<f4')
        for j, i in enumerate(idx):
            out[i] = v[j].tobytes()
        if len(textos) > 200 and (k // 16) % 16 == 15:
            print('vectores: %d/%d' % (k + len(idx), len(textos)), file=sys.stderr, flush=True)
sys.stdout.buffer.write(b''.join(out))
`;

const entornoPy = (offline) => ({ ...process.env, HF_HOME, TOKENIZERS_PARALLELISM: 'false', TRANSFORMERS_VERBOSITY: 'error',
  HF_HUB_DISABLE_PROGRESS_BARS: '1', PYTORCH_ENABLE_MPS_FALLBACK: '1', ...(offline ? { HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1' } : {}) });
const hayModelo = () => fs.existsSync(PYTHON) && fs.existsSync(path.join(HF_HOME, 'hub', 'models--' + MODELO.replace('/', '--')));
const FALTA_MODELO = 'no esta el modelo local (' + MODELO + '); instalalo con: node sistema/buscar.mjs --instalar';

// Vectores normalizados (Float32Array) de una lista de textos. Lanza Error si el modelo falla.
function embebe(textos) {
  const r = spawnSync(PYTHON, ['-I', '-c', PY, MODELO, 'auto'], { input: JSON.stringify(textos), env: entornoPy(true),
    maxBuffer: 1 << 30, stdio: ['pipe', 'pipe', 'pipe'] });
  const err = (r.stderr || '').toString().split('\n').filter((l) => /^vectores:/.test(l)).join('\n');
  if (err) console.error(err);
  if (r.status !== 0 || !r.stdout || !textos.length || r.stdout.length % (textos.length * 4)) {
    throw new Error('el modelo local fallo: ' + String(r.error || (r.stderr || '').toString().trim().split('\n').slice(-3).join(' | ')));
  }
  const dim = r.stdout.length / textos.length / 4;
  const buf = Buffer.from(r.stdout);
  return textos.map((_, i) => new Float32Array(buf.buffer, buf.byteOffset + i * dim * 4, dim));
}

function instalar() {
  const corre = (cmd, args, env = process.env) => {
    console.log('$ ' + cmd + ' ' + args.join(' '));
    const r = spawnSync(cmd, args, { stdio: 'inherit', env });
    if (r.status !== 0) throw new Error('fallo: ' + cmd + ' ' + args.join(' '));
  };
  const tiene = (c) => !spawnSync(c, ['--version'], { encoding: 'utf8' }).error;
  fs.mkdirSync(path.dirname(VENV), { recursive: true });
  const uv = tiene('uv');
  if (!fs.existsSync(PYTHON)) {
    if (uv) corre('uv', ['venv', '--python', '3.12', VENV]);
    else { const py = ['python3.12', 'python3.13', 'python3'].find(tiene); if (!py) throw new Error('no hay python3 ni uv'); corre(py, ['-m', 'venv', VENV]); }
  }
  if (uv) corre('uv', ['pip', 'install', '--python', PYTHON, 'torch', 'transformers']);
  else corre(PYTHON, ['-m', 'pip', 'install', 'torch', 'transformers']);
  // Solo los ficheros que carga transformers sin red (la rama principal; sin ONNX ni las cabezas dispersa y ColBERT).
  corre(PYTHON, ['-I', '-c', 'import sys; from huggingface_hub import snapshot_download; snapshot_download(sys.argv[1], allow_patterns=sys.argv[2:])',
    MODELO, 'config.json', 'tokenizer.json', 'tokenizer_config.json', 'special_tokens_map.json', 'sentencepiece.bpe.model', 'pytorch_model.bin'], entornoPy(false));
  const v = embebe(['prueba del modelo']);
  if (v[0].length < 64) throw new Error('el modelo no da vectores');
  return 'instalado: venv en ' + VENV + ', modelo ' + MODELO + ' en ' + HF_HOME + '. Siguiente: node sistema/buscar.mjs --reindexar';
}

// ---------- indice ----------
function abreIndice(rehacer) {
  fs.mkdirSync(path.dirname(RUTA_INDICE), { recursive: true });
  const db = new DatabaseSync(RUTA_INDICE);
  db.exec('PRAGMA busy_timeout = 5000;');
  const v = db.prepare('PRAGMA user_version').get().user_version;
  if (rehacer || v < VERSION_INDICE) {
    db.exec('DROP TABLE IF EXISTS ficheros; DROP TABLE IF EXISTS lineas; DROP TABLE IF EXISTS fragmentos; DROP TABLE IF EXISTS meta;');
    db.exec('PRAGMA user_version = ' + VERSION_INDICE + ';');
  }
  db.exec("CREATE TABLE IF NOT EXISTS ficheros(ruta TEXT PRIMARY KEY, mtime REAL NOT NULL, tam INTEGER NOT NULL);"
    + "CREATE VIRTUAL TABLE IF NOT EXISTS lineas USING fts5(texto, ruta UNINDEXED, linea UNINDEXED, tokenize='unicode61 remove_diacritics 2');"
    + "CREATE TABLE IF NOT EXISTS fragmentos(id INTEGER PRIMARY KEY, ruta TEXT NOT NULL, linea INTEGER NOT NULL, texto TEXT NOT NULL, vec BLOB);"
    + "CREATE INDEX IF NOT EXISTS ix_fragmentos_ruta ON fragmentos(ruta, linea);"
    + "CREATE TABLE IF NOT EXISTS meta(clave TEXT PRIMARY KEY, valor TEXT NOT NULL);");
  const m = db.prepare("SELECT valor FROM meta WHERE clave = 'modelo'").get();
  if (!m || m.valor !== MODELO) {
    db.exec('UPDATE fragmentos SET vec = NULL;');
    db.prepare("INSERT OR REPLACE INTO meta(clave, valor) VALUES('modelo', ?)").run(MODELO);
  }
  return db;
}

const dentroDe = (prefs) => (r) => prefs.some((p) => r === p || r.startsWith(p + path.sep));

// Pone al dia lineas (FTS) y fragmentos (sin vector) de lo que cambio en prefs; retira lo que ya no esta o queda fuera del ambito.
function actualiza(db, prefs, todos) {
  const vistos = new Map();
  for (const p of prefs) { const f = []; recorre(p, f); for (const r of f) { try { vistos.set(r, fs.statSync(path.join(RAIZ, r))); } catch {} } }
  const dentro = dentroDe(prefs), permitido = dentroDe(todos);
  const filas = db.prepare('SELECT ruta, mtime, tam FROM ficheros').all();
  const antes = new Map(filas.filter((f) => dentro(f.ruta)).map((f) => [f.ruta, f]));
  const borraLineas = db.prepare('DELETE FROM lineas WHERE ruta = ?');
  const borraFrag = db.prepare('DELETE FROM fragmentos WHERE ruta = ?');
  const borraFich = db.prepare('DELETE FROM ficheros WHERE ruta = ?');
  const ponFich = db.prepare('INSERT OR REPLACE INTO ficheros(ruta, mtime, tam) VALUES(?,?,?)');
  const ponLinea = db.prepare('INSERT INTO lineas(texto, ruta, linea) VALUES(?,?,?)');
  const ponFrag = db.prepare('INSERT INTO fragmentos(ruta, linea, texto) VALUES(?,?,?)');
  let actualizados = 0, retirados = 0;
  const retira = (r) => { borraLineas.run(r); borraFrag.run(r); borraFich.run(r); retirados++; };
  db.exec('BEGIN');
  try {
    for (const f of filas) if (!permitido(f.ruta) || excluida(f.ruta)) retira(f.ruta); // fuera del ambito (p. ej. fuentes/ de un indice viejo)
    for (const r of antes.keys()) if (!vistos.has(r) && permitido(r) && !excluida(r)) retira(r);
    for (const [r, s] of vistos) {
      const a = antes.get(r);
      if (a && a.mtime === s.mtimeMs && a.tam === s.size) continue;
      if (a) { borraLineas.run(r); borraFrag.run(r); }
      const txt = extrae(path.join(RAIZ, r), s.size);
      if (txt != null) {
        txt.split(/\r?\n/).forEach((l, i) => { if (/[\p{L}\p{N}]/u.test(l)) ponLinea.run(l, r, i + 1); });
        for (const t of trozos(txt)) ponFrag.run(r, t.linea, t.texto);
      }
      ponFich.run(r, s.mtimeMs, s.size); // tambien los no indexables, para no reintentarlos
      actualizados++;
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { actualizados, retirados };
}

// Calcula los vectores que faltan y, si hay pregunta, el suyo en la misma llamada al modelo. Devuelve el de la pregunta.
function vectoriza(db, q) {
  const pend = db.prepare('SELECT id, ruta, texto FROM fragmentos WHERE vec IS NULL ORDER BY id').all();
  const pon = db.prepare('UPDATE fragmentos SET vec = ? WHERE id = ?');
  let qv = null;
  for (let k = 0; k < pend.length || (q != null && qv == null); k += LOTE_VECTORES) {
    const lote = pend.slice(k, k + LOTE_VECTORES);
    const textos = lote.map((f) => f.ruta + '\n' + f.texto);
    const ultimo = k + LOTE_VECTORES >= pend.length;
    if (ultimo && q != null) textos.push(q);
    const v = embebe(textos);
    db.exec('BEGIN');
    try { lote.forEach((f, i) => pon.run(Buffer.from(v[i].buffer, v[i].byteOffset, v[i].byteLength), f.id)); db.exec('COMMIT'); }
    catch (e) { db.exec('ROLLBACK'); throw e; }
    if (ultimo && q != null) qv = v[v.length - 1];
  }
  if (pend.length) console.error('vectores: ' + pend.length + ' calculados');
  return qv;
}

// ---------- consulta ----------
const sinAcentos = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const palabras = (q) => sinAcentos(q).match(/[\p{L}\p{N}]+/gu) || [];

function fragmento(linea, pal = []) {
  const t = linea.replace(/\s+/g, ' ').trim();
  if (t.length <= MAX_FRAGMENTO) return t;
  const n = sinAcentos(t); // misma longitud en caracteres BMP salvo casos raros; basta para centrar
  let pos = -1;
  for (const p of pal) { const i = n.indexOf(p); if (i >= 0 && (pos < 0 || i < pos)) pos = i; }
  const ini = Math.max(0, Math.min(Math.max(0, pos) - 40, t.length - (MAX_FRAGMENTO - 2)));
  const s = t.slice(ini, ini + MAX_FRAGMENTO - 2);
  return (ini > 0 ? '…' : '') + s + (ini + MAX_FRAGMENTO - 2 < t.length ? '…' : '');
}

function filtroAmbito(prefs) {
  const esc = (s) => s.replace(/[\\%_]/g, (c) => '\\' + c);
  return { sql: '(' + prefs.map(() => "(ruta = ? OR ruta LIKE ? ESCAPE '\\')").join(' OR ') + ')', args: prefs.flatMap((p) => [p, esc(p + path.sep) + '%']) };
}

function porPalabras(db, pal, prefs, n) {
  const match = pal.map((p) => '"' + p + '"*').join(' AND ');
  const f = filtroAmbito(prefs);
  return db.prepare('SELECT ruta, linea, texto FROM lineas WHERE lineas MATCH ? AND ' + f.sql + ' ORDER BY bm25(lineas), ruta, linea LIMIT ' + n)
    .all(match, ...f.args);
}

function porSignificado(db, qv, prefs, n) {
  const f = filtroAmbito(prefs);
  const filas = db.prepare('SELECT id, ruta, linea, texto, vec FROM fragmentos WHERE vec IS NOT NULL AND ' + f.sql).all(...f.args);
  for (const r of filas) {
    const v = new Float32Array(r.vec.buffer, r.vec.byteOffset, r.vec.byteLength / 4);
    let s = 0; for (let i = 0; i < v.length && i < qv.length; i++) s += v[i] * qv[i];
    r.sim = s; delete r.vec;
  }
  return filas.filter((r) => r.sim >= MIN_SIM).sort((a, b) => b.sim - a.sim).slice(0, n);
}

// Con fragmentos, cada linea cuenta para el fragmento que la contiene (una entrada por fragmento); solo por palabras, cada linea es la suya.
function fusiona(db, lin, frag, pal, porLinea) {
  const items = new Map();
  const toma = (k) => { if (!items.has(k)) items.set(k, { s: 0 }); return items.get(k); };
  const deLinea = db.prepare('SELECT id FROM fragmentos WHERE ruta = ? AND linea <= ? ORDER BY linea DESC, id DESC LIMIT 1');
  lin.forEach((l, i) => {
    const f = porLinea ? null : deLinea.get(l.ruta, l.linea);
    const it = toma(f ? 'f' + f.id : 'l' + l.ruta + ':' + l.linea);
    if (!it.lin) { it.lin = l; it.s += 1 / (K_RRF + i + 1); }
  });
  frag.forEach((f, i) => { const it = toma('f' + f.id); it.frag = f; it.s += 1 / (K_RRF + i + 1); });
  return [...items.values()].sort((a, b) => b.s - a.s).slice(0, MAX_RESULTADOS)
    .map((it) => it.lin ? it.lin.ruta + ':' + it.lin.linea + '  ' + fragmento(it.lin.texto, pal)
      : it.frag.ruta + ':' + it.frag.linea + '  ' + fragmento(it.frag.texto));
}

export function ejecutar(argv) {
  // --area sin valor (al final o seguido de otra opcion) = area del cwd
  const a = [...argv];
  const i = a.indexOf('--area');
  if (i >= 0 && (i === a.length - 1 || a[i + 1].startsWith('--'))) a.splice(i + 1, 0, '.');
  const p = parsea(a, ['reindexar', 'prueba', 'rojo', 'ayuda', 'solo-palabras', 'solo-significado', 'instalar']);
  if (val(p, 'instalar')) return instalar();
  const q = p._.join(' ').trim();
  const rein = !!val(p, 'reindexar');
  const soloPal = !!val(p, 'solo-palabras'), soloSig = !!val(p, 'solo-significado');
  if (soloPal && soloSig) throw new Uso('--solo-palabras y --solo-significado se excluyen');
  if (!q && !rein) throw new Uso('falta el texto que buscar (--ayuda)');
  const pal = palabras(q);
  if (q && !pal.length) throw new Uso('sin palabras que buscar');
  const fa = val(p, 'area');
  const todas = areasRegistradas();
  let areas = todas;
  if (fa === '.') areas = [areaPorCwd()];
  else if (fa) { areas = areas.filter((x) => x.area === fa); if (!areas.length) throw new Uso('area desconocida: ' + fa); }
  const prefs = prefijos(areas), todos = prefijos(todas);
  if (soloSig && !hayModelo()) throw new Error(FALTA_MODELO);
  const db = abreIndice(rein);
  try {
    const { actualizados, retirados } = actualiza(db, rein ? todos : prefs, todos);
    if (actualizados || retirados) console.error('indice: ' + actualizados + ' actualizados, ' + retirados + ' retirados');
    let qv = null;
    if (!soloPal) {
      if (hayModelo()) qv = vectoriza(db, q || null);
      else console.error('aviso: ' + FALTA_MODELO + '; busco solo por palabras');
    }
    if (!q) return 'reindexado';
    const lin = soloSig ? [] : porPalabras(db, pal, prefs, soloPal ? MAX_RESULTADOS : CANDIDATOS);
    const frag = qv ? porSignificado(db, qv, prefs, CANDIDATOS) : [];
    const r = fusiona(db, lin, frag, pal, soloPal);
    return r.length ? r.join('\n') : 'sin resultados para "' + q + '"';
  } finally { db.close(); }
}

// ---------- pruebas ----------
// PDF minimo valido (una pagina, Helvetica), con xref calculado.
function pdfSintetico(lineas) {
  const cont = 'BT /F1 12 Tf 72 720 Td 14 TL ' + lineas.map((l) => '(' + l.replace(/[\\()]/g, (c) => '\\' + c) + ') Tj T*').join(' ') + ' ET';
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', '<< /Length ' + cont.length + ' >>\nstream\n' + cont + '\nendstream'];
  let s = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(s.length); s += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
  const x = s.length;
  s += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  s += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + x + '\n%%EOF\n';
  return s;
}

const sinComunes = (a, b) => { const s = new Set(palabras(b)); return palabras(a).filter((w) => s.has(w)); };

async function prueba(rojo) {
  const d = tmp();
  const env = { VG_RAIZ: d, VG_DB: path.join(d, 'tareas.db') };
  const tareas = path.join(path.dirname(AQUI), 'tareas.mjs');
  const uno = path.join(d, 'prueba', 'uno'), dos = path.join(d, 'prueba', 'dos');
  for (const c of ['docs', 'fuentes', 'privado', 'seudo', 'scripts', 'trabajo/1', 'docs/privado']) fs.mkdirSync(path.join(uno, c), { recursive: true });
  for (const c of [path.join(dos, 'docs'), path.join(d, 'docs')]) fs.mkdirSync(c, { recursive: true });
  const t = (args) => ejecuta(tareas, args, { cwd: d, env });
  t(['area', 'general', '--descripcion', 'raiz']); t(['area', 'prueba/uno', '--descripcion', 'uno']); t(['area', 'prueba/dos', '--descripcion', 'dos']);
  const w = (r, s) => fs.writeFileSync(path.join(d, r), s);
  const md = path.join(uno, 'docs', 'calefaccion.md');
  const largo = 'x '.repeat(150) + 'la bomba de calor arranca a las seis ' + 'y '.repeat(150);
  fs.writeFileSync(md, '# Calefacción\n\nLa estufa de troncos se limpia cada mes.\n' + largo + '\n');
  w('prueba/uno/docs/manual.pdf', pdfSintetico(['Manual del equipo', 'Codigo de pieza ZORBAX 123']));
  w('prueba/uno/fuentes/factura.pdf', pdfSintetico(['Factura QWERTYFUENTE 99 euros']));
  w('prueba/uno/fuentes/correo.md', 'QWERTYFUENTE en un correo guardado\n');
  w('prueba/uno/privado/dni.md', 'QWERTYPRIVADO numero de documento\n');
  w('prueba/uno/docs/privado/nota.md', 'QWERTYPRIVADO dentro de docs/privado\n');
  w('prueba/uno/seudo/resumen.md', 'Resumen SEUDONIMIZADO del contrato de suministro\n');
  w('prueba/uno/scripts/riego.mjs', '// programa el riego del huerto\n');
  w('prueba/uno/trabajo/1/nota.md', 'ZORBAX en trabajo no se indexa\n');
  w('prueba/dos/docs/muchas.md', Array.from({ length: 30 }, (_, i) => 'linea ' + i + ' con troncos ' + 'relleno '.repeat(40)).join('\n'));
  w('prueba/uno/docs/estufa.md', 'Estufa de troncos del salon\n');
  w('docs/general.md', 'documento general de la raiz\n');
  // Pares pregunta / respuesta sin ninguna palabra en comun, entre distractores.
  const pares = [
    ['cuánto tiempo aguantamos en un apagón', 'prueba/dos/docs/energia.md', 'Si se corta el fluido, el acumulador del garaje sostiene frigorífico y módem durante seis horas.'],
    ['dónde guardo los respaldos', 'prueba/uno/docs/copias.md', 'Las copias de seguridad nocturnas se graban en el disco USB del despacho.'],
    ['sale agua del climatizador', 'prueba/dos/docs/split.md', 'El split de la oficina gotea si el filtro está sucio; se limpia con agua tibia cada mes.'.replace('agua tibia', 'templada')],
  ];
  for (const [, r, s] of pares) w(r, '# Nota\n\n' + s + '\n');
  w('prueba/dos/docs/jardin.md', 'El césped se riega por goteo tres veces por semana en verano.\n');
  w('prueba/uno/docs/wifi.md', 'La contraseña de la red de invitados se cambia cada trimestre.\n');
  w('prueba/dos/docs/pintura.md', 'La fachada se pintó de blanco roto con pintura de silicato.\n');
  const b = (args, cwd = d, e = {}) => ejecuta(AQUI, args, { cwd, env: { ...env, ...e } });
  const ok = (r, re, m) => afirma(r.code === 0 && re.test(r.stdout), m + ': ' + r.out);
  const lineas = (r) => r.stdout.trim().split('\n');
  const idx = () => { const x = new DatabaseSync(path.join(d, 'sistema', 'indice.local.db'), { readOnly: true }); try { return x.prepare('SELECT ruta FROM ficheros UNION SELECT ruta FROM fragmentos').all().map((f) => f.ruta); } finally { x.close(); } };
  const casos = [
    ['trozos: ~' + TAM + ' caracteres, solapados y con su linea', () => {
      const txt = Array.from({ length: 60 }, (_, i) => 'L' + (i + 1) + ' ' + 'palabra '.repeat(10 + (i % 7))).join('\n') + '\n' + 'z'.repeat(1900);
      const tr = trozos(txt), ls = txt.split('\n');
      afirma(tr.length > 5 && tr.every((x) => x.texto.length <= TAM), 'tamanos: ' + tr.map((x) => x.texto.length));
      afirma(tr.every((x) => ls[x.linea - 1].startsWith(x.texto.split('\n')[0].slice(0, 20)) || ls[x.linea - 1].includes(x.texto.slice(0, 20))), 'linea de inicio');
      afirma(tr.slice(0, -1).every((x, i) => tr[i + 1].linea <= x.linea + x.texto.split('\n').length - 1), 'sin solape');
    }],
    ['PDF en docs/: ruta:linea (--solo-palabras)', () => ok(b(['zorbax', '--solo-palabras']), /^prueba\/uno\/docs\/manual\.pdf:\d+  .*ZORBAX 123/m, 'pdf')],
    ['fuentes/ y privado/ no se indexan ni salen', () => {
      ok(b(['qwertyfuente']), /sin resultados/, 'fuentes'); ok(b(['qwertyprivado']), /sin resultados/, 'privado');
      const r = idx(); afirma(r.length > 0 && !r.some((x) => /(^|\/)(fuentes|privado)\//.test(x)), 'en el indice: ' + r.filter((x) => /fuentes|privado/.test(x)));
    }],
    ['seudo/ y scripts/ se indexan', () => { ok(b(['seudonimizado', '--solo-palabras']), /^prueba\/uno\/seudo\/resumen\.md:1 /m, 'seudo'); ok(b(['huerto', '--solo-palabras']), /^prueba\/uno\/scripts\/riego\.mjs:1 /m, 'scripts'); }],
    ['trabajo/ no se indexa', () => afirma(!/trabajo/.test(b(['zorbax']).stdout), 'aparece trabajo/')],
    ['md: sin acentos, por prefijo y linea exacta', () => ok(b(['calefaccion', '--solo-palabras']), /^prueba\/uno\/docs\/calefaccion\.md:1  # Calefacción$/m, 'md')],
    ['como mucho ' + MAX_RESULTADOS + ' resultados', () => { afirma(lineas(b(['troncos', '--solo-palabras'])).length === MAX_RESULTADOS, 'palabras'); afirma(lineas(b(['troncos'])).length === MAX_RESULTADOS, 'hibrida'); }],
    ['fragmento <= ' + MAX_FRAGMENTO + ' caracteres y con el termino', () => { const r = b(['bomba', 'calor', '--solo-palabras']); const l = lineas(r); const f = l[0].split('  ').slice(1).join('  ');
      afirma(l.length === 1 && /calefaccion\.md:4 /.test(l[0]) && f.length <= MAX_FRAGMENTO && /bomba de calor/.test(f), 'fragmento (' + f.length + '): ' + r.out); }],
    ['significado: encuentra sin palabras en comun', () => {
      for (const [q, ruta, s] of pares) {
        const comunes = sinComunes(q, ruta + ' # Nota ' + s); afirma(!comunes.length, 'comparten: ' + comunes);
        const r = b([q, '--solo-significado']); afirma(r.code === 0 && lineas(r)[0].startsWith(ruta + ':1  '), q + ' -> ' + r.out);
        ok(b([q, '--solo-palabras']), /sin resultados/, 'palabras no deberia');
      }
    }],
    ['hibrida: la respuesta por significado sale primera', () => { for (const [q, ruta] of pares) { const r = b([q]); afirma(r.code === 0 && lineas(r)[0].startsWith(ruta + ':'), q + ' -> ' + r.out); } }],
    ['hibrida: la palabra exacta sigue primera', () => { const r = b(['zorbax']); afirma(r.code === 0 && /^prueba\/uno\/docs\/manual\.pdf:\d+  .*ZORBAX/.test(lineas(r)[0]), r.out); }],
    ['hibrida: formato ruta:linea y fragmento corto', () => { const r = b(['como se limpia la estufa']); afirma(r.code === 0 && lineas(r).every((l) => /^[^\s:]+:\d+  ./.test(l) && l.split('  ').slice(1).join('  ').length <= MAX_FRAGMENTO), r.out); }],
    ['--area A restringe', () => { const r = b(['troncos', '--area', 'prueba/uno']); afirma(r.code === 0 && /prueba\/uno/.test(r.stdout) && !/prueba\/dos/.test(r.stdout), r.out); }],
    ['--area sin valor: la del cwd', () => { const r = b(['troncos', '--area'], dos); afirma(r.code === 0 && !/prueba\/uno/.test(r.stdout) && /prueba\/dos/.test(r.stdout), r.out); }],
    ['docs/ de la raiz (general)', () => ok(b(['documento', 'general']), /^docs\/general\.md:1 /m, 'general')],
    ['incremental: sin cambios no relee ni calcula', () => { const r = b(['troncos']); afirma(!/indice:|vectores:/.test(r.out), r.out); }],
    ['incremental: cambio de mtime relee y vectoriza solo ese fichero', () => {
      fs.writeFileSync(md, 'Ahora habla de termostatos\n'); const s = fs.statSync(md); fs.utimesSync(md, s.atime, new Date(s.mtimeMs + 5000));
      const r = b(['termostatos']); afirma(/indice: 1 actualizados, 0 retirados/.test(r.out) && /vectores: 1 calculados/.test(r.out) && /calefaccion\.md:1/.test(r.stdout), r.out);
      ok(b(['bomba', '--solo-palabras']), /sin resultados/, 'lo viejo sigue'); }],
    ['retira lo borrado y lo de fuentes/ de un indice viejo', () => {
      const x = new DatabaseSync(path.join(d, 'sistema', 'indice.local.db'));
      x.prepare('INSERT INTO ficheros(ruta, mtime, tam) VALUES(?,?,?)').run('prueba/uno/fuentes/viejo.md', 1, 1);
      x.prepare('INSERT INTO lineas(texto, ruta, linea) VALUES(?,?,?)').run('QWERTYVIEJO', 'prueba/uno/fuentes/viejo.md', 1); x.close();
      fs.unlinkSync(path.join(dos, 'docs', 'muchas.md'));
      const r = b(['troncos']); afirma(/0 actualizados, 2 retirados/.test(r.out) && /^prueba\/uno/m.test(r.stdout) && !/prueba\/dos\/docs\/muchas/.test(r.stdout), r.out);
      ok(b(['qwertyviejo']), /sin resultados/, 'viejo'); }],
    ['--reindexar rehace todo', () => { const r = b(['--reindexar']); afirma(r.code === 0 && /indice: 12 actualizados/.test(r.out) && /vectores: \d+ calculados/.test(r.out), r.out); }],
    ['sin modelo: avisa y busca por palabras; --solo-significado falla', () => {
      const e = { VG_EMB_VENV: path.join(d, 'no-hay-venv') };
      const r = b(['estufa'], d, e); afirma(r.code === 0 && /aviso: no esta el modelo/.test(r.out) && /estufa\.md:1/.test(r.stdout), r.out);
      const s = b(['estufa', '--solo-significado'], d, e); afirma(s.code === 1 && /--instalar/.test(s.out), s.out); }],
    ['errores de uso salen con 2', () => { afirma(b([]).code === 2 && b(['!!!']).code === 2 && b(['x', '--area', 'prueba/nada']).code === 2 && b(['x', '--solo-palabras', '--solo-significado']).code === 2, 'codigo'); }],
  ];
  await bateria('buscar.mjs', casos, rojo);
  limpiaTmp(d);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(AQUI)) {
  const a = process.argv.slice(2);
  if (a.includes('--ayuda')) console.log(AYUDA);
  else if (a.includes('--prueba')) await prueba(a.includes('--rojo'));
  else {
    try { console.log(ejecutar(a)); }
    catch (e) { if (e instanceof Uso) { console.error('error: ' + e.message); process.exitCode = 2; } else { console.error(e && e.message ? e.message : String(e)); process.exitCode = 1; } }
  }
}
