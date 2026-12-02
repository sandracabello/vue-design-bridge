import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import designBridge, { type DesignBridgeOptions } from '../design-bridge/server/plugin'

/**
 * El plugin no puede dar por hecha la arquitectura de ficheros. Aquí se monta un proyecto con
 * arquitectura por features (carpetas profundas, alias `@/`, el CSS de tokens fuera de
 * `src/style.css`) y se comprueba que el plugin lo lee tal cual, sin configuración especial.
 */

const THEME = `@import "tailwindcss";
@theme {
  --color-*: initial;
  --color-primary: #4b3fe0;
  --color-surface: #ffffff;
  --radius-md: 0.625rem;
  --text-sm: 0.875rem;
}
`

const BADGE = `<script setup lang="ts">
defineProps<{ tone?: 'neutral' | 'danger'; label: string }>()
</script>
<template><span class="px-2 text-sm">{{ label }}</span></template>
`

const CART_VIEW = `<script setup lang="ts">
import AppBadge from '@/shared/ui/AppBadge.vue'
import CartItem from '../components/CartItem.vue'
</script>

<template>
  <section class="p-4">
    <AppBadge tone="neutral" label="2 productos" />
    <CartItem />
  </section>
</template>
`

const PLAIN = '<template><div class="p-2">x</div></template>\n'

const FILES: Record<string, string> = {
  'src/app/styles/theme.css': THEME,
  'src/app/main.ts': "import './styles/theme.css'\n",
  'src/shared/ui/AppBadge.vue': BADGE,
  'src/features/cart/views/CartView.vue': CART_VIEW,
  'src/features/cart/components/CartItem.vue': PLAIN,
  'src/features/cart/components/ui/QtyStepper.vue': PLAIN, // 5 niveles bajo src
  'src/features/catalog/pages/CatalogPage.vue': PLAIN,
  'src/features/catalog/components/ProductTile.vue': PLAIN,
  'src/features/legacy.v1/components/Old.vue': PLAIN, // carpeta con punto
  'src/features/_drafts/Draft.vue': PLAIN,
}

let root: string
const file = (rel: string) => path.join(root, rel)
const read = (rel: string) => fs.readFileSync(file(rel), 'utf8')

function loc(rel: string, needle: string) {
  const src = read(rel)
  const idx = src.indexOf(needle)
  const before = src.slice(0, idx)
  return `${rel}:${before.split('\n').length}:${idx - before.lastIndexOf('\n')}`
}

/** Monta el plugin como lo haría Vite, con el alias `@` → src que tendría un proyecto así */
function setup(opts: DesignBridgeOptions = {}, withAlias = true) {
  const plugin = designBridge({ include: ['src/'], ...opts }) as any
  plugin.configResolved({
    root,
    command: 'serve',
    resolve: { alias: withAlias ? [{ find: '@', replacement: path.join(root, 'src') }] : [] },
  })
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
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-arch-'))
  for (const [rel, content] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(file(rel)), { recursive: true })
    fs.writeFileSync(file(rel), content)
  }
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

