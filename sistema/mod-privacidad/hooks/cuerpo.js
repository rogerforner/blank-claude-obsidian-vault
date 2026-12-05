// cuerpo.js: funciones puras (sin $) sobre el cuerpo de una peticion a la API de Mensajes.
// Saca los textos que hay que filtrar (system, bloques text de messages[].content y el content de tool_result)
// y los vuelve a poner. No toca thinking, redacted_thinking (llevan firma), tool_use ni signature.
// Binarios (D2): imagen y document en base64 se dejan (dejar) o se cambian por un texto de aviso (retener).

export const AVISO_BINARIO = '[retenido: imagen o documento binario; el filtro de privacidad no puede leerlo]'

function esObjeto(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x)
}

function esBinario(b) {
  return esObjeto(b) && (b.type === 'image' || b.type === 'document') && esObjeto(b.source) && b.source.type === 'base64'
}

function aviso(b) {
  const n = { type: 'text', text: AVISO_BINARIO }
  if (b.cache_control !== undefined) n.cache_control = b.cache_control
  return n
}

// Recorre una lista de bloques: apunta los text, trata los binarios segun el modo y, si se pide, entra en tool_result.
function bloques(lista, huecos, cuenta, retener, dentroDeResultado) {
  for (let i = 0; i < lista.length; i++) {
    const b = lista[i]
    if (!esObjeto(b)) throw new Error('bloque que no es un objeto')
    if (esBinario(b)) {
      cuenta.binarios++
      if (retener) {
        lista[i] = aviso(b)
        cuenta.retenidos++
      }
      continue
    }
    if (b.type === 'text') {
      if (typeof b.text !== 'string') throw new Error('bloque text sin texto')
      huecos.push([b, 'text'])
    } else if (b.type === 'tool_result' && !dentroDeResultado) {
      if (typeof b.content === 'string') huecos.push([b, 'content'])
      else if (Array.isArray(b.content)) bloques(b.content, huecos, cuenta, retener, true)
      else if (b.content !== undefined) throw new Error('tool_result con un content que no es texto ni lista')
    }
    // thinking, redacted_thinking, tool_use y el resto: intactos.
  }
}

// Recibe el cuerpo (texto JSON). Devuelve { textos, rearma(nuevos), binarios, retenidos }.
// rearma recibe los textos filtrados, en el mismo orden, y devuelve el cuerpo nuevo como texto JSON.
// Un cuerpo que no tiene la forma de la API de Mensajes lanza un error.
export function desarma(cuerpo, opciones) {
  const retener = !!(opciones && opciones.binarios === 'retener')
  if (typeof cuerpo !== 'string') throw new Error('el cuerpo no es texto')
  let j
  try { j = JSON.parse(cuerpo) } catch { throw new Error('el cuerpo no es JSON') }
  if (!esObjeto(j)) throw new Error('el cuerpo no es un objeto')
  if (!Array.isArray(j.messages)) throw new Error('el cuerpo no tiene messages')
  const huecos = []
  const cuenta = { binarios: 0, retenidos: 0 }
  if (typeof j.system === 'string') huecos.push([j, 'system'])
  else if (Array.isArray(j.system)) bloques(j.system, huecos, cuenta, false, true)
  else if (j.system !== undefined) throw new Error('system no es texto ni lista')
  for (const m of j.messages) {
    if (!esObjeto(m)) throw new Error('mensaje que no es un objeto')
    if (typeof m.content === 'string') huecos.push([m, 'content'])
    else if (Array.isArray(m.content)) bloques(m.content, huecos, cuenta, retener, false)
    else throw new Error('mensaje con un content que no es texto ni lista')
  }
  const textos = huecos.map(([o, k]) => o[k])
  function rearma(nuevos) {
    if (!Array.isArray(nuevos) || nuevos.length !== huecos.length) throw new Error('rearma: numero de textos distinto')
    huecos.forEach(([o, k], i) => {
      if (typeof nuevos[i] !== 'string') throw new Error('rearma: un texto no es una cadena')
      o[k] = nuevos[i]
    })
    return JSON.stringify(j)
  }
  return { textos, rearma, binarios: cuenta.binarios, retenidos: cuenta.retenidos }
}

// Cuantos de los canarios aparecen en el cuerpo (tal cual o escapados como en JSON).
export function cuentaCanarios(cuerpo, canarios) {
  if (typeof cuerpo !== 'string') return 0
  let n = 0
  for (const c of canarios) {
    if (!c) continue
    if (cuerpo.includes(c) || cuerpo.includes(JSON.stringify(c).slice(1, -1))) n++
  }
  return n
}
