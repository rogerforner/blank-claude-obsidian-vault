#!/usr/bin/env node
// reidentificar.mjs: deshace la seudonimizacion de sistema/seudonimizar.mjs. Sustituye los codigos por los datos reales del mapa local y deja el
// resultado en la bandeja del Archivo (fuera del vault) o en el portapapeles. Nunca dentro del vault ni por la salida estandar.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parsea, Uso, bateria, afirma, tmp, limpiaTmp, ejecuta, RAIZ } from './lib.mjs';
import { abrirMapa, raizArchivo, dentroDe, BANDEJA, RE_MARCA, RE_CODIGO_TIPO } from './seudonimo/comun.mjs';

const AQUI = fileURLToPath(import.meta.url);
const AYUDA = 'Uso: node sistema/reidentificar.mjs <fichero> [--portapapeles]\n'
  + '  Sustituye los codigos de seudonimizar.mjs ([A. B.], [DNI-1], [IBAN-1 ···1234]...) por los datos reales del mapa\n'
  + '  (~/.local/share/vg-ia/mapa.db). El resultado, con datos reales, nunca se escribe dentro del vault:\n'
  + '    sin opcion       en la bandeja del Archivo, "' + BANDEJA + '/<nombre del fichero>" (fichero 600; si ya existe, <nombre>-2...)\n'
  + '    --portapapeles   en el portapapeles (pbcopy)\n'
  + '  La raiz del Archivo: clave "archivo" de ~/.local/share/vg-ia/config.json (por defecto ~/Documents/Archivo).\n'
  + '  Por la salida estandar solo dice "hecho" y cuantos codigos ha sustituido (y cuantos no estan en el mapa), nunca el texto.\n'
  + '  --prueba [--rojo] | --ayuda.  Salida: 0 bien; 1 fallo; 2 error de uso.';

export function reidentificarimizar(texto) {
  const db = abrirMapa();
  try {
    const q = db.prepare('SELECT real FROM codigos WHERE codigo = ?');
    let n = 0, sin = 0;
    const salida = texto.replace(RE_MARCA, (m) => {
      const r = q.get(m);
      if (r) { n++; return r.real; }
      if (RE_CODIGO_TIPO.test(m)) sin++;
      return m;
    });
    return { salida, n, sin };
  } finally { db.close(); }
}

// Primer nombre libre en la bandeja: x.md, x-2.md, x-3.md...
function libre(dir, nombre) {
  const ext = path.extname(nombre), base = path.basename(nombre, ext);
  for (let i = 1; ; i++) { const n = i === 1 ? nombre : base + '-' + i + ext; if (!fs.existsSync(path.join(dir, n))) return n; }
}

function ejecutar(argv) {
  const p = parsea(argv, ['portapapeles']);
  const f = p._[0];
  if (Object.keys(p.f).some((k) => k !== 'portapapeles')) throw new Uso('opcion desconocida (solo --portapapeles; --salida ya no existe: el resultado va a la bandeja del Archivo)');
  if (!f || p._.length > 1) throw new Uso('uso: node sistema/reidentificar.mjs <fichero> [--portapapeles] (--ayuda)');
  if (!fs.existsSync(f) || !fs.statSync(f).isFile()) throw new Uso('no existe el fichero: ' + f);
  const porta = !!p.f.portapapeles;
  let destino = null, nombre = null;
  if (!porta) {
    const raiz = raizArchivo();
    if (!fs.existsSync(raiz)) throw new Error('no existe el Archivo en la raiz configurada (clave "archivo" de config.json): no se escribe nada');
    const bandeja = path.join(raiz, BANDEJA);
    if (dentroDe(bandeja, RAIZ)) throw new Uso('la bandeja del Archivo cae dentro del vault: el texto con datos reales no se escribe ahi (revisa "archivo" en config.json)');
    nombre = libre(bandeja, path.basename(f));
    destino = path.join(bandeja, nombre);
  }
  const { salida, n, sin } = reidentificarimizar(fs.readFileSync(f, 'utf8'));
  if (porta) {
    const r = spawnSync(process.env.VG_PBCOPY || 'pbcopy', [], { input: salida });
    if (r.error || r.status !== 0) throw new Error('pbcopy ha fallado');
  } else {
    const viejo = process.umask(0o077);
    try {
      fs.mkdirSync(path.dirname(path.resolve(destino)), { recursive: true, mode: 0o700 });
      fs.writeFileSync(destino, salida, { mode: 0o600, flag: 'wx' });
      fs.chmodSync(destino, 0o600);
    } finally { process.umask(viejo); }
  }
  console.log('hecho: ' + n + ' codigos sustituidos' + (sin ? ', ' + sin + ' codigos sin correspondencia en el mapa' : '') + ' -> ' + (porta ? 'portapapeles' : 'Archivo/' + BANDEJA + '/' + nombre));
}