describe('arquitectura por features', () => {
  it('encuentra todos los .vue, también los de carpetas profundas o con nombres raros', async () => {
    const r = await setup()('GET', '/files')
    expect(r.json.files.map((f: any) => f.file).sort()).toEqual(
      [
        'src/features/_drafts/Draft.vue',
        'src/features/cart/components/CartItem.vue',
        'src/features/cart/components/ui/QtyStepper.vue',
        'src/features/cart/views/CartView.vue',
        'src/features/catalog/components/ProductTile.vue',
        'src/features/catalog/pages/CatalogPage.vue',
        'src/features/legacy.v1/components/Old.vue',
        'src/shared/ui/AppBadge.vue',
      ].sort(),
    )
  })

  it('clasifica como vistas las de views/ y pages/, esté la carpeta donde esté', async () => {
    const r = await setup()('GET', '/files')
    const kind = (name: string) => r.json.files.find((f: any) => f.name === name).kind
    expect(kind('CartView')).toBe('view')
    expect(kind('CatalogPage')).toBe('view')
    expect(kind('CartItem')).toBe('component')
    expect(kind('QtyStepper')).toBe('component')
  })

  it('con otra convención (screens/), basta con la opción `views`', async () => {
    fs.mkdirSync(file('src/features/home/screens'), { recursive: true })
    fs.writeFileSync(file('src/features/home/screens/Landing.vue'), PLAIN)
    const r = await setup({ views: ['screens'] })('GET', '/files')
    expect(r.json.files.find((f: any) => f.name === 'Landing').kind).toBe('view')
    expect(r.json.files.find((f: any) => f.name === 'CartView').kind).toBe('component')
  })

  it('el CSS de tokens se encuentra solo, aunque no sea src/style.css', async () => {
    const r = await setup()('GET', '/token-model')
    expect(r.status).toBe(200)
    expect(r.json.file).toBe('src/app/styles/theme.css')
  })

  it('un themeFile explícito manda sobre la detección', async () => {
    fs.writeFileSync(file('src/otro.css'), THEME)
    expect((await setup({ themeFile: 'src/otro.css' })('GET', '/token-model')).json.file).toBe('src/otro.css')
  })

  it('las carpetas donde crear un componente incluyen las profundas', async () => {
    const r = await setup()('GET', '/folders')
    expect(r.json.folders).toContain('src/features/cart/components/ui')
  })

  it('un componente nuevo se puede crear dentro de una feature', async () => {
    const r = await setup()('POST', '/create-component', {
      spec: { name: 'CartTotal', dir: 'src/features/cart/components', tag: 'div', slot: false, classes: ['p-2'], props: [] },
      insertAt: null,
    })
    expect(r.json.ok).toBe(true)
    expect(fs.existsSync(file('src/features/cart/components/CartTotal.vue'))).toBe(true)
  })
})

