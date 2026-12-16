import { expect, mock, test } from 'claude-code/testing'
import { AVISO_BINARIO, desarma } from '../hooks/cuerpo.js'
import { register } from '../hooks/register.js'

// Solo datos ficticios: el DNI de dni(31415926) de sistema/seudonimo/comun.mjs, calculado aqui con la misma letra de control.
const DNI = '31415926' + 'TRWAGMYFPDXBNJZSQVHLCKE'[31415926 % 23]
const MARCA = '[DNI-1]'
const RETENIDO = '[retenido: el filtro de privacidad ha fallado]'

// Stub de $.process.run que hace de lote.mjs: sustituye el DNI ficticio en cada cadena del valor.
function sustituye(x: unknown, cuenta: { n: number }): unknown {
  if (typeof x === 'string') {
    if (!x.includes(DNI)) return x
    cuenta.n++
    return x.split(DNI).join(MARCA)
  }
  if (Array.isArray(x)) return x.map((y) => sustituye(y, cuenta))
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, sustituye(y, cuenta)]))
  return x
}

function lote(stdin: string) {
  const cuenta = { n: 0 }
  const valor = sustituye(JSON.parse(stdin), cuenta)
  return { exitCode: 0, stdout: JSON.stringify({ valor, cambiado: cuenta.n }), stderr: '' }
}

test('un prompt con DNI ficticio sale con marcador', async ($, on) => {
  mock.env(on, {})
  on('process.run', ($, e) => ({ value: lote(e.init.stdin) }))
  on('prompt.submit', ($, e) => ({ text: e.text }))
  const r = await $.prompt.submit({ text: 'Mi DNI es ' + DNI })
  expect(r.text).toBe('Mi DNI es ' + MARCA)
})

test('motor roto: el prompt se descarta con drop', async ($, on) => {
  mock.env(on, { VG_MOD_ROMPER: '1' })
  on('process.run', ($, e) => ({ value: lote(e.init.stdin) }))
  on('prompt.submit', ($, e) => ({ text: e.text }))
  const r = await $.prompt.submit({ text: 'Mi DNI es ' + DNI })
  expect(r.drop).toContain('filtro de privacidad')
  expect(r.text).toBeUndefined()
})

test('el resultado de tool.call se reescribe', async ($, on) => {
  mock.env(on, {})
  on('process.run', ($, e) => ({ value: lote(e.init.stdin) }))
  on('tool.call', () => ({ result: { stdout: 'DNI ' + DNI, stderr: '', interrupted: false } }))
  const r = await $.tool.call({ tool: 'Bash', command: 'cat a.txt' })
  expect(r.result.stdout).toBe('DNI ' + MARCA)
  expect(JSON.stringify(r)).not.toContain(DNI)
})

test('motor roto en tool.call: deny', async ($, on) => {
  mock.env(on, { VG_MOD_ROMPER: '1' })
  on('process.run', ($, e) => ({ value: lote(e.init.stdin) }))
  on('tool.call', () => ({ result: { stdout: 'DNI ' + DNI, stderr: '', interrupted: false } }))
  const r = await $.tool.call({ tool: 'Bash', command: 'cat a.txt' })
  expect(r.deny).toContain('filtro de privacidad')
  expect(JSON.stringify(r)).not.toContain(DNI)
})

test('una fila de session.append se reescribe', async ($, on) => {
  mock.env(on, {})
  on('process.run', ($, e) => ({ value: lote(e.init.stdin) }))
  const s = mock.session(on)
  await $.session.append({
    message: { type: 'user', role: 'user', content: [{ type: 'text', text: 'DNI ' + DNI }] },
    door: 'prompt',
    origin: { kind: 'composer' },
    uuid: 'fila-1',
  })
  const filas = s.appended()
  expect(filas).toHaveLength(1)
  expect(filas[0].message.content[0].text).toBe('DNI ' + MARCA)
})

