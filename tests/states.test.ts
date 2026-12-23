import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import designBridge from '../design-bridge/server/plugin'
import { parseStates, validateState, saveState, deleteState, serializeStates, STATES_FILE } from '../design-bridge/server/states'

const FILE = 'src/components/AppButton.vue'
const disabled = { name: 'Deshabilitado', props: { intent: 'primary', loading: true }, slot: 'Entrar' }

describe('validateState', () => {
  it('acepta un estado correcto y recorta el nombre', () => {
    expect(validateState({ ...disabled, name: '  Deshabilitado  ' })).toEqual(disabled)
  })

  it('acepta un número finito', () => {
    expect(validateState({ name: 'a', props: { price: 9.9 } }).props).toEqual({ price: 9.9 })
  })

  it('acepta datos de modelos: objetos, listas, anidados y null', () => {
    const props = { item: { name: 'Press', sets: [{ id: 'a', done: false }], note: null }, weeks: [[{ day: 1 }]] }
    expect(validateState({ name: 'a', props }).props).toEqual(props)
  })

  it('acepta una prop con un valor null', () => {
    expect(validateState({ name: 'a', props: { last: null } }).props).toEqual({ last: null })
  })

  it('el slot es opcional y no se guarda vacío', () => {
    expect(validateState({ name: 'a', props: {}, slot: '' })).toEqual({ name: 'a', props: {} })
  })

  it.each([
    ['sin nombre', { name: '  ', props: {} }, /nombre/],
    ['nombre muy largo', { name: 'x'.repeat(61), props: {} }, /60/],
    ['props que no es un objeto', { name: 'a', props: [] }, /objeto/],
    ['prop con un número que no es finito', { name: 'a', props: { n: NaN } }, /«n»/],
    ['prop con Infinity', { name: 'a', props: { n: Infinity } }, /«n»/],
    ['prop con un número no finito dentro de un objeto', { name: 'a', props: { o: { n: NaN } } }, /«o»/],
    ['prop con un número no finito dentro de una lista', { name: 'a', props: { l: [1, Infinity] } }, /«l»/],
    ['prop demasiado honda', { name: 'a', props: { o: JSON.parse('{"a":'.repeat(10) + '1' + '}'.repeat(10)) } }, /«o»/],
    ['prop que no es un objeto plano (una fecha)', { name: 'a', props: { d: new Date() } }, /«d»/],
    ['props demasiado grandes', { name: 'a', props: { big: 'x'.repeat(50_001) } }, /demasiado/],
    ['slot que no es texto', { name: 'a', props: {}, slot: 5 }, /slot/],
    ['slot muy largo', { name: 'a', props: {}, slot: 'x'.repeat(501) }, /500/],
    ['null', null, /inválido/],
  ])('rechaza: %s', (_t, input, msg) => {
    expect(() => validateState(input)).toThrow(msg)
  })
})

describe('parseStates', () => {
  it('un fichero que no existe es un conjunto vacío', () => {
    expect(parseStates(null)).toEqual({})
    expect(parseStates('  \n')).toEqual({})
  })

  it('lee los estados por fichero', () => {
    expect(parseStates(JSON.stringify({ [FILE]: [disabled] }))).toEqual({ [FILE]: [disabled] })
  })

  it('un JSON corrupto falla en vez de devolver vacío: así no se pisa lo que haya', () => {
    expect(() => parseStates('{ roto')).toThrow(/no es un JSON válido/)
  })

  it('un JSON que no es un objeto falla', () => {
    expect(() => parseStates('[]')).toThrow(/objeto/)
    expect(() => parseStates('3')).toThrow(/objeto/)
  })

  it('una entrada rota no tumba las demás', () => {
    const r = parseStates(JSON.stringify({ [FILE]: [disabled, { name: '', props: {} }, 7] }))
    expect(r[FILE]).toEqual([disabled])
  })
})

describe('saveState / deleteState', () => {
  it('añade un estado nuevo al final', () => {
    const a = saveState({}, FILE, disabled)
    const b = saveState(a, FILE, { name: 'Otro', props: {} })
    expect(b[FILE].map((s) => s.name)).toEqual(['Deshabilitado', 'Otro'])
  })

  it('guardar con un nombre existente lo sustituye en su sitio', () => {
    const a = saveState(saveState({}, FILE, disabled), FILE, { name: 'Otro', props: {} })
    const b = saveState(a, FILE, { name: 'Deshabilitado', props: { loading: false } })
    expect(b[FILE].map((s) => s.name)).toEqual(['Deshabilitado', 'Otro'])
    expect(b[FILE][0].props).toEqual({ loading: false })
  })

  it('no modifica el objeto original', () => {
    const a = saveState({}, FILE, disabled)
    saveState(a, FILE, { name: 'Otro', props: {} })
    expect(a[FILE]).toHaveLength(1)
  })

  it('borra un estado y, si el fichero se queda sin ninguno, lo quita', () => {
    const a = saveState(saveState({}, FILE, disabled), 'src/B.vue', { name: 'x', props: {} })
    const b = deleteState(a, FILE, 'Deshabilitado')
    expect(b).toEqual({ 'src/B.vue': [{ name: 'x', props: {} }] })
  })

  it('borrar uno que no existe no cambia nada', () => {
    const a = saveState({}, FILE, disabled)
    expect(deleteState(a, FILE, 'nada')).toEqual(a)
  })
})

