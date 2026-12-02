import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import designBridge from '../design-bridge/server/plugin'

/**
 * Prueba el plugin de punta a punta sin arrancar Vite: se monta sobre una carpeta
 * temporal, se captura el middleware que registra y se le hacen peticiones simuladas.
 */

const HOST = `<script setup lang="ts">
import AppButton from './components/AppButton.vue'
</script>

<template>
  <main class="p-4">
    <AppButton />
  </main>
</template>
`

const spec = {
  name: 'AppBadge',
  dir: 'src/components',
  tag: 'span',
  slot: true,
  classes: ['inline-flex', 'rounded-full', 'bg-primary', 'text-primary-fg', 'px-2', 'text-xs'],
  props: [{ name: 'tone', kind: 'enum', options: ['primary', 'danger'], default: 'primary' }],
}

let root: string
let call: (method: 'GET' | 'POST', url: string, body?: unknown) => Promise<{ status: number; json: any }>

const file = (rel: string) => path.join(root, rel)
const read = (rel: string) => fs.readFileSync(file(rel), 'utf8')
const exists = (rel: string) => fs.existsSync(file(rel))
const write = (rel: string, content: string) => {
  fs.mkdirSync(path.dirname(file(rel)), { recursive: true })
  fs.writeFileSync(file(rel), content)
}

