#!/usr/bin/env node
// instalar-seudonimizar.mjs: prepara en esta maquina, fuera del vault, lo que necesita la seudonimizacion (seudonimizar.mjs, reidentificar.mjs y los
// hooks de privacidad): ~/.local/share/vg-ia/ (700), venv con Presidio, spaCy, phonenumbers y openpyxl/xlrd (Excel), el modelo es_core_news_lg (y, si se
// pide, el catalan ca_core_news_lg) y un config.json de ejemplo (600). Comprueba las herramientas de conversion (pdftotext, textutil o pandoc). Idempotente.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parsea, val, Uso, bateria, afirma, tmp, limpiaTmp, ejecuta } from './lib.mjs';

const AQUI = fileURLToPath(import.meta.url);
const PAQUETES = ['presidio-analyzer', 'presidio-anonymizer', 'spacy', 'phonenumbers', 'openpyxl', 'xlrd'];
const MODELOS = ['es_core_news_lg', 'es_core_news_md'];
// Catalan, opcional: el motor lo usa si esta (VG_SEUDO_MODELO_CA, por defecto ca_core_news_lg, respaldo ca_core_news_md). GPL 3.0: se descarga, no se redistribuye.
const MODELOS_CA = ['ca_core_news_lg', 'ca_core_news_md'];
const PYTHONS = ['python3.14', 'python3.13', 'python3.12', 'python3'];
// Ademas del PATH, donde suele dejar Homebrew sus binarios. VG_INSTALAR_RUTAS solo lo usan las pruebas.
const EXTRA = process.env.VG_INSTALAR_RUTAS !== undefined ? process.env.VG_INSTALAR_RUTAS.split(':').filter(Boolean) : ['/opt/homebrew/bin', '/usr/local/bin'];
const CONFIG_EJEMPLO = { archivo: '~/Documents/Archivo', polizas: [], personas: [], conservar: [] };

const AYUDA = 'Uso: node sistema/instalar-seudonimizar.mjs [--comprobar] [--python <ejecutable>] [--modelo es_core_news_lg|es_core_news_md]\n'
  + '       [--modelo-ca ca_core_news_lg|ca_core_news_md]\n'
  + '       node sistema/instalar-seudonimizar.mjs --prueba [--rojo] | --ayuda\n'
  + '  Prepara, fuera del vault y una vez por maquina, lo que usan sistema/seudonimizar.mjs, reidentificar.mjs y sistema/privacidad/:\n'
  + '    1) ~/.local/share/vg-ia/ con permisos 700 (si ya existe con otros, se los pone);\n'
  + '    2) venv en ~/.local/share/vg-ia/venv con ' + PAQUETES.join(', ') + ' (pip; necesita red);\n'
  + '    3) el modelo de spaCy (por defecto es_core_news_lg; es_core_news_md pesa menos y acierta menos) y, con --modelo-ca,\n'
  + '       el catalan (ca_core_news_lg o ca_core_news_md; licencia GPL 3.0, se descarga y no se redistribuye); sin el, seudonimizar.mjs\n'
  + '       trata el catalan solo con el modelo espanol y avisa: los nombres en catalan pueden escaparse;\n'
  + '    4) ~/.local/share/vg-ia/config.json de ejemplo (600) si no existe; si existe, no se toca:\n'
  + '       ' + JSON.stringify(CONFIG_EJEMPLO) + '\n'
  + '    5) comprueba pdftotext (poppler: brew install poppler), textutil (macOS) o pandoc, y brctl (iCloud, macOS),\n'
  + '       y si existen la raiz del Archivo (clave "archivo" de config.json) y su bandeja "00 Bandeja".\n'
  + '  Lo que ya esta no se repite. No instala nada con brew ni crea el Archivo: lo dice con el comando.\n'
  + '  --comprobar  solo informa; no crea ni instala nada.\n'
  + '  --modelo-ca M  instala tambien el modelo catalan M (ca_core_news_lg o ca_core_news_md); sin el, solo informa.\n'
  + '  --python P   Python para crear el venv (por defecto, el primero de ' + PYTHONS.join(', ') + ').\n'
  + '  Salida: una linea por paso ([OK], [HECHO], [FALTA], [AVISO]); 0 si todo esta listo, 1 si falta algo, 2 error de uso.\n'
  + '  Despues: node sistema/seudonimizar.mjs --prueba y node sistema/privacidad/filtro.mjs --canario.';

