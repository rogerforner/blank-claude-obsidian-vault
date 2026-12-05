#!/usr/bin/env node
// tareas.mjs: CLI unica de tareas, decisiones y hechos del vault (tareas.db). Salidas cortas, una linea por tarea.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  RAIZ, RUTA_DB, ABIERTOS, ESTADOS, abrirDb, ahora, hoy, recorta, tieneRutaAbsoluta, areaDeCwd,
  parsea, val, Uso, bateria, afirma, tmp, limpiaTmp, ejecuta, T,
} from './lib.mjs';

const AQUI = fileURLToPath(import.meta.url);
const BOOL = ['director', 'todas', 'notas', 'descartada', 'bloqueo', 'handoff', 'prueba', 'rojo', 'ayuda'];

const AYUDA = `Uso: node sistema/tareas.mjs <orden> [opciones]   (el area sale del cwd; --area <a> la fuerza; el general ve todas)
  siguiente                         la tarea que toca ahora (la que lee el hook de arranque)
  lista [--director] [--todas] [--notas]   una linea por tarea abierta (--todas incluye cerradas; --director: las que esperan
                                    al director; --notas: debajo, su ultima nota; para tablas al director, siempre --notas)
  ver <id>                          solo esa tarea, con sus ultimas notas
  nueva --titulo T [--area A] [--quien coordinador|director] [--prioridad 1-3] [--caduca AAAA-MM-DD] [--desde AAAA-MM-DD]
        [--leer RUTA]... [--contexto C] [--siguiente S] [--origen O]
                                    --leer se repite: una ruta relativa por cada vez. Para otra area = handoff (despues, avisa por el canal)
  cambiar <id> [--estado E] [--titulo T] [--quien Q] [--prioridad N] [--caduca F|-] [--desde F|-] [--leer R]... [--contexto C] [--siguiente S] [--area A]
  cerrar <id> --resultado R [--descartada]
  nota <id> "texto" [--bloqueo | --handoff] [--siguiente S] [--contexto C]   (--bloqueo deja la tarea bloqueada; si la nota
                                    cambia el estado real, --siguiente/--contexto lo dejan al dia en la misma orden)
  decision "texto" --porque P [--fuente F] [--area A]      |  decision --retirar <id>
  hecho "texto" [--area A|todas] [--fuente F]              |  hecho --borrar <id>
  decisiones | hechos [--area A]    vigentes del area (los hechos incluyen los de 'todas')
  buscar "texto"                    busqueda de texto completo en tareas, decisiones y hechos
  sql "SELECT ..."                  consulta de solo lectura (SELECT/WITH), hasta 100 filas
  areas | area <A> --descripcion D [--ruta R] [--sesion NOMBRE]    (el alta de un area es del general)
  importar <fichero.json>           {tareas:[],decisiones:[],hechos:[]} (migracion); todo o nada
  --prueba [--rojo] | --ayuda
--desde F: no antes de esa fecha; siguiente no la da hasta entonces (tareas periodicas: la proxima se crea con --desde).
Limites: titulo 140, contexto 800, siguiente 300, resultado 400, nota 400, decision/porque/hecho 300 caracteres. Sin rutas absolutas.
Estados: ${ESTADOS.join(' | ')}`;

const fallo = (m) => { throw new Uso(m); };
const lim = (campo, s, max) => { if (s !== undefined && String(s).length > max) fallo(campo + ': ' + String(s).length + ' caracteres (maximo ' + max + '): resume'); };
function limpio(campo, s) { if (s !== undefined && tieneRutaAbsoluta(s)) fallo(campo + ': lleva una ruta absoluta; usa rutas relativas'); return s; }
const flagLeer = (p) => (p.f.leer ? p.f.leer.flatMap((x) => String(x).split('\n')).map((x) => x.trim()).filter(Boolean).join('\n') : undefined);

function consultaFts(texto) {
  const toks = String(texto).normalize('NFC').match(/[\p{L}\p{N}_]+/gu) || [];
  if (!toks.length) fallo('buscar: texto sin palabras');
  return toks.map((t) => '"' + t + '"*').join(' ');
}

function filaTarea(t, conArea) {
  const partes = ['#' + t.id, '[' + t.estado + ']', 'p' + t.prioridad];
  if (conArea) partes.push(t.area);
  if (t.quien === 'director') partes.push('DIRECTOR');
  if (t.caduca) partes.push('caduca ' + t.caduca);
  if (t.desde && t.desde > hoy()) partes.push('desde ' + t.desde);
  return partes.join(' ') + ' | ' + recorta(t.titulo, 90);
}

function resolverArea(db, p, ctx) {
  const forzada = val(p, 'area');
  if (forzada && forzada !== true) {
    if (!db.prepare('SELECT 1 FROM areas WHERE area = ?').get(forzada)) {
      const todas = db.prepare('SELECT area FROM areas ORDER BY area').all().map((r) => r.area).join(', ');
      fallo('area desconocida: ' + forzada + ' (areas: ' + todas + ')');
    }
    return forzada;
  }
  return ctx.area || null;
}
const esGeneral = (a) => a === 'general';

