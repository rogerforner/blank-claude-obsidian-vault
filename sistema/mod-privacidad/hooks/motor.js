// motor.js: llama al adaptador sistema/privacidad/lote.mjs (JSON por stdin, JSON por stdout) y guarda una cache por texto.
// Falla cerrado: cualquier problema lanza un error, que el .catch de cada hook convierte en rechazo o en texto retenido.

const CACHE = new Map()
const MAX_CACHE = 500

// Seudonimiza un valor JSON (cadenas, listas, objetos). Devuelve { valor, cambiado }.
export async function seudo($, valor) {
  if ((await $.env.get('VG_MOD_ROMPER')) === '1') throw new Error('motor roto a proposito (VG_MOD_ROMPER=1)')
  const clave = JSON.stringify(valor === undefined ? null : valor)
  const guardado = CACHE.get(clave)
  if (guardado) return guardado
  // Instalado, Claude Code ejecuta una copia del plugin en su cache: el adaptador se busca por el enlace
  // ~/.local/share/vg-ia/lote.mjs -> <vault>/sistema/privacidad/lote.mjs (lo crea sistema/mod-privacidad/instalar.mjs).
  // VG_LOTE lo cambia (pruebas). Sin enlace ni VG_LOTE, la ruta junto al plugin (cargado con --plugin-dir desde el vault).
  const inicio = await $.env.get('HOME')
  const raiz = $.plugin.root
  const lote = (await $.env.get('VG_LOTE')) || (inicio ? inicio + '/.local/share/vg-ia/lote.mjs' : '') || (typeof raiz === 'string' && raiz ? raiz + '/../privacidad/lote.mjs' : '')
  if (!lote) throw new Error('no se encuentra el adaptador lote.mjs')
  const r = await $.process.run(['node', lote], { stdin: clave, timeoutMs: 20000 })
  if (!r || r.exitCode !== 0) throw new Error('el adaptador ha salido con ' + (r ? r.exitCode : 'nada'))
  if (r.isStdoutTruncated) throw new Error('la salida del adaptador viene cortada')
  let j
  try { j = JSON.parse(r.stdout) } catch { throw new Error('la salida del adaptador no es JSON') }
  if (!j || typeof j !== 'object' || !('valor' in j) || typeof j.cambiado !== 'number') throw new Error('la salida del adaptador no tiene la forma esperada')
  if (CACHE.size >= MAX_CACHE) CACHE.delete(CACHE.keys().next().value)
  CACHE.set(clave, j)
  return j
}