// ---------- pruebas (solo datos sinteticos; la batería de seudonimizar.mjs cubre ademas la ida y vuelta) ----------
async function prueba(rojo) {
  const { sinteticos } = await import('./seudonimizar.mjs');
  const d = tmp();
  const env = { VG_MAPA: path.join(d, 'local', 'mapa.db'), VG_SEUDO_CONFIG: path.join(d, 'config.json'), VG_PBCOPY: path.join(d, 'pbcopy.sh'), VG_RAIZ: path.join(d, 'vault') };
  const ARCH = path.join(d, 'Archivo'), BAN = path.join(ARCH, '00 Bandeja');
  fs.mkdirSync(env.VG_RAIZ); fs.mkdirSync(ARCH);
  fs.writeFileSync(env.VG_SEUDO_CONFIG, JSON.stringify({ polizas: ['QX-\\d{6}'], archivo: ARCH }));
  fs.writeFileSync(env.VG_PBCOPY, '#!/bin/sh\ncat > "$(dirname "$0")/portapapeles.txt"\n', { mode: 0o755 });
  const s = sinteticos();
  fs.writeFileSync(path.join(d, 'a.txt'), s.a);
  const an = ejecuta(path.join(path.dirname(AQUI), 'seudonimizar.mjs'), ['a.txt', '--salida', 'a.anon.md'], { cwd: d, env });
  const des = (args) => ejecuta(AQUI, args, { cwd: d, env });
  const lee = (n) => fs.readFileSync(path.join(d, n), 'utf8');
  const enBandeja = (n) => fs.readFileSync(path.join(BAN, n), 'utf8');
  const cfg = (archivo) => { const c = path.join(d, 'cfg-' + path.basename(archivo) + '.json'); fs.writeFileSync(c, JSON.stringify({ archivo })); return c; };
  const nada = () => !fs.readdirSync(env.VG_RAIZ).length;
  const casos = [
    ['sin mapa sale 1', () => { const r = ejecuta(AQUI, ['a.txt'], { cwd: d, env: { ...env, VG_MAPA: path.join(d, 'nada', 'mapa.db') } }); afirma(r.code === 1 && /no hay mapa/.test(r.out), r.out); }],
    ['seudonimizar.mjs prepara el documento', () => afirma(an.code === 0, an.out)],
    ['ida y vuelta exacta, por defecto a la bandeja del Archivo', () => { const r = des(['a.anon.md']); afirma(r.code === 0 && enBandeja('a.anon.md') === s.a, r.out); }],
    ['el fichero de la bandeja queda con permisos 600', () => afirma((fs.statSync(path.join(BAN, 'a.anon.md')).mode & 0o777) === 0o600, 'permisos')],
    ['no pisa lo que hay en la bandeja: a.anon-2.md; la salida solo dice hecho y el recuento', () => {
      const r = des(['a.anon.md']);
      afirma(r.stdout === 'hecho: 15 codigos sustituidos -> Archivo/00 Bandeja/a.anon-2.md\n' && enBandeja('a.anon-2.md') === s.a && !r.out.includes(s.dni1), r.out);
    }],
    ['--salida ya no existe: sale 2 y no escribe', () => { const r = des(['a.anon.md', '--salida', 'privado/a.txt']); afirma(r.code === 2 && !fs.existsSync(path.join(d, 'privado')), r.out); }],
    ['Archivo dentro del vault: sale 2 y no escribe nada en el vault', () => {
      fs.mkdirSync(path.join(env.VG_RAIZ, 'Archivo'));
      const r = ejecuta(AQUI, ['a.anon.md'], { cwd: d, env: { ...env, VG_SEUDO_CONFIG: cfg(path.join(env.VG_RAIZ, 'Archivo')) } });
      const vacio = !fs.readdirSync(path.join(env.VG_RAIZ, 'Archivo')).length;
      fs.rmdirSync(path.join(env.VG_RAIZ, 'Archivo'));
      afirma(r.code === 2 && /dentro del vault/.test(r.out) && vacio && nada(), r.out);
    }],
    ['sin Archivo en la raiz configurada: sale 1 y no crea nada', () => {
      const r = ejecuta(AQUI, ['a.anon.md'], { cwd: d, env: { ...env, VG_SEUDO_CONFIG: cfg(path.join(d, 'no-hay')) } });
      afirma(r.code === 1 && /no existe el Archivo/.test(r.out) && !fs.existsSync(path.join(d, 'no-hay')), r.out);
    }],
    ['--portapapeles: el texto va al portapapeles, no a la salida', () => {
      const r = des(['a.anon.md', '--portapapeles']);
      afirma(r.code === 0 && /-> portapapeles$/m.test(r.stdout) && lee('portapapeles.txt') === s.a && !r.out.includes(s.dni1), r.out);
    }],
    ['codigos que no estan en el mapa se cuentan y se dejan', () => {
      fs.writeFileSync(path.join(d, 'z.md'), 'Ver [DNI-99] y [DNI-1] y un [enlace].\n');
      const r = des(['z.md']);
      afirma(/hecho: 1 codigos sustituidos, 1 codigos sin correspondencia/.test(r.stdout) && enBandeja('z.md') === 'Ver [DNI-99] y ' + s.dni1 + ' y un [enlace].\n', r.out);
    }],
    ['errores de uso salen con 2', () => afirma(des([]).code === 2 && des(['no.md']).code === 2 && des(['a.anon.md', '--portapapeles', '--salida', 'q']).code === 2, 'codigos')],
  ];
  await bateria('reidentificar.mjs', casos, rojo);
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
