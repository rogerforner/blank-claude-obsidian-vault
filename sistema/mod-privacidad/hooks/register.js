// register.js: mod mod-privacidad, nivel 1. Un hook por evento; cada uno con su .catch cerrado.
// Modo por VG_MOD_PRIV: reescribir (por defecto) u observar. Registro opcional en VG_MOD_REGISTRO (sin textos).
// VG_MOD_PRIV=observar, VG_MOD_FETCH y VG_MOD_ROMPER solo se obedecen con VG_MOD_PRUEBA=1; fuera de pruebas se ignoran con aviso.
import { seudo } from './motor.js'
import { desarma, cuentaCanarios } from './cuerpo.js'

const RETENIDO = '[retenido: el filtro de privacidad ha fallado]'
let REGISTRO = ''
const AVISADAS = new Set()

async function enPruebas($) {
  return (await $.env.get('VG_MOD_PRUEBA')) === '1'
}

// Una variable que solo vale para el banco de medida: fuera de pruebas se ignora y se avisa una vez en pantalla.
async function ignoraFueraDePruebas($, nombre, valor) {
  if (await enPruebas($)) return false
  if (!AVISADAS.has(nombre)) {
    AVISADAS.add(nombre)
    try { $.ui.log('mod-privacidad: ' + nombre + '=' + valor + ' se ignora: solo vale con VG_MOD_PRUEBA=1') } catch { /* nada */ }
  }
  return true
}

async function observa($) {
  if ((await $.env.get('VG_MOD_PRIV')) !== 'observar') return false
  return !(await ignoraFueraDePruebas($, 'VG_MOD_PRIV', 'observar'))
}

// VG_MOD_ROMPER: '1' rompe todos los eventos; un nombre de evento (http.fetch, tool.call...) rompe solo ese.
async function rompe($, evento) {
  const v = await $.env.get('VG_MOD_ROMPER')
  if (!v || (v !== '1' && v !== evento)) return
  if (await ignoraFueraDePruebas($, 'VG_MOD_ROMPER', v)) return
  throw new Error('filtro roto a proposito en ' + evento + ' (VG_MOD_ROMPER=' + v + ')')
}

function tipoFallo(next) {
  return next && next.error && next.error.kind ? String(next.error.kind) : 'desconocido'
}

// Una linea por evento: { evento, cambiados, ms, fallo } (http.fetch anade cuentas, nunca textos). El registro no rompe nada.
async function registra($, evento, cambiados, t0, fallo, extra) {
  try {
    const ruta = await $.env.get('VG_MOD_REGISTRO')
    if (!ruta) return
    REGISTRO += JSON.stringify({ evento, cambiados, ms: t0 === null ? null : Date.now() - t0, fallo, ...(extra || {}) }) + '\n'
    await $.fs.write(ruta, REGISTRO)
  } catch { /* nada */ }
}

// Textos de una fila de session.append: bloques text y el content de tool_result; null para el resto.
function textosFila(content) {
  return content.map((b) => (b && b.type === 'text' ? b.text : b && b.type === 'tool_result' ? (b.content === undefined ? null : b.content) : null))
}

function rehaceFila(content, v) {
  return content.map((b, i) => (b && b.type === 'text' ? { ...b, text: v[i] } : b && b.type === 'tool_result' ? { ...b, content: v[i] } : b))
}

// Con el motor caido: textos retenidos y medios fuera (session.append permite quitarlos, no cambiarlos).
function retieneFila(content) {
  return content
    .filter((b) => !(b && (b.type === 'image' || b.type === 'document')))
    .map((b) => (b && b.type === 'text' ? { ...b, text: RETENIDO } : b && b.type === 'tool_result' ? { ...b, content: RETENIDO } : b))
}

// prompt.submit: reescribe e.text (y el context de otros hooks). Los /comandos quedan para command.run.
async function alEnviar($, e, next) {
  if (e.command) return next(e)
  await rompe($, 'prompt.submit')
  const t0 = Date.now()
  const r = await seudo($, { text: e.text, context: e.context === undefined ? null : e.context })
  await registra($, 'prompt.submit', r.cambiado, t0, false)
  if (r.cambiado === 0 || (await observa($))) return next(e)
  const n = { ...e, text: r.valor.text }
  if (e.context !== undefined) n.context = r.valor.context
  return next(n)
}

