import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import designBridge from '../design-bridge/server/plugin'
import { findNodeAt, parseLocId } from '../design-bridge/server/sfc'

/** Los endpoints de insertar, cambiar etiqueta y subir imágenes, de punta a punta sobre una carpeta temporal */

const HOST = `<template>
  <main class="p-4">
    <h2>Título</h2>
    <p>Texto</p>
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
  setup(path.join(root, 'public'))
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

const element = (at: string, el: unknown) => call('POST', '/__dsb/element', { loc: at, element: el })
const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64')

describe('POST /element con posición', () => {
  it('después de un elemento: lo escribe y se puede deshacer', async () => {
    const r = await element(loc('src/Host.vue', '<h2'), { tag: 'p', text: 'Nuevo', position: 'after' })
    expect(r.json).toMatchObject({ ok: true, file: 'src/Host.vue' })
    expect(read('src/Host.vue')).toContain('<h2>Título</h2>\n    <p>Nuevo</p>\n    <p>Texto</p>')
    expect((await call('POST', '/__dsb/undo')).json.ok).toBe(true)
    expect(read('src/Host.vue')).toBe(HOST)
  })

  it('antes de un elemento', async () => {
    await element(loc('src/Host.vue', '<p>'), { tag: 'h3', text: 'Sub', position: 'before' })
    expect(read('src/Host.vue')).toContain('<h2>Título</h2>\n    <h3>Sub</h3>\n    <p>Texto</p>')
  })

  it('el elemento raíz no admite vecinos y no se escribe nada', async () => {
    const r = await element(loc('src/Host.vue', '<main'), { tag: 'p', position: 'after' })
    expect(r.json).toMatchObject({ ok: false })
    expect(r.json.reason).toMatch(/raíz/)
    expect(read('src/Host.vue')).toBe(HOST)
    expect((await call('GET', '/__dsb/history')).json.undo).toBe(0)
  })

  it.each(['inside', 'before', 'after'] as const)('devuelve dónde ha quedado el elemento nuevo (%s): esa ubicación apunta a él', async (position) => {
    const target = position === 'inside' ? '<main' : '<p>'
    const r = await element(loc('src/Host.vue', target), { tag: 'h3', text: 'Nuevo', classes: ['text-lg'], position })
    expect(r.json.ok).toBe(true)
    const at = parseLocId(r.json.inserted)!
    expect(at.file).toBe('src/Host.vue')
    const found = findNodeAt(read('src/Host.vue'), at.line, at.column)!
    expect(found.node.tag).toBe('h3')
    expect(found.node.loc.source).toBe('<h3 class="text-lg">Nuevo</h3>')
  })

  it.each(['inside', 'before', 'after'] as const)('%s: el anchor apunta al elemento que estaba seleccionado', async (position) => {
    const target = position === 'inside' ? '<main' : '<p>'
    const r = await element(loc('src/Host.vue', target), { tag: 'h3', text: 'Nuevo', position })
    const at = parseLocId(r.json.anchor)!
    const expected = position === 'inside' ? '<main' : '<p>Texto</p>'
    expect(findNodeAt(read('src/Host.vue'), at.line, at.column)!.node.loc.source.startsWith(expected)).toBe(true)
  })

  it('encadenar "después" sobre lo recién insertado conserva el orden', async () => {
    let at = loc('src/Host.vue', '<p>')
    for (const text of ['A', 'B', 'C']) {
      const r = await element(at, { tag: 'li', text, position: 'after' })
      expect(r.json.ok).toBe(true)
      at = r.json.inserted
    }
    expect(read('src/Host.vue')).toContain('<p>Texto</p>\n    <li>A</li>\n    <li>B</li>\n    <li>C</li>\n  </main>')
  })

  it('un fallo no devuelve ubicación', async () => {
    const r = await element(loc('src/Host.vue', '<main'), { tag: 'p', position: 'after' })
    expect(r.json.ok).toBe(false)
    expect(r.json.inserted).toBeUndefined()
  })

  it('una imagen', async () => {
    const r = await element(loc('src/Host.vue', '<main'), { tag: 'img', src: '/images/a.png', alt: 'Una' })
    expect(r.json.ok).toBe(true)
    expect(read('src/Host.vue')).toContain('<img src="/images/a.png" alt="Una" />')
  })

  it('400 con una posición, un src o un alt que no son lo que se espera', async () => {
    const at = loc('src/Host.vue', '<main')
    expect((await element(at, { tag: 'p', position: 'encima' })).status).toBe(400)
    expect((await element(at, { tag: 'img', src: 5 })).status).toBe(400)
    expect((await element(at, { tag: 'img', src: '/a.png', alt: 5 })).status).toBe(400)
    expect(read('src/Host.vue')).toBe(HOST)
  })
})

describe('POST /tag', () => {
  it('cambia la etiqueta, lo cuenta y entra en el historial', async () => {
    const r = await call('POST', '/__dsb/tag', { loc: loc('src/Host.vue', '<main'), tag: 'section' })
    expect(r.json).toMatchObject({ ok: true, file: 'src/Host.vue', label: 'etiqueta → <section>' })
    expect(read('src/Host.vue')).toBe(HOST.replace('<main', '<section').replace('</main>', '</section>'))
    expect((await call('GET', '/__dsb/history')).json).toEqual({ undo: 1, redo: 0 })
  })

  it('se puede deshacer y rehacer', async () => {
    await call('POST', '/__dsb/tag', { loc: loc('src/Host.vue', '<h2'), tag: 'h3' })
    const after = read('src/Host.vue')
    expect((await call('POST', '/__dsb/undo')).json.ok).toBe(true)
    expect(read('src/Host.vue')).toBe(HOST)
    expect((await call('POST', '/__dsb/redo')).json.ok).toBe(true)
    expect(read('src/Host.vue')).toBe(after)
  })

  it('una etiqueta fuera de la lista no escribe nada', async () => {
    const r = await call('POST', '/__dsb/tag', { loc: loc('src/Host.vue', '<main'), tag: 'script' })
    expect(r.json).toMatchObject({ ok: false })
    expect(read('src/Host.vue')).toBe(HOST)
  })

  it('403 fuera de las carpetas editables y 400 con el cuerpo mal formado', async () => {
    expect((await call('POST', '/__dsb/tag', { loc: 'lib/X.vue:1:1', tag: 'div' })).status).toBe(403)
    expect((await call('POST', '/__dsb/tag', { loc: 'basura', tag: 'div' })).status).toBe(400)
    expect((await call('POST', '/__dsb/tag', { loc: loc('src/Host.vue', '<main') })).status).toBe(400)
    expect((await call('POST', '/__dsb/tag', { loc: loc('src/Host.vue', '<main'), tag: 3 })).status).toBe(400)
  })
})

describe('POST /asset', () => {
  const PNG = Buffer.from('89504e470d0a1a0a0000', 'hex')

  it('copia la imagen a public/images y devuelve la ruta para usarla', async () => {
    const r = await call('POST', '/__dsb/asset', { name: 'foto.png', data: b64(PNG) })
    expect(r.json).toEqual({ ok: true, src: '/images/foto.png', reused: false })
    expect(fs.readFileSync(file('public/images/foto.png')).equals(PNG)).toBe(true)
  })

  it('el mismo fichero dos veces se reutiliza, no se duplica', async () => {
    await call('POST', '/__dsb/asset', { name: 'foto.png', data: b64(PNG) })
    const r = await call('POST', '/__dsb/asset', { name: 'foto.png', data: b64(PNG) })
    expect(r.json).toEqual({ ok: true, src: '/images/foto.png', reused: true })
    expect(fs.readdirSync(file('public/images'))).toEqual(['foto.png'])
  })

  it('con el mismo nombre y otro contenido guarda con sufijo y NO pisa la imagen de antes', async () => {
    await call('POST', '/__dsb/asset', { name: 'foto.png', data: b64(PNG) })
    const other = Buffer.from('otra imagen')
    const r = await call('POST', '/__dsb/asset', { name: 'foto.png', data: b64(other) })
    expect(r.json).toEqual({ ok: true, src: '/images/foto-2.png', reused: false })
    expect(fs.readFileSync(file('public/images/foto.png')).equals(PNG)).toBe(true)
    expect(fs.readFileSync(file('public/images/foto-2.png')).equals(other)).toBe(true)
  })

  it('normaliza el nombre: minúsculas, sin espacios ni caracteres raros', async () => {
    const r = await call('POST', '/__dsb/asset', { name: 'Mi Foto (1) ÚLTIMA.JPG', data: b64(PNG) })
    expect(r.json.src).toMatch(/^\/images\/[a-z0-9_-]+\.jpg$/)
    expect(r.json.src).not.toMatch(/\s|[()]/)
  })

  it('un nombre con ../ no sale de public/images', async () => {
    const r = await call('POST', '/__dsb/asset', { name: '../../../evil.png', data: b64(PNG) })
    expect(r.json).toMatchObject({ ok: true, src: '/images/evil.png' })
    expect(exists('public/images/evil.png')).toBe(true)
    expect(exists('evil.png')).toBe(false)
    expect(fs.readdirSync(os.tmpdir()).includes('evil.png')).toBe(false)
  })

  it('rechaza lo que no es una imagen admitida (por la extensión), sin escribir', async () => {
    for (const name of ['script.js', 'a.html', 'a', 'a.png.exe', '.png', 'a.']) {
      const r = await call('POST', '/__dsb/asset', { name, data: b64(PNG) })
      expect(r.status, name).toBe(400)
    }
    expect(exists('public/images')).toBe(false)
  })

  it('rechaza una imagen vacía, mal codificada o demasiado grande', async () => {
    expect((await call('POST', '/__dsb/asset', { name: 'a.png', data: '' })).status).toBe(400)
    expect((await call('POST', '/__dsb/asset', { name: 'a.png', data: 'esto no es base64 !!' })).status).toBe(400)
    const big = await call('POST', '/__dsb/asset', { name: 'a.png', data: b64(Buffer.alloc(5 * 1024 * 1024 + 1, 1)) })
    expect(big.status).toBe(400)
    expect(big.json.reason).toMatch(/máximo/)
    expect(exists('public/images/a.png')).toBe(false)
  })

  it('400 con el cuerpo mal formado', async () => {
    expect((await call('POST', '/__dsb/asset', { name: 'a.png' })).status).toBe(400)
    expect((await call('POST', '/__dsb/asset', { data: b64(PNG) })).status).toBe(400)
  })

  it('sin carpeta public/ lo dice, en lugar de inventarse un sitio', async () => {
    setup(undefined)
    const r = await call('POST', '/__dsb/asset', { name: 'a.png', data: b64(PNG) })
    expect(r.status).toBe(400)
    expect(r.json.reason).toMatch(/public/)
  })

  it('subir la imagen y usarla: el flujo entero, y deshacer quita el <img> pero no borra el fichero', async () => {
    const up = await call('POST', '/__dsb/asset', { name: 'hero.png', data: b64(PNG) })
    await element(loc('src/Host.vue', '<main'), { tag: 'img', src: up.json.src, alt: 'Hero' })
    expect(read('src/Host.vue')).toContain('<img src="/images/hero.png" alt="Hero" />')
    await call('POST', '/__dsb/undo')
    expect(read('src/Host.vue')).toBe(HOST)
    expect(exists('public/images/hero.png')).toBe(true)
  })
})

describe('POST /instance-add', () => {
  const WITH_SCRIPT = `<script setup lang="ts">
