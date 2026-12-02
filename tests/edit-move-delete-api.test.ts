import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import designBridge from '../design-bridge/server/plugin'
import { findNodeAt, parseLocId } from '../design-bridge/server/sfc'

/** Los endpoints de editar, mover y borrar, de punta a punta sobre una carpeta temporal */

const HOST = `<script setup lang="ts">
import AppButton from './components/AppButton.vue'
</script>

<template>
  <main class="p-4">
    <h2>Título</h2>
    <p>Texto</p>
    <img src="/a.png" alt="Antes" />
    <AppButton intent="danger">Ok</AppButton>
    <section>
      <span>Dentro</span>
    </section>
  </main>
</template>
`

let root: string
let call: (method: 'GET' | 'POST', url: string, body?: unknown) => Promise<{ status: number; json: any }>

const file = (rel: string) => path.join(root, rel)
const read = (rel: string) => fs.readFileSync(file(rel), 'utf8')
const exists = (rel: string) => fs.existsSync(file(rel))

function loc(rel: string, needle: string) {
  const src = read(rel)
  const idx = src.indexOf(needle)
  const before = src.slice(0, idx)
  return `${rel}:${before.split('\n').length}:${idx - before.lastIndexOf('\n')}`
}

function setup(publicDir: string | undefined) {
  const plugin = designBridge({ include: ['src/'], themeFile: 'src/style.css' }) as any
  plugin.configResolved({ root, command: 'serve', publicDir })
  let middleware: (req: any, res: any) => void
  plugin.configureServer({ middlewares: { use: (p: string, fn: typeof middleware) => { if (p === '/__dsb') middleware = fn } } })
  call = (method, url, body) =>
    new Promise((resolve) => {
      const req: any = new EventEmitter()
      req.method = method
      req.headers = {}
      req.url = url.replace(/^\/__dsb/, '')
      const res: any = { statusCode: 200, setHeader() {}, end: (s: string) => resolve({ status: res.statusCode, json: JSON.parse(s) }) }
      middleware(req, res)
      setImmediate(() => {
        if (body !== undefined) req.emit('data', Buffer.from(JSON.stringify(body)))
        req.emit('end')
      })
    })
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-ins-'))
  fs.mkdirSync(file('src'), { recursive: true })
  fs.copyFileSync('src/style.css', file('src/style.css'))
  fs.writeFileSync(file('src/Host.vue'), HOST)
  fs.mkdirSync(file('src/components'), { recursive: true })
  fs.writeFileSync(file('src/components/AppButton.vue'), '<script setup lang="ts">\ndefineProps<{ intent?: "primary" | "danger" }>()\n</script>\n\n<template>\n  <button><slot /></button>\n</template>\n')
  setup(path.join(root, 'public'))
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))


const post = (route: string, body: unknown) => call('POST', `/__dsb/${route}`, body)
const get = (route: string, at: string) => call('GET', `/__dsb/${route}?loc=${encodeURIComponent(at)}`)
const undo = () => call('POST', '/__dsb/undo')

describe('POST /delete', () => {
  it('quita el elemento, lo cuenta y entra en el historial', async () => {
    const r = await post('delete', { loc: loc('src/Host.vue', '<p>') })
    expect(r.json).toMatchObject({ ok: true, file: 'src/Host.vue', label: '<p> eliminado' })
    expect(read('src/Host.vue')).not.toContain('<p>Texto</p>')
    expect((await call('GET', '/__dsb/history')).json).toEqual({ undo: 1, redo: 0 })
  })

  it('se deshace y se rehace dejando el archivo exactamente igual', async () => {
    await post('delete', { loc: loc('src/Host.vue', '<section') })
    const after = read('src/Host.vue')
    expect((await undo()).json.ok).toBe(true)
    expect(read('src/Host.vue')).toBe(HOST)
    expect((await call('POST', '/__dsb/redo')).json.ok).toBe(true)
    expect(read('src/Host.vue')).toBe(after)
  })

  it('la instancia de un componente también', async () => {
    await post('delete', { loc: loc('src/Host.vue', '<AppButton') })
    expect(read('src/Host.vue')).not.toContain('<AppButton intent')
  })

  it('el raíz se niega, sin escribir y sin entrar en el historial', async () => {
    const r = await post('delete', { loc: loc('src/Host.vue', '<main') })
    expect(r.json).toMatchObject({ ok: false })
    expect(read('src/Host.vue')).toBe(HOST)
    expect((await call('GET', '/__dsb/history')).json.undo).toBe(0)
  })

  it('403 fuera de las carpetas editables y 400 con el cuerpo mal formado', async () => {
    expect((await post('delete', { loc: 'lib/X.vue:1:1' })).status).toBe(403)
    expect((await post('delete', { loc: 'basura' })).status).toBe(400)
    expect((await post('delete', {})).status).toBe(400)
  })
})