describe('serializeStates', () => {
  it('ordena los ficheros, sangra con 2 espacios y acaba en salto de línea', () => {
    const text = serializeStates({ 'src/b.vue': [{ name: 'b', props: {} }], 'src/a.vue': [{ name: 'a', props: {} }] })
    expect(text.endsWith('\n')).toBe(true)
    expect(Object.keys(JSON.parse(text))).toEqual(['src/a.vue', 'src/b.vue'])
    expect(text).toContain('\n  "src/a.vue"')
  })

  it('lo que se escribe se vuelve a leer igual', () => {
    const all = saveState({}, FILE, disabled)
    expect(parseStates(serializeStates(all))).toEqual(all)
  })
})

describe('endpoints /__dsb/states, /state y /state-delete', () => {
  let root: string
  const statesPath = () => path.join(root, STATES_FILE)

  const setup = () => {
    const plugin = designBridge({ include: ['src/'], themeFile: 'src/style.css' }) as any
    plugin.configResolved({ root, command: 'serve' })
    let middleware: (req: any, res: any) => void
    plugin.configureServer({ middlewares: { use: (p: string, fn: typeof middleware) => { if (p === '/__dsb') middleware = fn } } })
    return (method: string, url: string, body?: unknown) =>
      new Promise<{ status: number; json: any }>((resolve) => {
        const req: any = new EventEmitter()
        req.method = method
        req.url = url
        req.headers = {}
        const res: any = { statusCode: 200, setHeader() {}, end: (s: string) => resolve({ status: res.statusCode, json: JSON.parse(s) }) }
        middleware(req, res)
        setImmediate(() => {
          if (body !== undefined) req.emit('data', JSON.stringify(body))
          req.emit('end')
        })
      })
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-states-'))
    fs.mkdirSync(path.join(root, 'src/components'), { recursive: true })
  })
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  it('sin fichero de estados, devuelve un objeto vacío y no lo crea', async () => {
    const r = await setup()('GET', '/states')
    expect(r.json).toEqual({ states: {} })
    expect(fs.existsSync(statesPath())).toBe(false)
  })

  it('guarda un estado: crea la carpeta y el JSON legible', async () => {
    const call = setup()
    const r = await call('POST', '/state', { file: FILE, state: disabled })
    expect(r.status).toBe(200)
    expect(r.json).toEqual({ ok: true, states: [disabled] })
    const text = fs.readFileSync(statesPath(), 'utf8')
    expect(JSON.parse(text)).toEqual({ [FILE]: [disabled] })
    expect(text.endsWith('\n')).toBe(true)
    expect((await call('GET', '/states')).json.states[FILE]).toEqual([disabled])
  })

  it('guardar con el mismo nombre lo actualiza, no lo duplica', async () => {
    const call = setup()
    await call('POST', '/state', { file: FILE, state: disabled })
    const r = await call('POST', '/state', { file: FILE, state: { ...disabled, slot: 'Otro texto' } })
    expect(r.json.states).toHaveLength(1)
    expect(r.json.states[0].slot).toBe('Otro texto')
  })

  it('borra un estado', async () => {
    const call = setup()
    await call('POST', '/state', { file: FILE, state: disabled })
    const r = await call('POST', '/state-delete', { file: FILE, name: 'Deshabilitado' })
    expect(r.json).toEqual({ ok: true, states: [] })
    expect(JSON.parse(fs.readFileSync(statesPath(), 'utf8'))).toEqual({})
  })

  it('rechaza un estado inválido con 400 y no escribe nada', async () => {
    const r = await setup()('POST', '/state', { file: FILE, state: { name: '', props: {} } })
    expect(r.status).toBe(400)
    expect(r.json.ok).toBe(false)
    expect(fs.existsSync(statesPath())).toBe(false)
  })

  it('solo guarda estados de ficheros editables (nada de rutas fuera de include)', async () => {
    const call = setup()
    expect((await call('POST', '/state', { file: '../../etc/passwd.vue', state: disabled })).status).toBe(403)
    expect((await call('POST', '/state', { file: 'package.json', state: disabled })).status).toBe(403)
    expect((await call('POST', '/state-delete', { file: 'otra/Cosa.vue', name: 'x' })).status).toBe(403)
    expect(fs.existsSync(statesPath())).toBe(false)
  })

  it('con el JSON corrupto no lo sobrescribe', async () => {
    fs.mkdirSync(path.dirname(statesPath()), { recursive: true })
    fs.writeFileSync(statesPath(), '{ roto')
    const r = await setup()('POST', '/state', { file: FILE, state: disabled })
    expect(r.status).toBe(500)
    expect(fs.readFileSync(statesPath(), 'utf8')).toBe('{ roto')
  })
})
