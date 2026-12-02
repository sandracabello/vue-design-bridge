import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import designBridge from '../design-bridge/server/plugin'

/** Endpoints del gestor de tokens, de punta a punta sobre una carpeta temporal (igual que plugin.test.ts) */

const CSS = `@import "tailwindcss";

@theme {
  --color-white: #ffffff;
  --color-surface: var(--color-white);
  --color-primary: var(--color-blue-500);
  --color-fg: #18181f;
}
`

const HOST = `<template>
  <main class="bg-primary p-4">
    <p class="text-fg">Hola</p>
  </main>
</template>
`

let root: string
let call: (method: 'GET' | 'POST', url: string, body?: unknown) => Promise<{ status: number; json: any }>

const file = (rel: string) => path.join(root, rel)
const css = () => fs.readFileSync(file('src/style.css'), 'utf8')

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-tokens-'))
  fs.mkdirSync(file('src'), { recursive: true })
  fs.writeFileSync(file('src/style.css'), CSS)
  fs.writeFileSync(file('src/Host.vue'), HOST)
  // El Tailwind real del proyecto, para que las primitivas existan
  fs.symlinkSync(path.resolve('node_modules'), file('node_modules'))

  const plugin = designBridge({ include: ['src/'], themeFile: 'src/style.css' }) as any
  plugin.configResolved({ root, command: 'serve' })
  let middleware: (req: any, res: any) => void
  plugin.configureServer({ middlewares: { use: (p: string, fn: typeof middleware) => { if (p === '/__dsb') middleware = fn } } })

  call = (method, url, body) =>
    new Promise((resolve) => {
      const req: any = new EventEmitter()
      req.method = method
      req.headers = {} // una petición real de Node siempre trae `headers`
      req.url = url.replace(/^\/__dsb/, '')
      const res: any = {
        statusCode: 200,
        setHeader() {},
        end: (s: string) => resolve({ status: res.statusCode, json: JSON.parse(s) }),
      }
      middleware(req, res)
      setImmediate(() => {
        if (body !== undefined) req.emit('data', JSON.stringify(body))
        req.emit('end')
      })
    })
})

afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

describe('GET /token-model', () => {
  it('devuelve tus tokens, los modos y las primitivas del Tailwind instalado', async () => {
    const r = await call('GET', '/__dsb/token-model')
    expect(r.json.file).toBe('src/style.css')
    expect(r.json.modes).toEqual(['base'])
    expect(r.json.tokens.find((t: any) => t.name === 'color-fg').values).toEqual({ base: '#18181f' })
    expect(r.json.tailwind.version).toMatch(/^\d+\.\d+\.\d+/)
    expect(r.json.tailwind.primitives.some((p: any) => p.name === 'color-blue-500')).toBe(true)
  })
})

describe('crear, editar y deshacer', () => {
  it('crea un token con alias a una primitiva de Tailwind y se puede deshacer', async () => {
    const r = await call('POST', '/__dsb/token-create', { name: 'color-accent', value: 'var(--color-amber-500)' })
    expect(r.json).toMatchObject({ ok: true, file: 'src/style.css', after: '--color-accent: var(--color-amber-500);' })
    expect(css()).toContain('  --color-accent: var(--color-amber-500);')
    expect((await call('GET', '/__dsb/history')).json).toEqual({ undo: 1, redo: 0 })

    expect((await call('POST', '/__dsb/undo')).json.ok).toBe(true)
    expect(css()).toBe(CSS)
    expect((await call('POST', '/__dsb/redo')).json.ok).toBe(true)
    expect(css()).toContain('--color-accent')
  })

  it('rechaza un alias a una primitiva que Tailwind no tiene, sin escribir nada', async () => {
    const r = await call('POST', '/__dsb/token-create', { name: 'color-accent', value: 'var(--color-nope-500)' })
    expect(r.json.ok).toBe(false)
    expect(css()).toBe(CSS)
    expect((await call('GET', '/__dsb/history')).json.undo).toBe(0)
  })

  it('edita el valor de un token', async () => {
    const r = await call('POST', '/__dsb/token', { name: 'color-fg', mode: 'base', value: '#000000' })
    expect(r.json).toMatchObject({ ok: true, before: '--color-fg: #18181f;', after: '--color-fg: #000000;' })
    expect(css()).toBe(CSS.replace('#18181f', '#000000'))
  })
})