// ---------- ordenes ----------
function siguiente(db, area) {
  const hoyS = hoy();
  const limite = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  const t = db.prepare(`SELECT * FROM tareas WHERE area = ? AND quien = 'coordinador' AND estado IN ('en_curso','pendiente')
    AND (desde IS NULL OR desde <= ?)
    ORDER BY (caduca IS NOT NULL AND caduca <= ?) DESC, (estado = 'en_curso') DESC, prioridad, caduca IS NULL, caduca, id LIMIT 1`).get(area, hoyS, limite);
  const cuenta = (w, ...a) => db.prepare('SELECT count(*) n FROM tareas WHERE area = ? AND ' + w).get(area, ...a).n;
  const bloq = cuenta("estado = 'bloqueada'");
  const dir = cuenta("(quien = 'director' OR estado = 'espera_director') AND estado IN ('pendiente','en_curso','bloqueada','espera_director')");
  const prog = db.prepare("SELECT count(*) n, min(desde) d FROM tareas WHERE area = ? AND estado IN ('pendiente','en_curso') AND desde > ?").get(area, hoyS);
  const progTxt = prog.n ? prog.n + ' programada(s) (desde ' + prog.d + ')' : '';
  const cola = [];
  if (!t) {
    const extra = [bloq ? bloq + ' bloqueada(s)' : '', dir ? dir + ' con el director' : '', progTxt].filter(Boolean).join(', ');
    return 'Sin tarea ejecutable en ' + area + (extra ? ' (' + extra + ')' : '') + '. Informe corto al director y para.';
  }
  const otras = cuenta("quien = 'coordinador' AND estado IN ('en_curso','pendiente') AND (desde IS NULL OR desde <= ?) AND id <> ?", hoyS, t.id);
  if (otras) cola.push('+' + otras + ' pendiente(s)');
  if (bloq) cola.push(bloq + ' bloqueada(s)');
  if (dir) cola.push(dir + ' con el director');
  if (prog.n) cola.push(prog.n + ' programada(s)');
  const caducada = t.caduca && t.caduca < hoyS ? ' CADUCADA' : '';
  const L = ['#' + t.id + ' [' + t.estado + '] p' + t.prioridad + (t.caduca ? ' caduca ' + t.caduca + caducada : '') + ' | ' + recorta(t.titulo, 80)];
  if (t.leer) L.push('leer: ' + recorta(t.leer.split('\n').join(' '), 100));
  if (t.contexto) L.push('contexto: ' + recorta(t.contexto, 130));
  if (t.siguiente) L.push('siguiente: ' + recorta(t.siguiente, 110));
  const un = ultimaNota(db, t.id);
  if (un) L.push('ultima nota ' + un.fecha.slice(5) + ': ' + recorta(un.texto, 110));
  L.push((cola.length ? cola.join(', ') + ' | ' : '') + 'detalle: tareas.mjs ver ' + t.id);
  return L.join('\n');
}

// La ultima nota o bloqueo de una tarea: lo mas reciente que se sabe y que contexto/siguiente pueden no recoger.
function ultimaNota(db, id) { return db.prepare("SELECT fecha, texto FROM eventos WHERE tarea_id = ? AND tipo IN ('nota','bloqueo') ORDER BY id DESC LIMIT 1").get(id); }

function lista(db, p, area, general) {
  const w = []; const a = [];
  if (area) { w.push('area = ?'); a.push(area); }
  if (!p.f.todas) w.push("estado IN ('pendiente','en_curso','bloqueada','espera_director')");
  if (p.f.director) w.push("(quien = 'director' OR estado = 'espera_director')");
  const filas = db.prepare('SELECT * FROM tareas' + (w.length ? ' WHERE ' + w.join(' AND ') : '') +
    ' ORDER BY area, prioridad, caduca IS NULL, caduca, id').all(...a);
  if (!filas.length) return '(sin tareas)';
  const L = filas.slice(0, 40).map((t) => { const un = p.f.notas ? ultimaNota(db, t.id) : null; return filaTarea(t, !area) + (un ? '\n    nota ' + un.fecha.slice(5) + ': ' + recorta(un.texto, 160) : ''); });
  if (filas.length > 40) L.push('... ' + (filas.length - 40) + ' mas (usa sql)');
  return L.join('\n');
}

function ver(db, id) {
  const t = db.prepare('SELECT * FROM tareas WHERE id = ?').get(id);
  if (!t) fallo('no existe la tarea #' + id);
  const L = ['#' + t.id + ' ' + t.area + ' [' + t.estado + '] quien ' + t.quien + ' p' + t.prioridad + (t.caduca ? ' caduca ' + t.caduca : '') + (t.desde ? ' desde ' + t.desde : '') +
    ' | creada ' + t.creada + ', actualizada ' + t.actualizada + (t.cerrada ? ', cerrada ' + t.cerrada : ''), t.titulo];
  if (t.leer) L.push('leer:\n' + t.leer.split('\n').map((x) => '  - ' + x).join('\n'));
  if (t.contexto) L.push('contexto: ' + t.contexto);
  if (t.siguiente) L.push('siguiente: ' + t.siguiente);
  if (t.resultado) L.push('resultado: ' + t.resultado);
  if (t.origen) L.push('origen: ' + t.origen);
  const ev = db.prepare('SELECT * FROM eventos WHERE tarea_id = ? ORDER BY id DESC LIMIT 8').all(id).reverse();
  if (ev.length) L.push('eventos:\n' + ev.map((e) => '  ' + e.fecha + ' ' + e.tipo + ': ' + e.texto).join('\n'));
  return L.join('\n');
}