describe('POST /move y /step', () => {
  it('step: baja un elemento, devuelve dónde ha quedado y se deshace', async () => {
    const r = await post('step', { loc: loc('src/Host.vue', '<h2'), dir: 'down' })
    expect(r.json).toMatchObject({ ok: true, label: '<h2> bajado' })
    const at = parseLocId(r.json.moved)!
    expect(findNodeAt(read('src/Host.vue'), at.line, at.column)!.node.loc.source).toBe('<h2>Título</h2>')
    expect(read('src/Host.vue')).toContain('<p>Texto</p>\n    <h2>Título</h2>\n    <img')
    expect((await undo()).json.ok).toBe(true)
    expect(read('src/Host.vue')).toBe(HOST)
  })

  it('step: el primero no sube', async () => {
    const r = await post('step', { loc: loc('src/Host.vue', '<h2'), dir: 'up' })
    expect(r.json).toMatchObject({ ok: false })
    expect(read('src/Host.vue')).toBe(HOST)
  })

  it('move: a otro contenedor, con la sangría nueva', async () => {
    const r = await post('move', { loc: loc('src/Host.vue', '<p>'), target: loc('src/Host.vue', '<section'), position: 'inside' })
    expect(r.json.ok).toBe(true)
    expect(read('src/Host.vue')).toContain('<section>\n      <span>Dentro</span>\n      <p>Texto</p>\n    </section>')
    const at = parseLocId(r.json.moved)!
    expect(findNodeAt(read('src/Host.vue'), at.line, at.column)!.node.loc.source).toBe('<p>Texto</p>')
  })

  it('move: un destino imposible no escribe nada ni entra en el historial', async () => {
    const r = await post('move', { loc: loc('src/Host.vue', '<section'), target: loc('src/Host.vue', '<span'), position: 'inside' })
    expect(r.json).toMatchObject({ ok: false })
    expect(read('src/Host.vue')).toBe(HOST)
    expect((await call('GET', '/__dsb/history')).json.undo).toBe(0)
  })

  it('move: a otro archivo se niega y lo explica', async () => {
    const r = await post('move', { loc: loc('src/Host.vue', '<p>'), target: loc('src/components/AppButton.vue', '<button'), position: 'inside' })
    expect(r.json).toMatchObject({ ok: false, needsAgent: true })
    expect(r.json.reason).toMatch(/mismo archivo/)
    expect(read('src/Host.vue')).toBe(HOST)
  })

  it('400 con posición o ubicaciones inválidas, 403 fuera de las carpetas', async () => {
    const at = loc('src/Host.vue', '<p>')
    expect((await post('move', { loc: at, target: at, position: 'encima' })).status).toBe(400)
    expect((await post('move', { loc: at, target: 'basura', position: 'after' })).status).toBe(400)
    expect((await post('move', { loc: 'lib/X.vue:1:1', target: at, position: 'after' })).status).toBe(403)
    expect((await post('move', { loc: at, position: 'after' })).status).toBe(400)
    expect((await post('step', { loc: at })).status).toBe(400)
  })
})