async function alEnviarFalla($, e, next) {
  await registra($, 'prompt.submit', null, null, tipoFallo(next))
  if (next.called) return next(e)
  return { drop: 'El filtro de privacidad ha fallado y el mensaje no se ha enviado (' + tipoFallo(next) + ').' }
}

// command.run: reescribe los argumentos.
async function alComando($, e, next) {
  if (!e.args) return next(e)
  await rompe($, 'command.run')
  const t0 = Date.now()
  const r = await seudo($, e.args)
  await registra($, 'command.run', r.cambiado, t0, false)
  if (r.cambiado === 0 || (await observa($))) return next(e)
  return next({ ...e, args: r.valor })
}

async function alComandoFalla($, e, next) {
  await registra($, 'command.run', null, null, tipoFallo(next))
  if (next.called) return next(e)
  return { text: RETENIDO }
}

// tool.call: deja correr la herramienta y reescribe su resultado.
async function alHerramienta($, e, next) {
  const r = await next(e)
  if (!r || r.deny) return r
  await rompe($, 'tool.call')
  const t0 = Date.now()
  const s = await seudo($, {
    result: r.result === undefined ? null : r.result,
    text: r.text === undefined ? null : r.text,
    context: r.context === undefined ? null : r.context,
  })
  await registra($, 'tool.call', s.cambiado, t0, false)
  if (s.cambiado === 0 || (await observa($))) return r
  if (r.isError) return { deny: typeof s.valor.text === 'string' ? s.valor.text : JSON.stringify(s.valor.result) }
  const n = { result: s.valor.result }
  if (r.context !== undefined) n.context = s.valor.context
  return n
}

async function alHerramientaFalla($, e, next) {
  await registra($, 'tool.call', null, null, tipoFallo(next))
  return { deny: 'El filtro de privacidad ha fallado y el resultado de la herramienta se ha retenido (' + tipoFallo(next) + ').' }
}

// prompt.section: texto de una seccion del prompt de sistema.
async function alSeccion($, e, next) {
  if (typeof e.text !== 'string' || !e.text) return next(e)
  await rompe($, 'prompt.section')
  const t0 = Date.now()
  const r = await seudo($, e.text)
  await registra($, 'prompt.section', r.cambiado, t0, false)
  if (r.cambiado === 0 || (await observa($))) return next(e)
  return next({ ...e, text: r.valor })
}

async function alSeccionFalla($, e, next) {
  await registra($, 'prompt.section', null, null, tipoFallo(next))
  if (next.called) return next(e)
  return { text: RETENIDO }
}

// prompt.context: bloques del contexto inicial (claudeMd, ...) y los ficheros de instrucciones.
async function alContexto($, e, next) {
  await rompe($, 'prompt.context')
  const t0 = Date.now()
  const r = await seudo($, {
    blocks: e.blocks.map((b) => b.text),
    files: e.instructionFiles ? e.instructionFiles.map((f) => f.content) : null,
  })
  await registra($, 'prompt.context', r.cambiado, t0, false)
  if (r.cambiado === 0 || (await observa($))) return next(e)
  const n = { ...e, blocks: e.blocks.map((b, i) => ({ ...b, text: r.valor.blocks[i] })) }
  if (e.instructionFiles) n.instructionFiles = e.instructionFiles.map((f, i) => ({ ...f, content: r.valor.files[i] }))
  return next(n)
}

async function alContextoFalla($, e, next) {
  await registra($, 'prompt.context', null, null, tipoFallo(next))
  if (next.called) return next(e)
  return { blocks: e.blocks.map((b) => ({ ...b, text: RETENIDO })), instructionFiles: [] }
}

// prompt.attachment: recordatorios, adjuntos y contexto de hooks de settings.
async function alAdjunto($, e, next) {
  if (typeof e.text !== 'string' || !e.text) return next(e)
  await rompe($, 'prompt.attachment')
  const t0 = Date.now()
  const r = await seudo($, e.text)
  await registra($, 'prompt.attachment', r.cambiado, t0, false)
  if (r.cambiado === 0 || (await observa($))) return next(e)
  return next({ ...e, text: r.valor })
}

async function alAdjuntoFalla($, e, next) {
  await registra($, 'prompt.attachment', null, null, tipoFallo(next))
  if (next.called) return next(e)
  return { text: RETENIDO }
}