test('un hook que lanza una excepcion acaba en .catch', async ($, on) => {
  mock.env(on, {})
  // El adaptador devuelve algo que no es JSON: seudo lanza y el .catch de session.append retiene el texto.
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'no es json', stderr: '' } }))
  const s = mock.session(on)
  await $.session.append({
    message: { type: 'user', role: 'user', content: [{ type: 'text', text: 'DNI ' + DNI }] },
    door: 'prompt',
    origin: { kind: 'composer' },
    uuid: 'fila-2',
  })
  const filas = s.appended()
  expect(filas).toHaveLength(1)
  expect(filas[0].message.content[0].text).toBe(RETENIDO)
})

// El $ de los tests no tiene http (no se puede disparar http.fetch): se llama al hook y a su .catch tal como los registra register().
function hooksDe() {
  const h: Record<string, { hook: any; falla: any }> = {}
  register(((evento: string, hook: any) => {
    h[evento] = { hook, falla: null }
    return { catch: (f: any) => { h[evento].falla = f } }
  }) as any)
  return h
}

function dolarFalso(env: Record<string, string>) {
  return {
    env: { get: async (k: string) => env[k] },
    ui: { log: () => undefined },
    fs: { write: async () => undefined },
    plugin: { root: '/mod' },
    process: { run: async (argv: string[], init: { stdin: string }) => lote(init.stdin) },
  }
}

test('http.fetch: una peticion a /v1/messages tras una pasarela y de otro origen se filtra', async () => {
  const { hook } = hooksDe()['http.fetch']
  const vistos: string[] = []
  const next = Object.assign(async (e: any) => { vistos.push(e.init.body); return { value: {} } }, { origin: { plugin: 'otro-plugin' }, called: false })
  const cuerpo = JSON.stringify({ model: 'claude-test', messages: [{ role: 'user', content: 'Mi DNI es ' + DNI }] })
  await hook(dolarFalso({ VG_MOD_PRUEBA: '1' }), { url: 'https://pasarela.example/prefijo/v1/messages?beta=true', init: { method: 'POST', body: cuerpo } }, next)
  expect(vistos).toHaveLength(1)
  expect(vistos[0]).toContain(MARCA)
  expect(vistos[0]).not.toContain(DNI)
})

test('filtro roto solo en http.fetch: el hook lanza y su .catch deniega la peticion', async () => {
  const { hook, falla } = hooksDe()['http.fetch']
  const $f = dolarFalso({ VG_MOD_PRUEBA: '1', VG_MOD_ROMPER: 'http.fetch' })
  const vistos: string[] = []
  const next = Object.assign(async (e: any) => { vistos.push(e.init.body); return { value: {} } }, { origin: { plugin: 'engine' }, called: false })
  const e = { url: 'https://api.anthropic.com/v1/messages', init: { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'DNI ' + DNI }] }) } }
  let lanzado = false
  try { await hook($f, e, next) } catch { lanzado = true }
  expect(lanzado).toBe(true)
  const r = await falla($f, e, Object.assign(next, { error: { kind: 'throw' } }))
  expect(r.deny).toContain('filtro de privacidad')
  expect(vistos).toHaveLength(0)
})

test('VG_MOD_ROMPER sin VG_MOD_PRUEBA=1 se ignora en prompt.submit', async ($, on) => {
  mock.env(on, { VG_MOD_ROMPER: 'prompt.submit' })
  on('process.run', ($, e) => ({ value: lote(e.init.stdin) }))
  on('ui.log', () => ({ value: undefined }))
  on('prompt.submit', ($, e) => ({ text: e.text }))
  const r = await $.prompt.submit({ text: 'Mi DNI es ' + DNI })
  expect(r.text).toBe('Mi DNI es ' + MARCA)
})

// cuerpo.js (T4): funciones puras sobre el cuerpo de la API de Mensajes, sin el kit.
const PNG = 'iVBORw0KGgo' + 'QUJD'.repeat(50)
const marca = (t: string) => t.split(DNI).join(MARCA)

