import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import designBridge, { type DesignBridgeOptions } from '../design-bridge/server/plugin'
import { findThemeFile } from '../design-bridge/server/project'

/**
 * El plugin no puede dar por hecha la arquitectura de ficheros. Aquí se monta un proyecto con
 * arquitectura por features (carpetas profundas, el CSS del tema fuera de `src/style.css`) y se
 * comprueba que el plugin lo lee tal cual, sin configuración especial.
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

/** Monta el plugin como lo haría Vite */
function setup(opts: DesignBridgeOptions = {}) {
  const plugin = designBridge({ include: ['src/'], ...opts }) as any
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

  it('el CSS del tema se encuentra solo, aunque no sea src/style.css', () => {
    expect(findThemeFile(root, ['src/'])).toBe('src/app/styles/theme.css')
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
    expect(findThemeFile(root, ['resources/js/'])).toBe('resources/css/app.css')
  })

  it('el CSS del tema no se busca en node_modules ni en carpetas pesadas', () => {
    fs.rmSync(file('src/app/styles/theme.css'))
    fs.mkdirSync(file('node_modules/pkg'), { recursive: true })
    fs.mkdirSync(file('vendor/x'), { recursive: true })
    fs.writeFileSync(file('node_modules/pkg/theme.css'), THEME)
    fs.writeFileSync(file('vendor/x/theme.css'), THEME)
    // Sin un tema real en el proyecto, no debe «encontrar» el de una dependencia
    expect(findThemeFile(root, ['src/'])).toBeNull()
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