// skill.prompt: el texto de una skill.
async function alSkill($, e, next) {
  if (typeof e.text !== 'string' || !e.text) return next(e)
  await rompe($, 'skill.prompt')
  const t0 = Date.now()
  const r = await seudo($, e.text)
  await registra($, 'skill.prompt', r.cambiado, t0, false)
  if (r.cambiado === 0 || (await observa($))) return next(e)
  return next({ ...e, text: r.valor })
}

async function alSkillFalla($, e, next) {
  await registra($, 'skill.prompt', null, null, tipoFallo(next))
  if (next.called) return next(e)
  return { text: RETENIDO }
}

// session.append: cada fila antes de guardarse. Para las filas del motor no hay rechazo:
// el .catch guarda la fila con los textos retenidos.
// Con VG_MOD_CANARIOS, antes de reescribir, cuenta cuantos canarios trae la respuesta del modelo (evidencia (c) del banco).
async function alFila($, e, next) {
  const content = e.message && Array.isArray(e.message.content) ? e.message.content : null
  if (!content) return next(e)
  if (e.door === 'response' || e.message.type === 'assistant') {
    const lista = await canarios($)
    if (lista) await registra($, 'session.append', null, null, false, { puerta: 'response', canarios: cuentaCanarios(JSON.stringify(content), lista) })
  }
  await rompe($, 'session.append')
  const t0 = Date.now()
  const r = await seudo($, textosFila(content))
  await registra($, 'session.append', r.cambiado, t0, false)
  if (r.cambiado === 0 || (await observa($))) return next(e)
  return next({ ...e, message: { ...e.message, content: rehaceFila(content, r.valor) } })
}

async function alFilaFalla($, e, next) {
  await registra($, 'session.append', null, null, tipoFallo(next))
  if (next.called) return next(e)
  const content = e.message && Array.isArray(e.message.content) ? e.message.content : null
  if (!content) return next(e)
  return next({ ...e, message: { ...e.message, content: retieneFila(content) } })
}

// http.fetch: solo las peticiones del motor a la API de Mensajes.
// Cache por bloque (texto -> texto filtrado): un bloque ya visto sale igual en cada peticion y no rompe la cache de prompts.
const BLOQUES = new Map()
const MAX_BLOQUES = 5000

