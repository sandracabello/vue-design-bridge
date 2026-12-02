import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import designBridge from '../design-bridge/server/plugin'

/** Deshacer la creación de un componente no deja carpetas vacías, y nunca toca las carpetas de include */

let root: string
const exists = (rel: string) => fs.existsSync(path.join(root, rel))

const setup = () => {
  const plugin = designBridge({ include: ['src/'], themeFile: 'src/style.css' }) as any
  plugin.configResolved({ root, command: 'serve' })
  let middleware: (req: any, res: any) => void
  plugin.configureServer({ middlewares: { use: (p: string, fn: typeof middleware) => { if (p === '/__dsb') middleware = fn } } })
  return (method: string, url: string, body?: unknown) =>
    new Promise<any>((resolve) => {
      const req: any = new EventEmitter()
      req.method = method
      req.url = url
      req.headers = {}
      const res: any = { statusCode: 200, setHeader() {}, end: (s: string) => resolve(JSON.parse(s)) }
      middleware(req, res)
      setImmediate(() => {
        if (body !== undefined) req.emit('data', JSON.stringify(body))
        req.emit('end')
      })
    })
}

const spec = (dir: string, name = 'Badge') => ({ spec: { name, dir, tag: 'span', slot: true, classes: ['inline-flex'], props: [] }, insertAt: null })

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-undo-'))
  fs.mkdirSync(path.join(root, 'src/components'), { recursive: true })
  fs.copyFileSync('src/style.css', path.join(root, 'src/style.css'))
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

describe('deshacer una creación', () => {
  it('borra el componente y las subcarpetas nuevas que se quedan vacías', async () => {
    const call = setup()
    expect((await call('POST', '/create-component', spec('src/views/shop/cart'))).ok).toBe(true)
    expect(exists('src/views/shop/cart/Badge.vue')).toBe(true)
    await call('POST', '/undo')
    expect(exists('src/views/shop/cart/Badge.vue')).toBe(false)
    expect(exists('src/views/shop/cart')).toBe(false)
    expect(exists('src/views/shop')).toBe(false)
    expect(exists('src/views')).toBe(false)
  })

  it('no toca la carpeta de include ni otras carpetas que ya existían', async () => {
    const call = setup()
    await call('POST', '/create-component', spec('src/components'))
    await call('POST', '/undo')
    expect(exists('src/components')).toBe(true)
    expect(exists('src')).toBe(true)
  })

  it('no borra una carpeta que aún tiene otros ficheros', async () => {
    const call = setup()
    fs.mkdirSync(path.join(root, 'src/views/shop'), { recursive: true })
    fs.writeFileSync(path.join(root, 'src/views/shop/Otro.vue'), '<template><i /></template>\n')
    await call('POST', '/create-component', spec('src/views/shop'))
    await call('POST', '/undo')
    expect(exists('src/views/shop/Otro.vue')).toBe(true)
    expect(exists('src/views/shop')).toBe(true)
  })

  it('rehacer lo vuelve a crear, con sus carpetas', async () => {
    const call = setup()
    await call('POST', '/create-component', spec('src/views/nueva'))
    await call('POST', '/undo')
    await call('POST', '/redo')
    expect(exists('src/views/nueva/Badge.vue')).toBe(true)
  })

  it('descartar las grabaciones quita también la carpeta .design-bridge si queda vacía', async () => {
    const call = setup()
    const ok = { status: 200, contentType: 'application/json', body: '{}' }
    await call('POST', '/fixtures', { entries: { 'GET /a': ok } })
    expect(exists('.design-bridge')).toBe(true)
    await call('POST', '/fixtures-clear')
    expect(exists('.design-bridge')).toBe(false)
  })
})