function busca(cmd) {
  if (cmd.includes('/')) return fs.existsSync(cmd) ? cmd : null;
  for (const d of [...(process.env.PATH || '').split(':').filter(Boolean), ...EXTRA]) {
    const f = path.join(d, cmd);
    try { fs.accessSync(f, fs.constants.X_OK); if (fs.statSync(f).isFile()) return f; } catch { /* no esta */ }
  }
  return null;
}
function corre(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 26 });
  return { ok: !r.error && r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}
const ultima = (s) => String(s || '').split('\n').filter(Boolean).slice(-2).join(' | ').slice(0, 300);
const modo = (f) => (fs.statSync(f).mode & 0o777).toString(8);

export function instalar(argv) {
  const p = parsea(argv, ['comprobar']);
  const extra = Object.keys(p.f).filter((k) => !['comprobar', 'python', 'modelo', 'modelo-ca'].includes(k));
  if (extra.length || p._.length) throw new Uso('opcion desconocida: ' + (extra.length ? '--' + extra[0] : p._[0]));
  const solo = !!val(p, 'comprobar');
  const modelo = val(p, 'modelo') || MODELOS[0];
  if (!MODELOS.includes(modelo)) throw new Uso('--modelo: ' + MODELOS.join(' o '));
  const modeloCa = val(p, 'modelo-ca');
  if (modeloCa !== undefined && !MODELOS_CA.includes(modeloCa)) throw new Uso('--modelo-ca: ' + MODELOS_CA.join(' o '));
  const L = [];
  let falta = 0;
  const ok = (m) => L.push('[OK] ' + m), hecho = (m) => L.push('[HECHO] ' + m), mal = (m) => { falta++; L.push('[FALTA] ' + m); }, aviso = (m) => L.push('[AVISO] ' + m);
  const dir = path.join(os.homedir(), '.local', 'share', 'vg-ia');
  const rel = (f) => '~/' + path.relative(os.homedir(), f);
  // 1) directorio local
  if (!fs.existsSync(dir)) {
    if (solo) mal(rel(dir) + ' no existe');
    else { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.chmodSync(dir, 0o700); hecho(rel(dir) + ' creado (700)'); }
  } else if (modo(dir) !== '700') {
    if (solo) mal(rel(dir) + ' tiene permisos ' + modo(dir) + ' (debe ser 700)');
    else { fs.chmodSync(dir, 0o700); hecho(rel(dir) + ': permisos ' + modo(dir)); }
  } else ok(rel(dir) + ' (700)');
  // 2) venv y paquetes
  const venv = path.join(dir, 'venv');
  const py = path.join(venv, 'bin', 'python');
  if (!fs.existsSync(py)) {
    if (solo) mal('no hay venv en ' + rel(venv));
    else {
      const base = val(p, 'python') || process.env.VG_INSTALAR_PY || PYTHONS.map(busca).find(Boolean);
      if (!base || !busca(base)) mal('no hay Python 3 para crear el venv (' + PYTHONS.join(', ') + '); instala uno o pasa --python');
      else {
        const r = corre(busca(base), ['-m', 'venv', venv]);
        if (r.ok && fs.existsSync(py)) hecho('venv creado en ' + rel(venv)); else mal('python -m venv ha fallado: ' + ultima(r.out));
      }
    }
  }
  if (fs.existsSync(py)) {
    const imp = () => corre(py, ['-c', 'import presidio_analyzer, presidio_anonymizer, spacy, phonenumbers, openpyxl, xlrd']).ok;
    if (imp()) ok('paquetes en el venv (' + PAQUETES.join(', ') + ')');
    else if (solo) mal('faltan paquetes en el venv: ' + PAQUETES.join(', '));
    else {
      const r = corre(py, ['-m', 'pip', 'install', '--upgrade', ...PAQUETES]);
      if (r.ok && imp()) hecho('paquetes instalados: ' + PAQUETES.join(', ')); else mal('pip install ha fallado: ' + ultima(r.out));
    }
    const hay = (m) => corre(py, ['-c', 'import sys, spacy.util; sys.exit(0 if spacy.util.is_package(sys.argv[1]) else 1)', m]).ok;
    const descarga = (m) => {
      if (hay(m)) ok('modelo de spaCy ' + m);
      else if (solo) mal('falta el modelo de spaCy ' + m);
      else if (L.some((x) => x.startsWith('[FALTA] pip'))) mal('modelo ' + m + ' sin instalar (fallaron los paquetes)');
      else {
        const r = corre(py, ['-m', 'spacy', 'download', m]);
        if (r.ok && hay(m)) hecho('modelo de spaCy ' + m + ' descargado'); else mal('spacy download ' + m + ' ha fallado: ' + ultima(r.out));
      }
    };
    descarga(modelo);
    // catalan: solo se instala si se pide; si no, se informa del que haya (o, como aviso, de que no hay ninguno)
    if (modeloCa) descarga(modeloCa);
    else {
      const ca = MODELOS_CA.find(hay);
      if (ca) ok('modelo catalan ' + ca);
      else aviso('sin modelo catalan (opcional): los nombres en catalan pueden escaparse; node sistema/instalar-seudonimizar.mjs --modelo-ca ca_core_news_lg (GPL 3.0)');
    }
  }
  // 4) config.json
  const cfg = path.join(dir, 'config.json');
  let archivo = CONFIG_EJEMPLO.archivo;
  if (fs.existsSync(cfg)) {
    try { archivo = JSON.parse(fs.readFileSync(cfg, 'utf8')).archivo || archivo; ok(rel(cfg) + ' (no se toca)'); }
    catch (e) { mal(rel(cfg) + ' no es JSON valido: ' + e.message); }
    if (modo(cfg) !== '600') { if (solo) mal(rel(cfg) + ' tiene permisos ' + modo(cfg) + ' (debe ser 600)'); else { fs.chmodSync(cfg, 0o600); hecho(rel(cfg) + ': permisos 600'); } }
  } else if (solo) aviso('no hay ' + rel(cfg) + ' (sin el, seudonimizar.mjs usa ~/Documents/Archivo y ninguna poliza ni persona)');
  else if (fs.existsSync(dir)) { fs.writeFileSync(cfg, JSON.stringify(CONFIG_EJEMPLO, null, 2) + '\n', { mode: 0o600 }); fs.chmodSync(cfg, 0o600); hecho(rel(cfg) + ' de ejemplo (600): revisa "archivo", "polizas", "personas" y "conservar"'); }
  // 5) herramientas y Archivo
  if (busca('pdftotext')) ok('pdftotext'); else mal('falta pdftotext (PDF): brew install poppler (o el paquete poppler-utils)');
  const tu = busca('textutil'), pd = busca('pandoc');
  if (tu || pd) ok((tu ? 'textutil' : 'pandoc') + ' (doc, docx, rtf, odt)'); else aviso('ni textutil (macOS) ni pandoc: seudonimizar.mjs solo leera PDF y texto (brew install pandoc)');
  if (busca('brctl')) ok('brctl (originales desalojados de iCloud)'); else aviso('sin brctl (solo macOS): un original desalojado de iCloud no se descargara solo');
  const raiz = path.resolve(String(archivo).replace(/^~(?=$|\/)/, os.homedir()));
  if (!fs.existsSync(raiz)) aviso('no existe el Archivo (' + archivo + '): mkdir -p "' + archivo + '/00 Bandeja" o cambia "archivo" en config.json');
  else if (!fs.existsSync(path.join(raiz, '00 Bandeja'))) aviso('el Archivo no tiene "00 Bandeja" (ahi deja reidentificar.mjs lo rehidratado): mkdir "' + archivo + '/00 Bandeja"');
  else ok('Archivo y su bandeja (' + archivo + ')');
  L.push(falta ? falta + ' paso(s) pendiente(s).' : 'Listo. Comprueba: node sistema/seudonimizar.mjs --prueba y node sistema/privacidad/filtro.mjs --canario');
  return { texto: L.join('\n'), codigo: falta ? 1 : 0 };
}

