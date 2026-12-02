import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import designBridge from '../design-bridge/server/plugin'
import { FIXTURES_FILE, MAX_BODY, MAX_ENTRIES, mergeFixtures, parseFixtures, serializeFixtures, validateFixture, validateKey } from '../design-bridge/server/fixtures'

const ok = { status: 200, contentType: 'application/json', body: '{"a":1}' }

describe('validateFixture', () => {
  it('acepta una respuesta correcta', () => {
    expect(validateFixture(ok)).toEqual(ok)
  })

  it.each([
    ['null', null, /inválida/],
    ['estado fuera de rango', { ...ok, status: 99 }, /100 y 599/],
    ['estado que no es entero', { ...ok, status: 200.5 }, /entero/],
    ['content-type que no es texto', { ...ok, contentType: 5 }, /content-type/],
    ['content-type larguísimo', { ...ok, contentType: 'x'.repeat(201) }, /content-type/],
    ['cuerpo que no es texto', { ...ok, body: { a: 1 } }, /cuerpo/],
    ['cuerpo demasiado grande', { ...ok, body: 'x'.repeat(MAX_BODY + 1) }, /cuerpo/],
  ])('rechaza: %s', (_t, input, msg) => {
    expect(() => validateFixture(input)).toThrow(msg)
  })

  it('descarta campos extra', () => {
    expect(validateFixture({ ...ok, extra: 'x' })).toEqual(ok)
  })
})

describe('validateKey', () => {
  it('acepta método y ruta', () => {
    expect(validateKey('GET /api/x?a=1')).toBe('GET /api/x?a=1')
    expect(validateKey('POST http://localhost:1337/api/x')).toBe('POST http://localhost:1337/api/x')
  })

  it.each(['/api/x', 'GET', 'get /x', 'FETCH /x', 'GET /x y', 'GET ' + 'a'.repeat(600)])('rechaza %s', (k) => {
    expect(() => validateKey(k)).toThrow(/inválida/)
  })
})

describe('parseFixtures', () => {
  it('sin fichero es vacío', () => {
    expect(parseFixtures(null)).toEqual({})
  })

  it('un JSON corrupto falla en vez de devolver vacío', () => {
    expect(() => parseFixtures('{ roto')).toThrow(/no es un JSON válido/)
  })

  it('un JSON que no es un objeto falla', () => {
    expect(() => parseFixtures('[]')).toThrow(/objeto/)
  })

  it('una entrada rota no tumba las demás', () => {
    const r = parseFixtures(JSON.stringify({ 'GET /a': ok, 'GET /b': { status: 'x' }, 'mal': ok }))
    expect(Object.keys(r)).toEqual(['GET /a'])
  })
})

describe('mergeFixtures', () => {
  it('añade las nuevas y la más reciente de cada petición gana', () => {
    const merged = mergeFixtures({ 'GET /a': ok, 'GET /b': ok }, { 'GET /b': { ...ok, body: 'nuevo' }, 'GET /c': ok })
    expect(Object.keys(merged)).toEqual(['GET /a', 'GET /b', 'GET /c'])
    expect(merged['GET /b'].body).toBe('nuevo')
  })

  it('no modifica lo que ya había', () => {
    const before = { 'GET /a': ok }
    mergeFixtures(before, { 'GET /b': ok })
    expect(Object.keys(before)).toEqual(['GET /a'])
  })

  it('rechaza todo si una entrada es inválida', () => {
    expect(() => mergeFixtures({}, { 'GET /a': ok, 'GET /b': { status: 0 } })).toThrow()
  })

  it('rechaza lo que no es un objeto', () => {
    expect(() => mergeFixtures({}, [])).toThrow(/objeto/)
    expect(() => mergeFixtures({}, undefined)).toThrow(/objeto/)
  })

  it('no deja pasar de MAX_ENTRIES', () => {
    const many = Object.fromEntries(Array.from({ length: MAX_ENTRIES + 1 }, (_, i) => [`GET /x${i}`, ok]))
    expect(() => mergeFixtures({}, many)).toThrow(new RegExp(String(MAX_ENTRIES)))
  })
})

describe('serializeFixtures', () => {
  it('ordena, sangra con 2 espacios y acaba en salto de línea; se vuelve a leer igual', () => {
    const all = { 'GET /b': ok, 'GET /a': ok }
    const text = serializeFixtures(all)
    expect(text.endsWith('\n')).toBe(true)
    expect(Object.keys(JSON.parse(text))).toEqual(['GET /a', 'GET /b'])
    expect(parseFixtures(text)).toEqual(all)
  })
})

describe('endpoints /__dsb/fixtures y /fixtures-clear', () => {
  let root: string
  const file = () => path.join(root, FIXTURES_FILE)

  const setup = () => {
    const plugin = designBridge({ include: ['src/'] }) as any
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
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-fx-'))
  })
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  it('sin grabaciones, GET devuelve un objeto vacío y no crea el fichero', async () => {
    const r = await setup()('GET', '/fixtures')
    expect(r.json).toEqual({ fixtures: {} })
    expect(fs.existsSync(file())).toBe(false)
  })

  it('guarda lo recibido, lo mezcla con lo anterior y lo devuelve en el GET', async () => {
    const call = setup()
    expect((await call('POST', '/fixtures', { entries: { 'GET /a': ok } })).json).toEqual({ ok: true, count: 1 })
    expect((await call('POST', '/fixtures', { entries: { 'GET /b': ok } })).json).toEqual({ ok: true, count: 2 })
    expect(Object.keys((await call('GET', '/fixtures')).json.fixtures)).toEqual(['GET /a', 'GET /b'])
    expect(JSON.parse(fs.readFileSync(file(), 'utf8'))['GET /a']).toEqual(ok)
  })

  it('una respuesta inválida da 400 y no escribe nada', async () => {
    const r = await setup()('POST', '/fixtures', { entries: { 'GET /a': { status: 0, contentType: '', body: '' } } })
    expect(r.status).toBe(400)
    expect(fs.existsSync(file())).toBe(false)
  })

  it('descartar las grabaciones borra el fichero', async () => {
    const call = setup()
    await call('POST', '/fixtures', { entries: { 'GET /a': ok } })
    expect((await call('POST', '/fixtures-clear')).json).toEqual({ ok: true, count: 0 })
    expect(fs.existsSync(file())).toBe(false)
  })

  it('con el JSON corrupto no lo sobrescribe', async () => {
    fs.mkdirSync(path.dirname(file()), { recursive: true })
    fs.writeFileSync(file(), '{ roto')
    const r = await setup()('POST', '/fixtures', { entries: { 'GET /a': ok } })
    expect(r.status).toBe(500)
    expect(fs.readFileSync(file(), 'utf8')).toBe('{ roto')
  })

  it('GET /config dice si hay un backend configurado', async () => {
    expect((await setup()('GET', '/config')).json).toEqual({ app: null })
  })
})