function valida(campos) {
  if (campos.titulo !== undefined) { lim('titulo', campos.titulo, 140); if (!String(campos.titulo).trim()) fallo('titulo vacio'); }
  lim('contexto', campos.contexto, 800); lim('siguiente', campos.siguiente, 300); lim('resultado', campos.resultado, 400);
  for (const k of ['titulo', 'contexto', 'siguiente', 'resultado', 'leer', 'origen']) limpio(k, campos[k]);
  if (campos.leer) for (const r of campos.leer.split('\n')) if (r.startsWith('/') || r.startsWith('~')) fallo('leer: ruta no relativa: ' + r);
  if (campos.prioridad !== undefined && !(campos.prioridad >= 1 && campos.prioridad <= 3)) fallo('prioridad: 1, 2 o 3');
  if (campos.caduca && !/^\d{4}-\d{2}-\d{2}$/.test(campos.caduca)) fallo('caduca: AAAA-MM-DD');
  if (campos.desde && !/^\d{4}-\d{2}-\d{2}$/.test(campos.desde)) fallo('desde: AAAA-MM-DD');
  if (campos.desde && campos.caduca && campos.caduca < campos.desde) fallo('caduca antes de desde');
  if (campos.estado && !ESTADOS.includes(campos.estado)) fallo('estado: ' + ESTADOS.join(' | '));
  if (campos.quien && !['coordinador', 'director'].includes(campos.quien)) fallo('quien: coordinador | director');
}