// ---------- pruebas: HOME temporal, Python simulado y PATH controlado ----------
const FALSO = '#!/bin/sh\n'
  + 'echo "$*" >> "$VG_FALSO_LOG"\n'
  + 'case "$1" in\n'
  + '  -m) case "$2" in\n'
  + '        venv) mkdir -p "$3/bin" && cp "$0" "$3/bin/python" && chmod 755 "$3/bin/python" ;;\n'
  + '        pip) [ -n "$VG_FALSO_PIP_FALLA" ] && { echo "ERROR: red caida" >&2; exit 1; }; touch "$VG_FALSO_ESTADO.pip" ;;\n'
  + '        spacy) touch "$VG_FALSO_ESTADO.$4" ;;\n'
  + '      esac ;;\n'
  + '  -c) case "$2" in\n'
  + '        *is_package*) [ -f "$VG_FALSO_ESTADO.$3" ] || exit 1 ;;\n'
  + '        *) [ -f "$VG_FALSO_ESTADO.pip" ] || exit 1 ;;\n'
  + '      esac ;;\n'
  + 'esac\n'
  + 'exit 0\n';

async function prueba(rojo) {
  const d = fs.realpathSync(tmp());
  const bin = path.join(d, 'bin'); fs.mkdirSync(bin);
  const falso = path.join(d, 'python-falso'); fs.writeFileSync(falso, FALSO); fs.chmodSync(falso, 0o755);
  for (const h of ['pdftotext', 'textutil']) { fs.writeFileSync(path.join(bin, h), '#!/bin/sh\nexit 0\n'); fs.chmodSync(path.join(bin, h), 0o755); }
  const log = path.join(d, 'llamadas.log');
  const dirHome = (n) => { const h = path.join(d, n); fs.mkdirSync(h, { recursive: true }); return h; };
  const env = (home, extra = {}) => ({ HOME: home, PATH: bin + ':/usr/bin:/bin', VG_INSTALAR_RUTAS: '', VG_INSTALAR_PY: falso, VG_FALSO_LOG: log, VG_FALSO_ESTADO: path.join(home, 'estado'), VG_FALSO_PIP_FALLA: '', ...extra });
  const run = (home, args = [], extra = {}) => ejecuta(AQUI, args, { cwd: d, env: env(home, extra) });
  const llamadas = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '');
  const vg = (home) => path.join(home, '.local', 'share', 'vg-ia');
  const h1 = dirHome('h1');
  const casos = [
    ['--comprobar en una maquina vacia: dice lo que falta, sale 1 y no crea nada', () => { const r = run(h1, ['--comprobar']);
      afirma(r.code === 1 && /\[FALTA\] ~\/\.local\/share\/vg-ia no existe/.test(r.out) && !fs.existsSync(vg(h1)) && llamadas() === '', r.out); }],
    ['instala: directorio 700, venv, paquetes, modelo y config.json 600; sale 0', () => { const r = run(h1);
      const cfg = path.join(vg(h1), 'config.json'); const c = fs.existsSync(cfg) ? JSON.parse(fs.readFileSync(cfg, 'utf8')) : {};
      afirma(r.code === 0 && modo(vg(h1)) === '700' && fs.existsSync(path.join(vg(h1), 'venv', 'bin', 'python')) && modo(cfg) === '600' && c.archivo === '~/Documents/Archivo'
        && /-m pip install --upgrade presidio-analyzer presidio-anonymizer spacy phonenumbers openpyxl xlrd/.test(llamadas()) && /-m spacy download es_core_news_lg/.test(llamadas()) && !/download ca_core/.test(llamadas())
        && /\[AVISO\] sin modelo catalan .*--modelo-ca ca_core_news_lg/.test(r.out) && /\nListo\./.test(r.out), r.out); }],
    ['--comprobar --modelo-ca sin el catalan: [FALTA] y sale 1 sin descargar', () => { const antes = llamadas(); const r = run(h1, ['--comprobar', '--modelo-ca', 'ca_core_news_lg']);
      afirma(r.code === 1 && /\[FALTA\] falta el modelo de spaCy ca_core_news_lg/.test(r.out) && !/download/.test(llamadas().slice(antes.length)), r.out); }],
    ['--modelo-ca: descarga el catalan ademas del espanol; despues, sin pedirlo, [OK]', () => { const antes = llamadas(); const r = run(h1, ['--modelo-ca', 'ca_core_news_lg']);
      const nuevas = llamadas().slice(antes.length); const r2 = run(h1);
      afirma(r.code === 0 && /-m spacy download ca_core_news_lg/.test(nuevas) && !/download es_core/.test(nuevas) && /\[HECHO\] modelo de spaCy ca_core_news_lg descargado/.test(r.out)
        && r2.code === 0 && /\[OK\] modelo catalan ca_core_news_lg/.test(r2.out) && !/sin modelo catalan/.test(r2.out), r.out + r2.out); }],
    ['segunda vez: no reinstala ni pisa config.json', () => { const cfg = path.join(vg(h1), 'config.json'); fs.writeFileSync(cfg, '{"archivo": "~/Otro"}\n'); fs.chmodSync(cfg, 0o600);
      const antes = llamadas(); const r = run(h1); const nuevas = llamadas().slice(antes.length);
      afirma(r.code === 0 && !/-m (venv|pip|spacy)/.test(nuevas) && fs.readFileSync(cfg, 'utf8') === '{"archivo": "~/Otro"}\n' && /no existe el Archivo \(~\/Otro\)/.test(r.out), r.out + nuevas); }],
    ['permisos flojos: los corrige (700 y 600)', () => { fs.chmodSync(vg(h1), 0o755); fs.chmodSync(path.join(vg(h1), 'config.json'), 0o644); const r = run(h1);
      afirma(r.code === 0 && modo(vg(h1)) === '700' && modo(path.join(vg(h1), 'config.json')) === '600', r.out); }],
    ['Archivo con su bandeja: [OK]', () => { fs.mkdirSync(path.join(h1, 'Otro', '00 Bandeja'), { recursive: true }); const r = run(h1); afirma(r.code === 0 && /\[OK\] Archivo y su bandeja/.test(r.out), r.out); }],
    ['sin pdftotext: lo dice con el comando y sale 1', () => { const r = run(h1, [], { PATH: '/usr/bin:/bin' }); afirma(r.code === 1 && /\[FALTA\] falta pdftotext.*brew install poppler/.test(r.out), r.out); }],
    ['pip falla: sale 1 y no pide el modelo', () => { const h2 = dirHome('h2'); const antes = llamadas(); const r = run(h2, [], { VG_FALSO_PIP_FALLA: '1' }); const nuevas = llamadas().slice(antes.length);
      afirma(r.code === 1 && /\[FALTA\] pip install ha fallado: .*red caida/.test(r.out) && !/spacy download/.test(nuevas) && fs.existsSync(path.join(vg(h2), 'config.json')), r.out); }],
    ['errores de uso salen con 2', () => { const a = run(h1, ['--otra']), b = run(h1, ['--modelo', 'en_core_web_sm']), c = run(h1, ['--modelo-ca', 'es_core_news_lg']);
      afirma(a.code === 2 && b.code === 2 && c.code === 2 && /--modelo-ca: ca_core_news_lg o ca_core_news_md/.test(c.out), a.out + b.out + c.out); }],
  ];
  await bateria('instalar-seudonimizar.mjs', casos, rojo);
  limpiaTmp(d);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(AQUI)) {
  const a = process.argv.slice(2);
  try {
    if (a.includes('--ayuda')) console.log(AYUDA);
    else if (a.includes('--prueba')) await prueba(a.includes('--rojo'));
    else { const r = instalar(a); console.log(r.texto); process.exitCode = r.codigo; }
  } catch (e) {
    if (e instanceof Uso) { console.error('instalar-seudonimizar.mjs: ' + e.message + '\n' + AYUDA); process.exitCode = 2; } else throw e;
  }
}