describe('POST /text', () => {
  it('cambia el texto y se deshace', async () => {
    const r = await post('text', { loc: loc('src/Host.vue', '<p>'), text: 'Nuevo texto' })
    expect(r.json).toMatchObject({ ok: true, file: 'src/Host.vue', label: 'texto' })
    expect(read('src/Host.vue')).toContain('<p>Nuevo texto</p>')
    await undo()
    expect(read('src/Host.vue')).toBe(HOST)
  })

  it('el texto de un componente (su slot)', async () => {
    await post('text', { loc: loc('src/Host.vue', '<AppButton'), text: 'Aceptar' })
    expect(read('src/Host.vue')).toContain('<AppButton intent="danger">Aceptar</AppButton>')
  })

  it('lo que no es un texto fijo se niega y ofrece el agente', async () => {
    const r = await post('text', { loc: loc('src/Host.vue', '<section'), text: 'x' })
    expect(r.json).toMatchObject({ ok: false, needsAgent: true })
    expect(read('src/Host.vue')).toBe(HOST)
  })

  it('400 con un cuerpo mal formado', async () => {
    expect((await post('text', { loc: loc('src/Host.vue', '<p>') })).status).toBe(400)
    expect((await post('text', { loc: loc('src/Host.vue', '<p>'), text: 5 })).status).toBe(400)
  })
})

describe('POST /attr', () => {
  it('cambia un atributo, lo quita y se deshace', async () => {
    const at = loc('src/Host.vue', '<img')
    expect((await post('attr', { loc: at, name: 'alt', value: 'Ahora' })).json.ok).toBe(true)
    expect(read('src/Host.vue')).toContain('<img src="/a.png" alt="Ahora" />')
    expect((await post('attr', { loc: at, name: 'src', value: '/images/b.png' })).json.ok).toBe(true)
    expect(read('src/Host.vue')).toContain('<img src="/images/b.png" alt="Ahora" />')
    expect((await undo()).json.ok).toBe(true)
    expect((await undo()).json.ok).toBe(true)
    expect(read('src/Host.vue')).toBe(HOST)
  })

  it('un valor o un atributo no permitidos no escriben', async () => {
    const at = loc('src/Host.vue', '<img')
    expect((await post('attr', { loc: at, name: 'src', value: 'javascript:alert(1)' })).json.ok).toBe(false)
    expect((await post('attr', { loc: at, name: 'onerror', value: 'x()' })).json.ok).toBe(false)
    expect(read('src/Host.vue')).toBe(HOST)
  })

  it('400 con un cuerpo mal formado', async () => {
    const at = loc('src/Host.vue', '<img')
    expect((await post('attr', { loc: at, name: 'alt', value: 5 })).status).toBe(400)
    expect((await post('attr', { loc: at, value: 'x' })).status).toBe(400)
  })
})

describe('lo que el panel lee: /node y /instance', () => {
  it('el texto editable, los atributos y el sitio entre los hermanos', async () => {
    const p = (await get('node', loc('src/Host.vue', '<p>'))).json
    expect(p).toMatchObject({ text: 'Texto', isRoot: false, index: 1, count: 5 })
    expect(p.attrs.map((a: any) => a.name)).toEqual(['title', 'aria-label'])

    const img = (await get('node', loc('src/Host.vue', '<img'))).json
    expect(img.text).toBeNull()
    expect(img.attrs).toEqual([
      { name: 'alt', value: 'Antes', dynamic: false },
      { name: 'src', value: '/a.png', dynamic: false },
      { name: 'title', value: '', dynamic: false },
      { name: 'aria-label', value: '', dynamic: false },
    ])

    const section = (await get('node', loc('src/Host.vue', '<section'))).json
    expect(section.text).toBeNull() // tiene un hijo: no es un texto fijo
  })

  it('el raíz se identifica, para no ofrecerle subir, bajar ni borrar', async () => {
    expect((await get('node', loc('src/Host.vue', '<main'))).json).toMatchObject({ isRoot: true, index: 0, count: 1 })
  })

  it('la instancia: su texto y su sitio entre los hermanos', async () => {
    const r = (await get('instance', loc('src/Host.vue', '<AppButton'))).json
    expect(r).toMatchObject({ name: 'AppButton', text: 'Ok', isRoot: false, index: 3, count: 5 })
  })
})