describe('imports con alias (@/…): lo habitual en una arquitectura por features', () => {
  const instanceLoc = () => loc('src/features/cart/views/CartView.vue', '<AppBadge')

  it('lee las props del componente importado con `@/`', async () => {
    const r = await setup()('GET', `/instance?loc=${encodeURIComponent(instanceLoc())}`)
    expect(r.status).toBe(200)
    expect(r.json.name).toBe('AppBadge')
    expect(r.json.props.map((p: any) => p.name)).toEqual(['tone', 'label'])
  })

  it('cambiar una prop de esa instancia escribe en el padre', async () => {
    const r = await setup()('POST', '/prop', { loc: instanceLoc(), name: 'tone', value: 'danger' })
    expect(r.json.ok).toBe(true)
    expect(read('src/features/cart/views/CartView.vue')).toContain('tone="danger"')
  })

  it('los imports relativos siguen funcionando', async () => {
    const src = read('src/features/cart/views/CartView.vue').replace('<CartItem />', '<CartItem />')
    expect(src).toContain("'../components/CartItem.vue'")
    const r = await setup()('GET', `/instance?loc=${encodeURIComponent(loc('src/features/cart/views/CartView.vue', '<CartItem'))}`)
    expect(r.status).toBe(200)
    expect(r.json.name).toBe('CartItem')
  })

  it('sin alias configurado, un `@/` no se puede resolver y no se inventa nada', async () => {
    const r = await setup({}, false)('GET', `/instance?loc=${encodeURIComponent(instanceLoc())}`)
    expect(r.json.props ?? []).toEqual([])
  })

  it('un alias que apunta a otra carpeta (~components → src/shared/ui) también vale', async () => {
    fs.writeFileSync(
      file('src/features/cart/views/CartView.vue'),
      CART_VIEW.replace('@/shared/ui/AppBadge.vue', '~ui/AppBadge.vue'),
    )
    const plugin = designBridge({ include: ['src/'] }) as any
    plugin.configResolved({ root, command: 'serve', resolve: { alias: [{ find: '~ui', replacement: path.join(root, 'src/shared/ui') }] } })
    let mw: any
    plugin.configureServer({ middlewares: { use: (p: string, fn: any) => { if (p === '/__dsb') mw = fn } } })
    const r: any = await new Promise((resolve) => {
      const req: any = new EventEmitter()
      Object.assign(req, { method: 'GET', url: `/instance?loc=${encodeURIComponent(instanceLoc())}`, headers: {} })
      mw(req, { statusCode: 200, setHeader() {}, end: (s: string) => resolve(JSON.parse(s)) })
      setImmediate(() => req.emit('end'))
    })
    expect(r.name).toBe('AppBadge')
    expect(r.props.map((p: any) => p.name)).toEqual(['tone', 'label'])
  })

  it('un alias con expresión regular (como los de Vite) también vale', async () => {
    const plugin = designBridge({ include: ['src/'] }) as any
    plugin.configResolved({ root, command: 'serve', resolve: { alias: [{ find: /^@\//, replacement: path.join(root, 'src') + '/' }] } })
    let mw: any
    plugin.configureServer({ middlewares: { use: (p: string, fn: any) => { if (p === '/__dsb') mw = fn } } })
    const r: any = await new Promise((resolve) => {
      const req: any = new EventEmitter()
      Object.assign(req, { method: 'GET', url: `/instance?loc=${encodeURIComponent(instanceLoc())}`, headers: {} })
      mw(req, { statusCode: 200, setHeader() {}, end: (s: string) => resolve(JSON.parse(s)) })
      setImmediate(() => req.emit('end'))
    })
    expect(r.name).toBe('AppBadge')
  })
})

describe('código fuera de `src/` (otra raíz de fuentes)', () => {
  it('un proyecto con el código en resources/js y el CSS en resources/css (estilo Laravel)', async () => {
    fs.rmSync(file('src'), { recursive: true })
    fs.mkdirSync(file('resources/js/Pages/Shop'), { recursive: true })
    fs.mkdirSync(file('resources/js/Components'), { recursive: true })
    fs.mkdirSync(file('resources/css'), { recursive: true })
    fs.writeFileSync(file('resources/js/Pages/Shop/Index.vue'), PLAIN)
    fs.writeFileSync(file('resources/js/Components/Card.vue'), PLAIN)
    fs.writeFileSync(file('resources/css/app.css'), THEME)

    const call = setup({ include: ['resources/js/'] }, false)
    const files = (await call('GET', '/files')).json.files
    expect(files.map((f: any) => f.file).sort()).toEqual(['resources/js/Components/Card.vue', 'resources/js/Pages/Shop/Index.vue'])
    expect(files.find((f: any) => f.name === 'Index').kind).toBe('view') // Pages/ también es de vistas
    // El CSS no está bajo `include`: se encuentra en el resto del proyecto
    expect((await call('GET', '/token-model')).json.file).toBe('resources/css/app.css')
  })

  it('el CSS de tokens no se busca en node_modules ni en carpetas pesadas', async () => {
    fs.rmSync(file('src/app/styles/theme.css'))
    fs.mkdirSync(file('node_modules/pkg'), { recursive: true })
    fs.mkdirSync(file('vendor/x'), { recursive: true })
    fs.writeFileSync(file('node_modules/pkg/theme.css'), THEME)
    fs.writeFileSync(file('vendor/x/theme.css'), THEME)
    // Sin tokens reales en el proyecto, no debe «encontrar» los de una dependencia: es un error, no un fichero
    const r = await setup()('GET', '/token-model')
    expect(r.json.ok).toBe(false)
    expect(r.json.file).toBeUndefined()
  })

  it('con el código en una carpeta que no existe, el listado sale vacío y no falla', async () => {
    const r = await setup({ include: ['app/frontend/'] })('GET', '/files')
    expect(r.json.files).toEqual([])
  })

  it('con varias raíces de fuentes a la vez, las junta', async () => {
    fs.mkdirSync(file('packages/ui'), { recursive: true })
    fs.writeFileSync(file('packages/ui/Button.vue'), PLAIN)
    const r = await setup({ include: ['src/', 'packages/'] })('GET', '/files')
    const names = r.json.files.map((f: any) => f.file)
    expect(names).toContain('packages/ui/Button.vue')
    expect(names).toContain('src/shared/ui/AppBadge.vue')
  })

  it('un include dentro de otro no duplica los ficheros', async () => {
    const r = await setup({ include: ['src/', 'src/features/'] })('GET', '/files')
    const names = r.json.files.map((f: any) => f.file)
    expect(new Set(names).size).toBe(names.length)
  })
})