/** `src/Host.vue:L:C` de la primera aparición de `needle` */
function loc(rel: string, needle: string) {
  const src = read(rel)
  const idx = src.indexOf(needle)
  const before = src.slice(0, idx)
  return `${rel}:${before.split('\n').length}:${idx - before.lastIndexOf('\n')}`
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-'))
  fs.copyFileSync('src/style.css', (fs.mkdirSync(file('src/components'), { recursive: true }), file('src/style.css')))
  write('src/Host.vue', HOST)

  const plugin = designBridge({ include: ['src/'], themeFile: 'src/style.css' }) as any
  plugin.configResolved({ root, command: 'serve' })

  let middleware: (req: any, res: any) => void
  plugin.configureServer({ middlewares: { use: (p: string, fn: typeof middleware) => { if (p === '/__dsb') middleware = fn } } })

  call = (method, url, body) =>
    new Promise((resolve) => {
      const req: any = new EventEmitter()
      req.method = method
      req.headers = {} // una petición real de Node siempre trae `headers`
      req.url = url.replace(/^\/__dsb/, '') // Connect recorta el prefijo con el que se monta el middleware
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

describe('POST /create-component', () => {
  it('crea el archivo y lo deja como lo genera el creador', async () => {
    const r = await call('POST', '/__dsb/create-component', { spec })
    expect(r.json.ok).toBe(true)
    expect(r.json.created).toBe('src/components/AppBadge.vue')
    expect(r.json.insertedIn).toBeNull()
    expect(read('src/components/AppBadge.vue')).toBe(r.json.code)
    expect(read('src/Host.vue')).toBe(HOST) // no se ha tocado nada más
    expect((await call('GET', '/__dsb/history')).json).toEqual({ undo: 1, redo: 0 })
  })

  it('se niega a sobrescribir un archivo que ya existe', async () => {
    write('src/components/AppBadge.vue', '<template><b>mío</b></template>\n')
    const r = await call('POST', '/__dsb/create-component', { spec })
    expect(r.json.ok).toBe(false)
    expect(r.json.reason).toMatch(/Ya existe src\/components\/AppBadge\.vue/)
    expect(read('src/components/AppBadge.vue')).toBe('<template><b>mío</b></template>\n')
    expect((await call('GET', '/__dsb/history')).json.undo).toBe(0)
  })

  it('crea e inserta: import relativo correcto y un solo paso de historial', async () => {
    const r = await call('POST', '/__dsb/create-component', { spec, insertAt: loc('src/Host.vue', '<main') })
    expect(r.json).toMatchObject({ ok: true, insertedIn: 'src/Host.vue', after: '<AppBadge />' })
    expect(read('src/Host.vue')).toContain("import AppButton from './components/AppButton.vue'\nimport AppBadge from './components/AppBadge.vue'")
    expect(read('src/Host.vue')).toContain('    <AppButton />\n    <AppBadge />\n  </main>')
    expect(exists('src/components/AppBadge.vue')).toBe(true)
    expect((await call('GET', '/__dsb/history')).json.undo).toBe(1)
  })

  it('calcula el import cuando el destino está en otra carpeta', async () => {
    write('src/views/Home.vue', '<script setup lang="ts">\n</script>\n\n<template>\n  <div>\n    <p>x</p>\n  </div>\n</template>\n')
    await call('POST', '/__dsb/create-component', { spec, insertAt: loc('src/views/Home.vue', '<div') })
    expect(read('src/views/Home.vue')).toContain("import AppBadge from '../components/AppBadge.vue'")
  })

  it('todo o nada: si no puede insertar, no crea ni escribe nada', async () => {
    write('src/Auto.vue', '<script setup lang="ts">\n</script>\n\n<template>\n  <div />\n</template>\n')
    const before = read('src/Auto.vue')
    const r = await call('POST', '/__dsb/create-component', { spec, insertAt: loc('src/Auto.vue', '<div') })
    expect(r.json.ok).toBe(false)
    expect(r.json.reason).toMatch(/^No se ha creado nada\..*autocerrada/)
    expect(r.json.needsAgent).toBe(true)
    expect(exists('src/components/AppBadge.vue')).toBe(false)
    expect(read('src/Auto.vue')).toBe(before)
    expect((await call('GET', '/__dsb/history')).json.undo).toBe(0)
  })

  it('devuelve el motivo del generador sin escribir nada', async () => {
    const r = await call('POST', '/__dsb/create-component', { spec: { ...spec, classes: ['bg-red-500'] } })
    expect(r.json.ok).toBe(false)
    expect(r.json.reason).toMatch(/no es un token/)
    expect(exists('src/components/AppBadge.vue')).toBe(false)
  })

  it('no permite crear fuera de las carpetas editables', async () => {
    const r = await call('POST', '/__dsb/create-component', { spec: { ...spec, dir: 'lib/components' } })
    expect(r.status).toBe(403)
    expect(exists('lib/components/AppBadge.vue')).toBe(false)
  })

  it('no permite insertar en un archivo fuera de las carpetas editables', async () => {
    write('lib/Other.vue', HOST)
    const r = await call('POST', '/__dsb/create-component', { spec, insertAt: 'lib/Other.vue:6:3' })
    expect(r.status).toBe(403)
    expect(exists('src/components/AppBadge.vue')).toBe(false)
  })

  it('rechaza un cuerpo con forma inválida', async () => {
    expect((await call('POST', '/__dsb/create-component', {})).status).toBe(400)
    expect((await call('POST', '/__dsb/create-component', { spec: { ...spec, props: 'no' } })).status).toBe(400)
    expect((await call('POST', '/__dsb/create-component', { spec, insertAt: 'basura' })).status).toBe(400)
    expect(exists('src/components/AppBadge.vue')).toBe(false)
  })

  it('rechaza un tipo de prop que el generador no conoce', async () => {
    const r = await call('POST', '/__dsb/create-component', { spec: { ...spec, props: [{ name: 'x', kind: 'number' }] } })
    expect(r.json.ok).toBe(false)
    expect(r.json.reason).toMatch(/Tipo de prop desconocido/)
  })
})

describe('historial agrupado', () => {
  const create = () => call('POST', '/__dsb/create-component', { spec, insertAt: loc('src/Host.vue', '<main') })

  it('un solo deshacer quita el import, la instancia y borra el componente', async () => {
    await create()
    const u = await call('POST', '/__dsb/undo')
    expect(u.json.ok).toBe(true)
    expect(read('src/Host.vue')).toBe(HOST)
    expect(exists('src/components/AppBadge.vue')).toBe(false)
    expect((await call('GET', '/__dsb/history')).json).toEqual({ undo: 0, redo: 1 })
  })

  it('rehacer lo deja exactamente como estaba', async () => {
    await create()
    const hostAfter = read('src/Host.vue')
    const compAfter = read('src/components/AppBadge.vue')
    await call('POST', '/__dsb/undo')
    const r = await call('POST', '/__dsb/redo')
    expect(r.json.ok).toBe(true)
    expect(read('src/Host.vue')).toBe(hostAfter)
    expect(read('src/components/AppBadge.vue')).toBe(compAfter)
    expect((await call('GET', '/__dsb/history')).json).toEqual({ undo: 1, redo: 0 })
  })

  it('si un archivo cambió fuera del panel, no toca ninguno y vacía el historial', async () => {
    await create()
    const edited = read('src/Host.vue') + '<!-- mío -->\n'
    write('src/Host.vue', edited)
    const u = await call('POST', '/__dsb/undo')
    expect(u.json.ok).toBe(false)
    expect(u.json.reason).toMatch(/src\/Host\.vue ha cambiado fuera del panel/)
    expect(read('src/Host.vue')).toBe(edited)
    expect(exists('src/components/AppBadge.vue')).toBe(true) // el componente tampoco se borra
    expect((await call('GET', '/__dsb/history')).json).toEqual({ undo: 0, redo: 0 })
  })

  it('no deshace si el componente creado fue modificado a mano', async () => {
    await create()
    write('src/components/AppBadge.vue', '<template><b>otro</b></template>\n')
    const hostAfter = read('src/Host.vue')
    const u = await call('POST', '/__dsb/undo')
    expect(u.json.ok).toBe(false)
    expect(read('src/Host.vue')).toBe(hostAfter) // ni el padre se restaura a medias
    expect(read('src/components/AppBadge.vue')).toBe('<template><b>otro</b></template>\n')
  })

  it('un cambio nuevo después de deshacer vacía el rehacer', async () => {
    await create()
    await call('POST', '/__dsb/undo')
    await call('POST', '/__dsb/group', { loc: loc('src/Host.vue', '<main'), group: 'bg', value: 'surface' })
    expect((await call('GET', '/__dsb/history')).json).toEqual({ undo: 1, redo: 0 })
  })
})

describe('regresión: las ediciones de siempre siguen funcionando', () => {
  it('POST /group escribe y /undo /redo lo restauran', async () => {
    const at = loc('src/Host.vue', '<main')
    const w = await call('POST', '/__dsb/group', { loc: at, group: 'px', value: '6' })
    expect(w.json).toMatchObject({ ok: true, file: 'src/Host.vue' })
    expect(read('src/Host.vue')).toContain('<main class="px-6 py-4">')

    expect((await call('POST', '/__dsb/undo')).json.ok).toBe(true)
    expect(read('src/Host.vue')).toBe(HOST)
    expect((await call('POST', '/__dsb/redo')).json.ok).toBe(true)
    expect(read('src/Host.vue')).toContain('<main class="px-6 py-4">')
  })

  it('deshacer con el historial vacío no falla', async () => {
    const u = await call('POST', '/__dsb/undo')
    expect(u.json).toMatchObject({ ok: false, reason: 'No hay nada que deshacer.' })
  })
})

describe('GET /folders', () => {
  it('lista las carpetas editables y sus subcarpetas', async () => {
    fs.mkdirSync(file('src/features/auth'), { recursive: true })
    fs.mkdirSync(file('src/mala carpeta'), { recursive: true })
    const r = await call('GET', '/__dsb/folders')
    expect(r.json.folders).toEqual(['src', 'src/components', 'src/features', 'src/features/auth'])
  })
})

describe('POST /element', () => {
  const add = (at: string, element: unknown) => call('POST', '/__dsb/element', { loc: at, element })

  it('escribe el elemento, enseña la línea y entra en el historial', async () => {
    const r = await add(loc('src/Host.vue', '<main'), { tag: 'p', text: 'Hola', classes: ['text-sm'] })
    expect(r.json).toMatchObject({ ok: true, file: 'src/Host.vue', before: '', after: '<p class="text-sm">Hola</p>' })
    expect(read('src/Host.vue')).toContain('    <AppButton />\n    <p class="text-sm">Hola</p>\n  </main>')
    expect((await call('GET', '/__dsb/history')).json).toEqual({ undo: 1, redo: 0 })
  })

  it('se puede deshacer y rehacer', async () => {
    await add(loc('src/Host.vue', '<main'), { tag: 'p', text: 'Hola' })
    const after = read('src/Host.vue')
    expect((await call('POST', '/__dsb/undo')).json.ok).toBe(true)
    expect(read('src/Host.vue')).toBe(HOST)
    expect((await call('POST', '/__dsb/redo')).json.ok).toBe(true)
    expect(read('src/Host.vue')).toBe(after)
  })

  it('cuando no puede, no escribe nada y ofrece el prompt para el agente', async () => {
    write('src/Auto.vue', '<template>\n  <div />\n</template>\n')
    const r = await add(loc('src/Auto.vue', '<div'), { tag: 'p' })
    expect(r.json).toMatchObject({ ok: false, needsAgent: true })
    expect(read('src/Auto.vue')).toBe('<template>\n  <div />\n</template>\n')
    expect((await call('GET', '/__dsb/history')).json.undo).toBe(0)
  })

  it('rechaza clases fuera de los tokens sin escribir', async () => {
    const r = await add(loc('src/Host.vue', '<main'), { tag: 'p', classes: ['bg-red-500'] })
    expect(r.json.ok).toBe(false)
    expect(r.json.reason).toMatch(/no es un token/)
    expect(read('src/Host.vue')).toBe(HOST)
  })

  it('403 fuera de las carpetas editables y 400 con un cuerpo inválido', async () => {
    write('lib/Other.vue', HOST)
    expect((await add('lib/Other.vue:6:3', { tag: 'p' })).status).toBe(403)
    expect((await add(loc('src/Host.vue', '<main'), { text: 'sin tag' })).status).toBe(400)
    expect((await add(loc('src/Host.vue', '<main'), { tag: 'p', classes: 'no' })).status).toBe(400)
    expect((await add('basura', { tag: 'p' })).status).toBe(400)
  })

  it('flujo completo desde cero: crear el componente, construirle la estructura y deshacerlo todo', async () => {
    const scratch = { name: 'InfoCard', dir: 'src/components', tag: 'div', slot: false, classes: ['rounded-lg', 'bg-surface', 'p-4'], props: [] }
    expect((await call('POST', '/__dsb/create-component', { spec: scratch })).json.ok).toBe(true)

    const rootLoc = () => loc('src/components/InfoCard.vue', '<div')
    expect((await add(rootLoc(), { tag: 'h3', text: 'Título', classes: ['text-lg'] })).json.ok).toBe(true)
    expect((await add(rootLoc(), { tag: 'p', text: 'Descripción' })).json.ok).toBe(true)

    expect(read('src/components/InfoCard.vue')).toBe(
      '<template>\n  <div class="rounded-lg bg-surface p-4">\n    <h3 class="text-lg">Título</h3>\n    <p>Descripción</p>\n  </div>\n</template>\n',
    )
    expect((await call('GET', '/__dsb/history')).json.undo).toBe(3)

    for (let i = 0; i < 3; i++) expect((await call('POST', '/__dsb/undo')).json.ok).toBe(true)
    expect(exists('src/components/InfoCard.vue')).toBe(false)
  })
})

describe('POST /instances', () => {
  const LOGIN = `<script setup lang="ts">
import AppButton from './AppButton.vue'
</script>

<template>
  <form>
    <AppButton intent="danger" block :size="compact ? 'sm' : 'md'">Entrar</AppButton>
    <AppButton>Otro</AppButton>
  </form>
</template>
`

  it('devuelve el nombre y las props escritas de varias instancias en una sola petición', async () => {
    write('src/Login.vue', LOGIN)
    const a = loc('src/Login.vue', '<AppButton intent')
    const b = loc('src/Login.vue', '<AppButton>Otro')
    const r = await call('POST', '/__dsb/instances', { locs: [a, b, a] })
    expect(r.json.instances[a]).toEqual({
      name: 'AppButton',
      values: { intent: 'danger', block: true },
      dynamic: { size: "compact ? 'sm' : 'md'" },
    })
    expect(r.json.instances[b]).toEqual({ name: 'AppButton', values: {}, dynamic: {} })
    expect(Object.keys(r.json.instances)).toHaveLength(2) // la repetida se pide una vez
  })

  it('un fallo en una ubicación no tumba las demás', async () => {
    write('src/Login.vue', LOGIN)
    write('lib/Fuera.vue', LOGIN)
    const ok = loc('src/Login.vue', '<AppButton>Otro')
    const r = await call('POST', '/__dsb/instances', {
      locs: [ok, 'basura', 'src/Login.vue:99:1', loc('src/Login.vue', '<form'), 'lib/Fuera.vue:7:5'],
    })
    expect(r.status).toBe(200)
    expect(r.json.instances[ok].name).toBe('AppButton')
    expect(r.json.instances.basura.error).toMatch(/inválido/)
    expect(r.json.instances['src/Login.vue:99:1'].error).toMatch(/No encuentro la instancia/)
    expect(r.json.instances[loc('src/Login.vue', '<form')].error).toMatch(/No encuentro la instancia/) // un elemento, no un componente
    expect(r.json.instances['lib/Fuera.vue:7:5'].error).toMatch(/fuera de las carpetas editables/)
  })

  it('400 con un cuerpo inválido o demasiado grande', async () => {
    expect((await call('POST', '/__dsb/instances', {})).status).toBe(400)
    expect((await call('POST', '/__dsb/instances', { locs: 'x' })).status).toBe(400)
    expect((await call('POST', '/__dsb/instances', { locs: [1] })).status).toBe(400)
    expect((await call('POST', '/__dsb/instances', { locs: Array(301).fill('src/Host.vue:1:1') })).status).toBe(400)
  })
})

describe('GET /source', () => {
  const source = (at: string) => call('GET', `/__dsb/source?loc=${encodeURIComponent(at)}`)

  it('devuelve el archivo completo y el rango de líneas del elemento', async () => {
    const r = await source(loc('src/Host.vue', '<main'))
    expect(r.json).toEqual({ file: 'src/Host.vue', code: HOST, hash: createHash('sha1').update(HOST).digest('hex'), line: 6, endLine: 8, found: true })
  })

  it('un elemento de una sola línea tiene el mismo principio y final', async () => {
    const r = await source(loc('src/Host.vue', '<AppButton />'))
    expect(r.json).toMatchObject({ line: 7, endLine: 7, found: true })
  })

  it('si el elemento ya no está, devuelve el archivo igualmente con found: false', async () => {
    const r = await source('src/Host.vue:99:1')
    expect(r.json).toMatchObject({ file: 'src/Host.vue', code: HOST, line: 99, endLine: 99, found: false })
  })

  it('400 con una ubicación inválida y 403 fuera de las carpetas editables', async () => {
    expect((await source('basura')).status).toBe(400)
    write('lib/Fuera.vue', HOST)
    expect((await source('lib/Fuera.vue:6:3')).status).toBe(403)
    expect((await source('src/NoExiste.vue:1:1')).status).toBe(500) // el archivo no existe
  })
})

describe('línea del cambio', () => {
  it('una edición de clases dice en qué línea ha escrito', async () => {
    const r = await call('POST', '/__dsb/group', { loc: loc('src/Host.vue', '<main'), group: 'px', value: '6' })
    expect(r.json).toMatchObject({ ok: true, line: 6 })
  })

  it('insertar un elemento dice la línea del elemento nuevo', async () => {
    const r = await call('POST', '/__dsb/element', { loc: loc('src/Host.vue', '<main'), element: { tag: 'p', text: 'Hola' } })
    expect(r.json).toMatchObject({ ok: true, line: 8 })
    expect(read('src/Host.vue').split('\n')[7]).toBe('    <p>Hola</p>')
  })

  it('deshacer y rehacer indican la misma línea', async () => {
    await call('POST', '/__dsb/group', { loc: loc('src/Host.vue', '<main'), group: 'px', value: '6' })
    expect((await call('POST', '/__dsb/undo')).json).toMatchObject({ ok: true, line: 6 })
    expect((await call('POST', '/__dsb/redo')).json).toMatchObject({ ok: true, line: 6 })
  })

  it('un paso con varios archivos (crear + insertar) no inventa una línea', async () => {
    const spec = { name: 'AppBadge', dir: 'src/components', tag: 'span', slot: false, classes: [], props: [] }
    await call('POST', '/__dsb/create-component', { spec, insertAt: loc('src/Host.vue', '<main') })
    expect((await call('POST', '/__dsb/undo')).json.line).toBeUndefined()
  })
})