import Other from './Other.vue'
</script>

<template>
  <main>
    <h2>Título</h2>
    <p>Texto</p>
  </main>
</template>
`
  const add = (at: string, file: string, position?: string) => call('POST', '/__dsb/instance-add', { loc: at, file, position })
  const BADGE = '<template>\n  <span><slot /></span>\n</template>\n'

  beforeEach(() => {
    fs.mkdirSync(file('src/components'), { recursive: true })
    fs.writeFileSync(file('src/WithScript.vue'), WITH_SCRIPT)
    fs.writeFileSync(file('src/components/AppBadge.vue'), BADGE)
  })

  it('inserta la instancia y su import, y dice dónde ha quedado', async () => {
    const r = await add(loc('src/WithScript.vue', '<h2'), 'src/components/AppBadge.vue', 'after')
    expect(r.json).toMatchObject({ ok: true, file: 'src/WithScript.vue' })
    const code = read('src/WithScript.vue')
    expect(code).toContain("import Other from './Other.vue'\nimport AppBadge from './components/AppBadge.vue'")
    expect(code).toContain('<h2>Título</h2>\n    <AppBadge />\n    <p>Texto</p>')
    const at = parseLocId(r.json.inserted)!
    expect(findNodeAt(code, at.line, at.column)!.node.loc.source).toBe('<AppBadge />')
  })

  it.each(['inside', 'before', 'after'] as const)('%s: la ubicación devuelta apunta a la instancia', async (position) => {
    const r = await add(loc('src/WithScript.vue', position === 'inside' ? '<main' : '<p>'), 'src/components/AppBadge.vue', position)
    expect(r.json.ok).toBe(true)
    const at = parseLocId(r.json.inserted)!
    expect(findNodeAt(read('src/WithScript.vue'), at.line, at.column)!.node.loc.source).toBe('<AppBadge />')
  })

  it.each(['inside', 'before', 'after'] as const)('%s: el anchor apunta al elemento que estaba seleccionado, aunque el import lo haya desplazado', async (position) => {
    const needle = position === 'inside' ? '<main' : '<p>'
    const r = await add(loc('src/WithScript.vue', needle), 'src/components/AppBadge.vue', position)
    const at = parseLocId(r.json.anchor)!
    expect(findNodeAt(read('src/WithScript.vue'), at.line, at.column)!.node.loc.source.startsWith(position === 'inside' ? '<main' : '<p>Texto</p>')).toBe(true)
  })

  it('sin posición va dentro, como último hijo', async () => {
    await add(loc('src/WithScript.vue', '<main'), 'src/components/AppBadge.vue')
    expect(read('src/WithScript.vue')).toContain('<p>Texto</p>\n    <AppBadge />\n  </main>')
  })

  it('una segunda instancia reutiliza el import', async () => {
    await add(loc('src/WithScript.vue', '<h2'), 'src/components/AppBadge.vue', 'after')
    await add(loc('src/WithScript.vue', '<p>'), 'src/components/AppBadge.vue', 'after')
    expect(read('src/WithScript.vue').match(/import AppBadge/g)).toHaveLength(1)
    expect(read('src/WithScript.vue').match(/<AppBadge \/>/g)).toHaveLength(2)
  })

  it('el import y la instancia se deshacen juntos', async () => {
    await add(loc('src/WithScript.vue', '<h2'), 'src/components/AppBadge.vue', 'after')
    expect((await call('POST', '/__dsb/undo')).json.ok).toBe(true)
    expect(read('src/WithScript.vue')).toBe(WITH_SCRIPT)
  })

  it('un nombre de fichero que no es PascalCase pide ayuda al agente, sin escribir', async () => {
    fs.writeFileSync(file('src/components/app-badge.vue'), BADGE)
    const r = await add(loc('src/WithScript.vue', '<h2'), 'src/components/app-badge.vue', 'after')
    expect(r.json).toMatchObject({ ok: false, needsAgent: true })
    expect(read('src/WithScript.vue')).toBe(WITH_SCRIPT)
  })

  it('un componente que no existe, uno insertado en sí mismo y un archivo sin <script setup>', async () => {
    expect((await add(loc('src/WithScript.vue', '<h2'), 'src/components/Nada.vue', 'after')).json).toMatchObject({ ok: false })
    expect((await add(loc('src/components/AppBadge.vue', '<span'), 'src/components/AppBadge.vue')).json.reason).toMatch(/sí mismo/)
    const r = await add(loc('src/Host.vue', '<h2'), 'src/components/AppBadge.vue', 'after')
    expect(r.json.ok).toBe(false)
    expect(read('src/Host.vue')).toBe(HOST)
  })

  it('el nombre ya usado en el archivo no se pisa', async () => {
    fs.writeFileSync(file('src/components/Other.vue'), BADGE)
    const r = await add(loc('src/WithScript.vue', '<h2'), 'src/components/Other.vue', 'after')
    expect(r.json).toMatchObject({ ok: false })
    expect(r.json.reason).toMatch(/ya existe/)
    expect(read('src/WithScript.vue')).toBe(WITH_SCRIPT)
  })

  it('403 fuera de las carpetas editables y 400 con la posición o el cuerpo inválidos', async () => {
    const at = loc('src/WithScript.vue', '<h2')
    expect((await add(at, 'lib/X.vue')).status).toBe(403)
    expect((await add(at, 'src/components/AppBadge.vue', 'encima')).status).toBe(400)
    expect((await call('POST', '/__dsb/instance-add', { loc: at })).status).toBe(400)
  })
})