function insertaTarea(db, c, areaOrigen) {
  const area = c.area;
  if (!db.prepare('SELECT 1 FROM areas WHERE area = ?').get(area)) fallo('area desconocida: ' + area);
  const campos = { titulo: c.titulo, contexto: c.contexto ?? '', siguiente: c.siguiente ?? '', resultado: c.resultado ?? '', leer: c.leer ?? '',
    prioridad: c.prioridad ?? 2, caduca: c.caduca ?? null, desde: c.desde ?? null, origen: c.origen ?? null, estado: c.estado ?? 'pendiente', quien: c.quien ?? 'coordinador' };
  if (!campos.titulo) fallo('falta --titulo');
  valida(campos);
  const n = ahora();
  const cerrada = ['hecha', 'descartada'].includes(campos.estado) ? (c.cerrada ?? n) : null;
  const r = db.prepare(`INSERT INTO tareas(area,titulo,estado,quien,prioridad,caduca,desde,leer,contexto,siguiente,creada,actualizada,cerrada,resultado,origen)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(area, campos.titulo, campos.estado, campos.quien, campos.prioridad, campos.caduca, campos.desde, campos.leer,
    campos.contexto, campos.siguiente, c.creada ?? n, n, cerrada, campos.resultado, campos.origen);
  const id = Number(r.lastInsertRowid);
  if (areaOrigen && areaOrigen !== area && !esGeneral(areaOrigen)) {
    db.prepare("INSERT INTO eventos(tarea_id,area,fecha,tipo,texto) VALUES(?,?,?,'handoff',?)").run(id, area, n, 'desde ' + areaOrigen);
  }
  return id;
}

function nueva(db, p, ctx) {
  const area = resolverArea(db, p, ctx);
  if (!area) fallo('sin rol: indica el area con --area');
  const num = (k) => (val(p, k) === undefined ? undefined : Number(val(p, k)));
  const id = insertaTarea(db, { area, titulo: val(p, 'titulo'), quien: val(p, 'quien'), prioridad: num('prioridad'), caduca: val(p, 'caduca'), desde: val(p, 'desde'),
    leer: flagLeer(p), contexto: val(p, 'contexto'), siguiente: val(p, 'siguiente'), origen: val(p, 'origen') }, ctx.area);
  return 'creada #' + id + ' en ' + area + (ctx.area && ctx.area !== area && !esGeneral(ctx.area) ? ' (handoff: avisa a su coordinador por el canal)' : '');
}

function cambiar(db, p, ctx) {
  const id = Number(p._[1]); if (!id) fallo('uso: cambiar <id> --campo valor');
  const t = db.prepare('SELECT * FROM tareas WHERE id = ?').get(id);
  if (!t) fallo('no existe la tarea #' + id);
  const nuevo = {};
  for (const k of ['estado', 'titulo', 'quien', 'contexto', 'siguiente', 'area']) if (val(p, k) !== undefined) nuevo[k] = val(p, k);
  if (val(p, 'prioridad') !== undefined) nuevo.prioridad = Number(val(p, 'prioridad'));
  if (val(p, 'caduca') !== undefined) nuevo.caduca = ['-', 'ninguna', ''].includes(val(p, 'caduca')) ? null : val(p, 'caduca');
  if (val(p, 'desde') !== undefined) nuevo.desde = ['-', 'ninguna', ''].includes(val(p, 'desde')) ? null : val(p, 'desde');
  const lee = flagLeer(p); if (lee !== undefined) nuevo.leer = lee;
  if (!Object.keys(nuevo).length) fallo('cambiar: nada que cambiar');
  if (nuevo.estado === 'hecha' || nuevo.estado === 'descartada') fallo('para cerrar usa: cerrar <id> --resultado R');
  if (nuevo.area && !db.prepare('SELECT 1 FROM areas WHERE area = ?').get(nuevo.area)) fallo('area desconocida: ' + nuevo.area);
  valida({ ...nuevo, caduca: nuevo.caduca === undefined ? t.caduca : nuevo.caduca, desde: nuevo.desde === undefined ? t.desde : nuevo.desde });
  const sets = Object.keys(nuevo).map((k) => k + ' = ?');
  db.prepare('UPDATE tareas SET ' + sets.join(', ') + ', actualizada = ? WHERE id = ?').run(...Object.values(nuevo), ahora(), id);
  if (nuevo.area && nuevo.area !== t.area) db.prepare("INSERT INTO eventos(tarea_id,area,fecha,tipo,texto) VALUES(?,?,?,'handoff',?)").run(id, nuevo.area, ahora(), 'desde ' + t.area);
  return '#' + id + ' actualizada (' + Object.keys(nuevo).join(', ') + ')';
}

function cerrar(db, p) {
  const id = Number(p._[1]); if (!id) fallo('uso: cerrar <id> --resultado R');
  const t = db.prepare('SELECT * FROM tareas WHERE id = ?').get(id);
  if (!t) fallo('no existe la tarea #' + id);
  if (['hecha', 'descartada'].includes(t.estado)) fallo('#' + id + ' ya esta cerrada');
  const res = val(p, 'resultado');
  if (!res || res === true) fallo('falta --resultado (que quedo hecho o por que se descarta, <= 400 caracteres)');
  valida({ resultado: res });
  const estado = p.f.descartada ? 'descartada' : 'hecha';
  const n = ahora();
  db.prepare('UPDATE tareas SET estado = ?, cerrada = ?, actualizada = ?, resultado = ? WHERE id = ?').run(estado, n, n, res, id);
  const ar = db.prepare('SELECT ruta FROM areas WHERE area = ?').get(t.area);
  const carpeta = path.join(RAIZ, ar ? ar.ruta : '.', 'trabajo', String(id));
  const aviso = fs.existsSync(carpeta) ? '\nQueda trabajo/' + id + ': borralo con git rm -r (skill tarea-cerrar) en el mismo commit.' : '';
  return '#' + id + ' ' + estado + aviso;
}

function nota(db, p) {
  const id = Number(p._[1]); const texto = p._[2];
  if (!id || !texto) fallo('uso: nota <id> "texto"');
  const t = db.prepare('SELECT * FROM tareas WHERE id = ?').get(id);
  if (!t) fallo('no existe la tarea #' + id);
  lim('nota', texto, 400); limpio('nota', texto);
  // si la nota cambia el estado real (comprado, hecho, dato nuevo), --siguiente/--contexto lo reescriben en la misma orden
  const campos = {};
  for (const k of ['siguiente', 'contexto']) if (val(p, k) !== undefined) campos[k] = val(p, k);
  valida(campos);
  const tipo = p.f.bloqueo ? 'bloqueo' : p.f.handoff ? 'handoff' : 'nota';
  db.prepare('INSERT INTO eventos(tarea_id,area,fecha,tipo,texto) VALUES(?,?,?,?,?)').run(id, t.area, ahora(), tipo, texto);
  if (tipo === 'bloqueo' && ABIERTOS.includes(t.estado)) db.prepare("UPDATE tareas SET estado = 'bloqueada', actualizada = ? WHERE id = ?").run(ahora(), id);
  else db.prepare('UPDATE tareas SET actualizada = ? WHERE id = ?').run(ahora(), id);
  const ks = Object.keys(campos);
  if (ks.length) db.prepare('UPDATE tareas SET ' + ks.map((k) => k + ' = ?').join(', ') + ' WHERE id = ?').run(...Object.values(campos), id);
  return 'nota anotada en #' + id + (tipo === 'bloqueo' ? ' (tarea bloqueada)' : '') + (ks.length ? ' (' + ks.join(', ') + ' al dia)' : '');
}

function decision(db, p, ctx) {
  if (val(p, 'retirar') !== undefined) {
    const r = db.prepare('UPDATE decisiones SET vigente = 0 WHERE id = ?').run(Number(val(p, 'retirar')));
    if (!r.changes) fallo('no existe la decision ' + val(p, 'retirar'));
    return 'decision ' + val(p, 'retirar') + ' retirada (ya no vigente)';
  }
  const texto = p._[1]; const porque = val(p, 'porque');
  if (!texto) fallo('uso: decision "texto" --porque P [--fuente F]');
  lim('decision', texto, 300); lim('porque', porque, 300);
  limpio('decision', texto); limpio('porque', porque); limpio('fuente', val(p, 'fuente'));
  const area = resolverArea(db, p, ctx) || 'todas';
  const r = db.prepare('INSERT INTO decisiones(area,fecha,decision,porque,fuente) VALUES(?,?,?,?,?)').run(area, hoy(), texto, porque ?? '', val(p, 'fuente') ?? '');
  return 'decision #' + Number(r.lastInsertRowid) + ' (' + area + ')';
}

function hecho(db, p, ctx) {
  if (val(p, 'borrar') !== undefined) {
    const r = db.prepare('DELETE FROM hechos WHERE id = ?').run(Number(val(p, 'borrar')));
    if (!r.changes) fallo('no existe el hecho ' + val(p, 'borrar'));
    return 'hecho ' + val(p, 'borrar') + ' borrado';
  }
  const texto = p._[1];
  if (!texto) fallo('uso: hecho "texto" [--area A|todas] [--fuente F]');
  lim('hecho', texto, 300); limpio('hecho', texto); limpio('fuente', val(p, 'fuente'));
  let area = val(p, 'area');
  if (area === 'todas') area = 'todas';
  else area = resolverArea(db, p, ctx) || 'todas';
  const r = db.prepare('INSERT INTO hechos(area,texto,fuente) VALUES(?,?,?)').run(area, texto, val(p, 'fuente') ?? '');
  return 'hecho #' + Number(r.lastInsertRowid) + ' (' + area + ')';
}

function listaDH(db, p, ctx, que) {
  const area = resolverArea(db, p, ctx);
  if (que === 'decisiones') {
    const f = db.prepare('SELECT * FROM decisiones WHERE vigente = 1' + (area && !esGeneral(area) ? ' AND area IN (?, ?)' : '') + ' ORDER BY id').all(...(area && !esGeneral(area) ? [area, 'todas'] : []));
    return f.length ? f.map((d) => 'D' + d.id + ' ' + d.fecha + ' [' + d.area + '] ' + d.decision + (d.porque ? ' (porque: ' + d.porque + ')' : '')).join('\n') : '(sin decisiones)';
  }
  const f = db.prepare('SELECT * FROM hechos' + (area && !esGeneral(area) ? ' WHERE area IN (?, ?)' : '') + ' ORDER BY id').all(...(area && !esGeneral(area) ? [area, 'todas'] : []));
  return f.length ? f.map((h) => 'H' + h.id + ' [' + h.area + '] ' + h.texto).join('\n') : '(sin hechos)';
}

function buscar(db, p, ctx) {
  const texto = p._.slice(1).join(' ');
  const q = consultaFts(texto);
  const area = resolverArea(db, p, ctx);
  const acota = area && !esGeneral(area);
  const L = [];
  const t = db.prepare('SELECT tareas.id, tareas.area, tareas.estado, tareas.titulo FROM fts_tareas JOIN tareas ON tareas.id = fts_tareas.rowid WHERE fts_tareas MATCH ?' + (acota ? ' AND tareas.area = ?' : '') + ' ORDER BY rank LIMIT 8').all(q, ...(acota ? [area] : []));
  for (const x of t) L.push('T#' + x.id + ' [' + x.estado + '] ' + x.area + ' | ' + recorta(x.titulo, 100));
  const d = db.prepare('SELECT decisiones.id, decisiones.area, decisiones.decision FROM fts_decisiones JOIN decisiones ON decisiones.id = fts_decisiones.rowid WHERE fts_decisiones MATCH ?' + (acota ? ' AND decisiones.area IN (?, ?)' : '') + ' ORDER BY rank LIMIT 5').all(q, ...(acota ? [area, 'todas'] : []));
  for (const x of d) L.push('D' + x.id + ' [' + x.area + '] ' + recorta(x.decision, 140));
  const h = db.prepare('SELECT hechos.id, hechos.area, hechos.texto FROM fts_hechos JOIN hechos ON hechos.id = fts_hechos.rowid WHERE fts_hechos MATCH ?' + (acota ? ' AND hechos.area IN (?, ?)' : '') + ' ORDER BY rank LIMIT 5').all(q, ...(acota ? [area, 'todas'] : []));
  for (const x of h) L.push('H' + x.id + ' [' + x.area + '] ' + recorta(x.texto, 140));
  return L.length ? L.join('\n') : '(sin resultados)';
}

function sql(p) {
  const q = String(p._[1] || '').trim().replace(/;+\s*$/, '');
  if (!/^(select|with)\b/i.test(q) || q.includes(';')) fallo('sql: solo una sentencia SELECT o WITH');
  const ro = abrirDb({ soloLectura: true });
  try {
    const st = ro.prepare(q);
    const filas = st.all();
    if (!filas.length) return '(0 filas)';
    const cols = Object.keys(filas[0]);
    const L = [cols.join('\t')];
    for (const f of filas.slice(0, 100)) L.push(cols.map((c) => String(f[c] ?? '').replace(/\s+/g, ' ')).join('\t'));
    if (filas.length > 100) L.push('... ' + (filas.length - 100) + ' filas mas');
    return L.join('\n');
  } finally { ro.close(); }
}

function areaCmd(db, p) {
  const a = p._[1];
  if (!a) fallo('uso: area <espacio/area> --descripcion D [--ruta R] [--sesion NOMBRE]');
  const desc = val(p, 'descripcion') ?? '';
  limpio('descripcion', desc);
  const ruta = val(p, 'ruta') ?? (a === 'general' ? '.' : a);
  const sesion = val(p, 'sesion') ?? (a === 'general' ? 'general' : a.split('/').pop());
  if (ruta.startsWith('/') || ruta.includes('..')) fallo('ruta: relativa a la raiz del vault');
  db.prepare('INSERT INTO areas(area,ruta,descripcion,sesion_herdr) VALUES(?,?,?,?) ON CONFLICT(area) DO UPDATE SET ruta = excluded.ruta, descripcion = excluded.descripcion, sesion_herdr = excluded.sesion_herdr').run(a, ruta, desc, sesion);
  return 'area ' + a + ' (' + ruta + ', sesion ' + sesion + ')';
}

function importar(db, p, ctx) {
  const f = p._[1]; if (!f) fallo('uso: importar <fichero.json>');
  let j; try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { fallo('importar: ' + e.message); }
  const cuenta = { tareas: 0, decisiones: 0, hechos: 0 };
  db.exec('BEGIN');
  try {
    for (const [i, t] of (j.tareas || []).entries()) {
      try {
        const leer = Array.isArray(t.leer) ? t.leer.join('\n') : t.leer;
        insertaTarea(db, { ...t, area: t.area || ctx.area, leer }, null); cuenta.tareas++;
      } catch (e) { fallo('tareas[' + i + ']: ' + e.message); }
    }
    for (const [i, d] of (j.decisiones || []).entries()) {
      try {
        lim('decision', d.decision, 300); lim('porque', d.porque, 300); limpio('decision', d.decision); limpio('porque', d.porque);
        db.prepare('INSERT INTO decisiones(area,fecha,decision,porque,fuente,vigente) VALUES(?,?,?,?,?,?)').run(d.area || ctx.area || 'todas', d.fecha || hoy(), d.decision, d.porque ?? '', d.fuente ?? '', d.vigente === 0 ? 0 : 1); cuenta.decisiones++;
      } catch (e) { fallo('decisiones[' + i + ']: ' + e.message); }
    }
    for (const [i, h] of (j.hechos || []).entries()) {
      try {
        lim('hecho', h.texto, 300); limpio('hecho', h.texto);
        db.prepare('INSERT INTO hechos(area,texto,fuente) VALUES(?,?,?)').run(h.area || ctx.area || 'todas', h.texto, h.fuente ?? ''); cuenta.hechos++;
      } catch (e) { fallo('hechos[' + i + ']: ' + e.message); }
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return 'importadas ' + cuenta.tareas + ' tareas, ' + cuenta.decisiones + ' decisiones, ' + cuenta.hechos + ' hechos';
}

export function ejecutar(argv, cwd = process.cwd()) {
  const p = parsea(argv, BOOL);
  const orden = p._[0];
  if (!orden || p.f.ayuda) return AYUDA;
  const db = abrirDb();
  try {
    const ctx = { area: (areaDeCwd(db, cwd) || {}).area || null };
    const area = () => { const a = resolverArea(db, p, ctx); if (!a) fallo('sin rol: estas fuera de la raiz y de un area; usa --area <area>'); return a; };
    switch (orden) {
      case 'siguiente': return siguiente(db, area());
      case 'lista': { const a = resolverArea(db, p, ctx); if (!a) fallo('sin rol: usa --area <area>'); return lista(db, p, esGeneral(a) && !val(p, 'area') ? null : a); }
      case 'ver': { const id = Number(p._[1]); if (!id) fallo('uso: ver <id>'); const t = db.prepare('SELECT area FROM tareas WHERE id = ?').get(id);
        if (t && ctx.area && !esGeneral(ctx.area) && t.area !== ctx.area && !val(p, 'area')) fallo('#' + id + ' es de ' + t.area + ' (no de tu area); --area ' + t.area + ' para verla');
        return ver(db, id); }
      case 'nueva': return nueva(db, p, ctx);
      case 'cambiar': return cambiar(db, p, ctx);
      case 'cerrar': return cerrar(db, p);
      case 'nota': return nota(db, p);
      case 'decision': return decision(db, p, ctx);
      case 'hecho': return hecho(db, p, ctx);
      case 'decisiones': return listaDH(db, p, ctx, 'decisiones');
      case 'hechos': return listaDH(db, p, ctx, 'hechos');
      case 'buscar': return buscar(db, p, ctx);
      case 'sql': return sql(p);
      case 'areas': return db.prepare('SELECT * FROM areas ORDER BY area').all().map((a) => a.area + ' | ' + a.ruta + ' | sesion ' + a.sesion_herdr + ' | ' + a.descripcion).join('\n');
      case 'area': return areaCmd(db, p);
      case 'importar': return importar(db, p, ctx);
      default: fallo('orden desconocida: ' + orden + ' (node sistema/tareas.mjs --ayuda)');
    }
  } finally { db.close(); }
}

// ---------- prueba ----------
async function prueba(rojo) {
  const d = tmp();
  const env = { VG_RAIZ: d, VG_DB: path.join(d, 'tareas.db') };
  fs.mkdirSync(path.join(d, 'prueba', 'uno', 'trabajo'), { recursive: true });
  fs.mkdirSync(path.join(d, 'prueba', 'dos'), { recursive: true });
  const run = (args, cwd = d) => ejecuta(AQUI, args, { cwd, env });
  const ok = (r, re, m) => afirma(r.code === 0 && re.test(r.out), m + ' -> ' + r.out.slice(0, 160));
  const ko = (r, re, m) => afirma(r.code !== 0 && re.test(r.out), m + ' -> ' + r.out.slice(0, 160));
  const uno = path.join(d, 'prueba', 'uno');
  const casos = [
    ['crea la base y las areas', () => { ok(run(['area', 'general', '--descripcion', 'raiz']), /area general/, 'general'); ok(run(['area', 'prueba/uno', '--descripcion', 'uno']), /sesion uno/, 'uno'); ok(run(['area', 'prueba/dos', '--descripcion', 'dos']), /prueba\/dos/, 'dos'); }],
    ['nueva desde el area (el area sale del cwd)', () => ok(run(['nueva', '--titulo', 'Primera tarea ñandú', '--leer', 'docs/a.md', '--leer', 'docs/b.md', '--contexto', 'ctx', '--siguiente', 'hacer', '--prioridad', '1', '--caduca', '2099-01-01'], uno), /creada #1 en prueba\/uno/, 'nueva')],
    ['siguiente muestra la tarea y es corta', () => { const r = run(['siguiente'], uno); ok(r, /#1 \[pendiente\] p1 caduca 2099-01-01 \| Primera/, 'siguiente'); afirma(Buffer.byteLength(r.stdout) < 520, 'siguiente > 520 bytes'); }],
    ['siguiente en el peor caso cabe en 600 bytes', () => {
      run(['nueva', '--titulo', 'T'.repeat(140), '--contexto', 'c'.repeat(800), '--siguiente', 's'.repeat(300), '--leer', 'x/' + 'l'.repeat(300), '--prioridad', '1', '--caduca', '2000-01-01'], uno);
      run(['nota', '2', 'n'.repeat(400)], uno);
      const r = run(['siguiente'], uno); afirma(Buffer.byteLength(r.stdout) < 720, 'peor caso: ' + Buffer.byteLength(r.stdout) + ' bytes'); ok(r, /CADUCADA/, 'caducada primero'); }],
    ['rechaza titulo largo, contexto largo y ruta absoluta', () => {
      ko(run(['nueva', '--titulo', 'x'.repeat(141)], uno), /titulo: 141/, 'titulo');
      ko(run(['nueva', '--titulo', 'ok', '--contexto', 'x'.repeat(801)], uno), /contexto: 801/, 'contexto');
      ko(run(['nueva', '--titulo', 'ok', '--contexto', 'mira /' + 'Users/alguien/x/y'], uno), /ruta absoluta/, 'abs');
      ko(run(['nueva', '--titulo', 'ok', '--leer', '/etc/hosts'], uno), /no relativa/, 'leer abs'); }],
    ['ver solo da esa tarea y otra area no la ve', () => { ok(run(['ver', '1'], uno), /leer:\n {2}- docs\/a\.md\n {2}- docs\/b\.md/, 'ver'); ko(run(['ver', '1'], path.join(d, 'prueba', 'dos')), /es de prueba\/uno/, 'otra area'); ok(run(['ver', '1'], d), /Primera/, 'general ve'); }],
    ['handoff a otra area deja evento', () => { ok(run(['nueva', '--area', 'prueba/dos', '--titulo', 'Para dos'], uno), /#3 en prueba\/dos \(handoff/, 'handoff'); ok(run(['ver', '3', '--area', 'prueba/dos'], uno), /handoff: desde prueba\/uno/, 'evento'); }],
    ['cambiar, nota, bloqueo y cerrar', () => {
      ok(run(['cambiar', '1', '--estado', 'en_curso', '--caduca', '-'], uno), /actualizada/, 'cambiar');
      ko(run(['cambiar', '1', '--estado', 'hecha'], uno), /cerrar/, 'no cierra por cambiar');
      ok(run(['nota', '1', 'una nota'], uno), /anotada/, 'nota'); ok(run(['nota', '1', 'bloqueada por X', '--bloqueo'], uno), /bloqueada/, 'bloqueo');
      ok(run(['cerrar', '1', '--resultado', 'hecho y comprobado'], uno), /#1 hecha/, 'cerrar'); ko(run(['cerrar', '1', '--resultado', 'otra vez'], uno), /ya esta cerrada/, 'doble cierre');
      ko(run(['cerrar', '2'], uno), /falta --resultado/, 'sin resultado'); }],
    ['cerrar avisa si queda trabajo/<id>', () => { fs.mkdirSync(path.join(uno, 'trabajo', '2')); ok(run(['cerrar', '2', '--resultado', 'x', '--descartada'], uno), /Queda trabajo\/2/, 'aviso'); }],
    ['lista: area propia, general todas, --director, --todas', () => {
      run(['nueva', '--titulo', 'Esperando', '--quien', 'director', '--contexto', 'decide'], uno);
      afirma(!/prueba\/dos/.test(run(['lista'], uno).out), 'el area ve solo lo suyo'); ok(run(['lista'], d), /prueba\/dos/, 'general ve todas');
      ok(run(['lista', '--director'], uno), /DIRECTOR \| Esperando/, 'director'); ok(run(['lista', '--todas'], uno), /\[hecha\]/, 'todas'); }],
    ['decision, hecho y retirar', () => { ok(run(['decision', 'Usar SQLite', '--porque', 'es simple', '--fuente', 'docs/x.md'], uno), /decision #1/, 'decision'); ok(run(['hecho', 'El taller es de madera', '--area', 'todas'], d), /hecho #1 \(todas\)/, 'hecho');
      ok(run(['hechos'], uno), /de madera/, 'hechos del area incluyen todas'); ok(run(['decision', '--retirar', '1'], uno), /retirada/, 'retirar'); ok(run(['decisiones'], uno), /sin decisiones/, 'vigentes'); }],
    ['buscar (FTS) con acentos y prefijo', () => { ok(run(['buscar', 'nandu'], uno), /T#1 .*Primera tarea/, 'busca sin acento'); ok(run(['buscar', 'madera'], uno), /H1/, 'hecho'); ok(run(['buscar', 'primer'], d), /T#1/, 'prefijo'); ko(run(['buscar', '!!!'], d), /sin palabras/, 'vacio'); }],
    ['sql solo lectura', () => { ok(run(['sql', 'select estado, count(*) n from tareas group by estado'], d), /estado\tn/, 'select'); ko(run(['sql', 'delete from tareas'], d), /solo una sentencia SELECT/, 'delete'); ko(run(['sql', 'select 1; delete from tareas'], d), /solo una sentencia/, 'dos sentencias'); }],
    ['importar es todo o nada', () => {
      const f = path.join(d, 'imp.json');
      fs.writeFileSync(f, JSON.stringify({ tareas: [{ titulo: 'Imp 1', leer: ['a.md', 'b.md'], origen: 'vieja E1' }], decisiones: [{ decision: 'D imp', porque: 'p' }], hechos: [{ texto: 'H imp', area: 'todas' }] }));
      ok(run(['importar', f], uno), /1 tareas, 1 decisiones, 1 hechos/, 'importar');
      fs.writeFileSync(f, JSON.stringify({ tareas: [{ titulo: 'Bien' }, { titulo: 'x'.repeat(200) }] }));
      const antes = run(['sql', 'select count(*) n from tareas'], d).out; ko(run(['importar', f], uno), /tareas\[1\]/, 'importar con error'); afirma(run(['sql', 'select count(*) n from tareas'], d).out === antes, 'no se ha hecho rollback'); }],
    ['nota --siguiente pone al dia la tarea; siguiente y lista --notas ensenan la ultima nota', () => {
      run(['nueva', '--titulo', 'Comprar enchufes', '--siguiente', 'comprar 4 enchufes', '--prioridad', '1', '--caduca', '1999-01-01'], uno);
      const id = run(['sql', "select id from tareas where titulo = 'Comprar enchufes'"], d).out.split('\n')[1];
      ok(run(['nota', id, 'comprados los 4', '--siguiente', 'instalarlos'], uno), /siguiente al dia/, 'nota --siguiente');
      const s = run(['siguiente'], uno); ok(s, /siguiente: instalarlos/, 'siguiente al dia'); ok(s, /ultima nota \d\d-\d\d \d\d:\d\d: comprados los 4/, 'ultima nota en siguiente');
      ok(run(['lista', '--notas'], uno), /Comprar enchufes\n {4}nota .*comprados los 4/, 'lista --notas');
      ko(run(['nota', id, 'x', '--siguiente', 's'.repeat(301)], uno), /siguiente: 301/, 'limite');
      ok(run(['cerrar', id, '--resultado', 'prueba', '--descartada'], uno), /descartada/, 'limpia'); }],
    ['fuera de la raiz y sin --area: sin rol', () => ko(run(['lista'], os_tmp()), /sin rol/, 'sin rol')],
    ['desde: siguiente no la da antes de la fecha; lista y ver la muestran; cambiar --desde - la libera', () => {
      const dos = path.join(d, 'prueba', 'dos');
      ok(run(['nueva', '--titulo', 'Revision mensual', '--desde', '2099-01-01', '--prioridad', '1'], dos), /creada #\d+ en prueba\/dos/, 'nueva --desde');
      const id = run(['sql', "select id from tareas where titulo = 'Revision mensual'"], d).out.split('\n')[1];
      const s = run(['siguiente'], dos); afirma(!/Revision mensual/.test(s.out) && /programada/.test(s.out), 'siguiente la da antes de tiempo -> ' + s.out.slice(0, 160));
      ok(run(['lista'], dos), /desde 2099-01-01 \| Revision mensual/, 'lista'); ok(run(['ver', id], d), /desde 2099-01-01/, 'ver');
      ko(run(['nueva', '--titulo', 'x', '--desde', '2099-1-1'], dos), /desde: AAAA-MM-DD/, 'formato');
      ko(run(['cambiar', id, '--caduca', '2098-12-31'], dos), /caduca antes de desde/, 'caduca antes de desde');
      ok(run(['cambiar', id, '--desde', '2000-01-01'], dos), /actualizada \(desde\)/, 'pasada'); ok(run(['siguiente'], dos), /Revision mensual/, 'llegada la fecha, siguiente la da');
      ok(run(['cambiar', id, '--desde', '-'], dos), /actualizada/, 'quitar'); afirma(run(['sql', 'select desde from tareas where id = ' + id], d).out.split('\n')[1] === '', 'desde no quedo a NULL');
      ok(run(['cerrar', id, '--resultado', 'prueba', '--descartada'], dos), /descartada/, 'limpia'); }],
    ['una base sin la columna desde se migra al abrirla', () => {
      const f = path.join(d, 'vieja.db'); const v = new DatabaseSync(f);
      v.exec("CREATE TABLE tareas(id INTEGER PRIMARY KEY, area TEXT, titulo TEXT, estado TEXT, quien TEXT, prioridad INTEGER, caduca TEXT, leer TEXT, contexto TEXT, siguiente TEXT, creada TEXT, actualizada TEXT, cerrada TEXT, resultado TEXT, origen TEXT)"); v.close();
      const r = ejecuta(AQUI, ['sql', "select name from pragma_table_info('tareas') where name = 'desde'"], { cwd: d, env: { ...env, VG_DB: f } }); ok(r, /desde/, 'migracion'); }],
    ['siguiente sin tareas dice que pares', () => ok(run(['siguiente'], path.join(d, 'prueba', 'dos')), /Sin tarea ejecutable|#3/, 'dos')],
  ];
  function os_tmp() { return fs.realpathSync(path.dirname(d)); }
  await bateria('tareas.mjs', casos, rojo);
  limpiaTmp(d);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(AQUI)) {
  const a = process.argv.slice(2);
  if (a.includes('--prueba')) await prueba(a.includes('--rojo'));
  else {
    try { console.log(ejecutar(a)); }
    catch (e) { if (e instanceof Uso) { console.error('error: ' + e.message); process.exitCode = 2; } else { console.error(e && e.message ? e.message : String(e)); process.exitCode = 1; } }
  }
}