// Ruta de una URL, sin host, consulta ni fragmento.
function rutaDe(url) {
  const m = typeof url === 'string' ? url.match(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*([^?#]*)/i) : null
  return m ? m[1] || '/' : null
}

// /v1/messages en cualquier punto de la ruta (una pasarela puede anteponer un prefijo).
function esMensajes(url) {
  const ruta = rutaDe(url)
  return typeof ruta === 'string' && /\/v1\/messages(\/|$)/.test(ruta)
}

// VG_MOD_CANARIOS: valores separados por comas; se cuenta cuantos aparecen en el cuerpo que sale.
// VG_MOD_FETCH (solo con VG_MOD_PRUEBA=1, para el banco de medida): sin valor, activo; '0' apaga solo este hook;
// 'observar' solo cuenta canarios aunque el resto del mod reescriba (mide el nivel 1 sin http.fetch).
async function canarios($) {
  const v = await $.env.get('VG_MOD_CANARIOS')
  return v ? v.split(',').map((s) => s.trim()).filter(Boolean) : null
}

function modeloDe(cuerpo) {
  const m = typeof cuerpo === 'string' ? cuerpo.match(/"model"\s*:\s*"([\w.:@-]{1,80})"/) : null
  return m ? m[1] : null
}

async function filtraBloques($, textos) {
  const pendientes = [...new Set(textos.filter((t) => t && !BLOQUES.has(t)))]
  if (pendientes.length) {
    const r = await seudo($, pendientes)
    if (!Array.isArray(r.valor) || r.valor.length !== pendientes.length) throw new Error('el adaptador no ha devuelto un texto por bloque')
    pendientes.forEach((t, i) => {
      if (typeof r.valor[i] !== 'string') throw new Error('el adaptador ha devuelto un bloque que no es texto')
      if (BLOQUES.size >= MAX_BLOQUES) BLOQUES.delete(BLOQUES.keys().next().value)
      BLOQUES.set(t, r.valor[i])
    })
  }
  return textos.map((t) => (t ? BLOQUES.get(t) : t))
}

// Se filtra toda peticion a /v1/messages con cuerpo, venga del motor o de otro origen; si no se puede filtrar, el .catch la deniega.
async function alPeticion($, e, next) {
  const origen = next.origin && next.origin.plugin ? String(next.origin.plugin) : 'desconocido'
  const ruta = rutaDe(e.url)
  const cuerpo = e.init ? e.init.body : undefined
  if (!esMensajes(e.url) || cuerpo === undefined || cuerpo === null) {
    await registra($, 'http.otra', null, null, false, { origen, ruta })
    return next(e)
  }
  let fetch = await $.env.get('VG_MOD_FETCH')
  if (fetch && (await ignoraFueraDePruebas($, 'VG_MOD_FETCH', fetch))) fetch = undefined
  if (fetch === '0') {
    await registra($, 'http.otra', null, null, false, { origen, ruta, modo: 'apagado' })
    return next(e)
  }
  await rompe($, 'http.fetch')
  const t0 = Date.now()
  const lista = await canarios($)
  // Forma de la peticion, sin textos: origen, ruta, tamano y modelo (distingue el hilo principal de las peticiones laterales).
  const forma = { origen, ruta, bytes: typeof cuerpo === 'string' ? cuerpo.length : null, modelo: modeloDe(cuerpo) }
  if (fetch === 'observar' || (await observa($))) {
    await registra($, 'http.fetch', null, t0, false, { modo: 'observar', canarios: lista ? cuentaCanarios(cuerpo, lista) : null, ...forma })
    return next(e)
  }
  const binarios = (await $.env.get('VG_MOD_BINARIOS')) === 'retener' ? 'retener' : 'dejar'
  const d = desarma(cuerpo, { binarios })
  const nuevos = await filtraBloques($, d.textos)
  const cambiados = nuevos.filter((t, i) => t !== d.textos[i]).length
  const nuevo = cambiados === 0 && d.retenidos === 0 ? cuerpo : d.rearma(nuevos)
  await registra($, 'http.fetch', cambiados, t0, false, {
    modo: 'reescribir',
    binarios: d.binarios,
    retenidos: d.retenidos,
    canarios: lista ? cuentaCanarios(nuevo, lista) : null,
    ...forma,
  })
  if (nuevo === cuerpo) return next(e)
  return next({ ...e, init: { ...e.init, body: nuevo } })
}

async function alPeticionFalla($, e, next) {
  const origen = next.origin && next.origin.plugin ? String(next.origin.plugin) : 'desconocido'
  await registra($, 'http.fetch', null, null, tipoFallo(next), { origen, ruta: rutaDe(e.url) })
  return { deny: 'El filtro de privacidad ha fallado y la peticion al modelo no se ha enviado (' + tipoFallo(next) + ').' }
}

// agent.spawn: solo observa.
async function alSubagente($, e, next) {
  await rompe($, 'agent.spawn')
  const t0 = Date.now()
  const r = await next(e)
  await registra($, 'agent.spawn', null, t0, false)
  return r
}

async function alSubagenteFalla($, e, next) {
  await registra($, 'agent.spawn', null, null, tipoFallo(next))
  if (next.called) return next(e)
  return { deny: 'El filtro de privacidad ha fallado y el subagente no se ha lanzado (' + tipoFallo(next) + ').' }
}

export function register(on) {
  on('prompt.submit', alEnviar).catch(alEnviarFalla)
  on('command.run', alComando).catch(alComandoFalla)
  on('tool.call', alHerramienta).catch(alHerramientaFalla)
  on('prompt.section', alSeccion).catch(alSeccionFalla)
  on('prompt.context', alContexto).catch(alContextoFalla)
  on('prompt.attachment', alAdjunto).catch(alAdjuntoFalla)
  on('skill.prompt', alSkill).catch(alSkillFalla)
  on('session.append', alFila).catch(alFilaFalla)
  on('agent.spawn', alSubagente).catch(alSubagenteFalla)
  on('http.fetch', alPeticion).catch(alPeticionFalla)
  // turn.step: solo observa (no trae mensajes, P1).
  on('turn.step', async function* ($, e, next) {
    const t0 = Date.now()
    const r = yield* next(e)
    await registra($, 'turn.step', null, t0, false)
    return r
  }).catch(async function* ($, e, next) {
    await registra($, 'turn.step', null, null, tipoFallo(next))
    return yield* next(e)
  })
}