describe('modos', () => {
  it('añade un modo, le da valores y todo se deshace paso a paso', async () => {
    expect((await call('POST', '/__dsb/mode', { action: 'add', name: 'dark' })).json.ok).toBe(true)
    const set = await call('POST', '/__dsb/token', { name: 'color-surface', mode: 'dark', value: 'var(--color-zinc-900)' })
    expect(set.json.ok).toBe(true)
    expect(css()).toContain('[data-theme="dark"] {\n  --color-surface: var(--color-zinc-900);\n}')

    const model = (await call('GET', '/__dsb/token-model')).json
    expect(model.modes).toEqual(['base', 'dark'])
    expect(model.tokens.find((t: any) => t.name === 'color-surface').values.dark).toBe('var(--color-zinc-900)')

    await call('POST', '/__dsb/undo')
    await call('POST', '/__dsb/undo')
    expect(css()).toBe(CSS)
  })

  it('renombra y borra un modo', async () => {
    await call('POST', '/__dsb/mode', { action: 'add', name: 'dark' })
    expect((await call('POST', '/__dsb/mode', { action: 'rename', name: 'dark', to: 'night' })).json.ok).toBe(true)
    expect(css()).toContain('[data-theme="night"]')
    expect((await call('POST', '/__dsb/mode', { action: 'delete', name: 'night' })).json.ok).toBe(true)
    expect(css()).toBe(CSS)
  })

  it('rechaza una acción de modo desconocida', async () => {
    const r = await call('POST', '/__dsb/mode', { action: 'explotar', name: 'dark' })
    expect(r.status).toBe(400)
  })
})

describe('borrar', () => {
  it('se niega si otro token lo usa como alias', async () => {
    const r = await call('POST', '/__dsb/token-delete', { name: 'color-white' })
    expect(r.json.ok).toBe(false)
    expect(r.json.reason).toContain('--color-surface')
    expect(css()).toBe(CSS)
  })

  it('avisa si hay clases en los .vue que lo usan y borra solo con force', async () => {
    const warned = await call('POST', '/__dsb/token-delete', { name: 'color-fg' })
    expect(warned.json.ok).toBe(false)
    expect(warned.json.reason).toContain('Host.vue')
    expect(warned.json.usages).toEqual([expect.objectContaining({ file: 'src/Host.vue', line: 3 })])
    expect(css()).toBe(CSS)

    const forced = await call('POST', '/__dsb/token-delete', { name: 'color-fg', force: true })
    expect(forced.json.ok).toBe(true)
    expect(css()).not.toContain('--color-fg')
    await call('POST', '/__dsb/undo')
    expect(css()).toBe(CSS)
  })

  it('borra sin avisos un token que nadie usa', async () => {
    await call('POST', '/__dsb/token-create', { name: 'color-sobrante', value: '#123456' })
    expect((await call('POST', '/__dsb/token-delete', { name: 'color-sobrante' })).json.ok).toBe(true)
  })
})

describe('validación del cuerpo', () => {
  it('rechaza cuerpos sin los campos de texto necesarios', async () => {
    expect((await call('POST', '/__dsb/token', { name: 'color-fg' })).status).toBe(400)
    expect((await call('POST', '/__dsb/token-create', { name: 5, value: 'x' })).status).toBe(400)
  })

  it('el historial detecta si el CSS cambió fuera del panel y no lo pisa', async () => {
    await call('POST', '/__dsb/token', { name: 'color-fg', mode: 'base', value: '#000000' })
    fs.writeFileSync(file('src/style.css'), css() + '\n/* editado a mano */\n')
    const r = await call('POST', '/__dsb/undo')
    expect(r.json.ok).toBe(false)
    expect(css()).toContain('editado a mano')
  })
})