function cuerpoPrueba() {
  return {
    model: 'claude-test',
    system: [{ type: 'text', text: 'Sistema con ' + DNI, cache_control: { type: 'ephemeral' } }],
    messages: [
      { role: 'user', content: 'Mi DNI es ' + DNI },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'Pienso en ' + DNI, signature: 'firma-' + DNI },
          { type: 'redacted_thinking', data: 'opaco-' + DNI },
          { type: 'text', text: 'Leo el fichero de ' + DNI },
          { type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: 'a-' + DNI + '.txt' } },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'tu1', content: 'DNI ' + DNI },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG }, cache_control: { type: 'ephemeral' } },
          { type: 'text', text: 'y otra vez ' + DNI },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'tu2', content: [{ type: 'text', text: 'pdf ' + DNI }, { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: PNG } }] },
        ],
      },
    ],
  }
}

test('cuerpo.js: los bloques de texto se reescriben', async () => {
  const d = desarma(JSON.stringify(cuerpoPrueba()))
  expect(d.textos).toHaveLength(6)
  const j = JSON.parse(d.rearma(d.textos.map(marca)))
  expect(j.system[0].text).toBe('Sistema con ' + MARCA)
  expect(j.system[0].cache_control).toEqual({ type: 'ephemeral' })
  expect(j.messages[0].content).toBe('Mi DNI es ' + MARCA)
  expect(j.messages[1].content[2].text).toBe('Leo el fichero de ' + MARCA)
  expect(j.messages[2].content[0].content).toBe('DNI ' + MARCA)
  expect(j.messages[2].content[2].text).toBe('y otra vez ' + MARCA)
  expect(j.messages[3].content[0].content[0].text).toBe('pdf ' + MARCA)
})

test('cuerpo.js: thinking, redacted_thinking, tool_use y signature quedan intactos', async () => {
  const c = cuerpoPrueba()
  const d = desarma(JSON.stringify(c))
  for (const t of d.textos) expect(t.includes('Pienso') || t.includes('opaco') || t.includes('firma') || t.includes('a-')).toBe(false)
  const j = JSON.parse(d.rearma(d.textos.map(marca)))
  expect(j.messages[1].content[0]).toEqual(c.messages[1].content[0])
  expect(j.messages[1].content[1]).toEqual(c.messages[1].content[1])
  expect(j.messages[1].content[3]).toEqual(c.messages[1].content[3])
})

test('cuerpo.js: imagen y document base64 segun D2 (dejar y retener)', async () => {
  const c = cuerpoPrueba()
  const deja = desarma(JSON.stringify(c))
  expect(deja.binarios).toBe(2)
  expect(deja.retenidos).toBe(0)
  const jd = JSON.parse(deja.rearma(deja.textos))
  expect(jd.messages[2].content[1]).toEqual(c.messages[2].content[1])
  expect(jd.messages[3].content[0].content[1]).toEqual(c.messages[3].content[0].content[1])
  const ret = desarma(JSON.stringify(c), { binarios: 'retener' })
  expect(ret.binarios).toBe(2)
  expect(ret.retenidos).toBe(2)
  const s = ret.rearma(ret.textos)
  expect(s).not.toContain(PNG)
  const jr = JSON.parse(s)
  expect(jr.messages[2].content[1]).toEqual({ type: 'text', text: AVISO_BINARIO, cache_control: { type: 'ephemeral' } })
  expect(jr.messages[3].content[0].content[1]).toEqual({ type: 'text', text: AVISO_BINARIO })
})

test('cuerpo.js: un cuerpo invalido lanza error', async () => {
  expect(() => desarma('no es json')).toThrow()
  expect(() => desarma(JSON.stringify({ model: 'x' }))).toThrow()
  expect(() => desarma(JSON.stringify({ messages: [{ role: 'user', content: 3 }] }))).toThrow()
  expect(() => desarma(JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'text' }] }] }))).toThrow()
  const d = desarma(JSON.stringify({ messages: [{ role: 'user', content: 'hola' }] }))
  expect(() => d.rearma([])).toThrow()
})
