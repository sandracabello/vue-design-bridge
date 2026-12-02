import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import designBridge, { type DesignBridgeOptions } from '../design-bridge/server/plugin'
import { classifyFile, describeFiles } from '../design-bridge/server/files'

const BUTTON = `<script setup lang="ts">
defineProps<{ intent?: 'primary' | 'danger'; block?: boolean; label?: string }>()
</script>
<template><button class="px-4"><slot /></button></template>
`
const PLAIN = '<template><main class="p-4">hola</main></template>\n'

describe('classifyFile', () => {
  it('lo que está en views/ o pages/ es una vista', () => {
    expect(classifyFile('src/views/Home.vue')).toBe('view')
    expect(classifyFile('src/pages/About.vue')).toBe('view')
  })

  it('el resto son componentes', () => {
    expect(classifyFile('src/components/AppButton.vue')).toBe('component')
    expect(classifyFile('src/App.vue')).toBe('component')
  })

  it('cuenta también las subcarpetas de una vista', () => {
    expect(classifyFile('src/views/shop/Cart.vue')).toBe('view')
    expect(classifyFile('app/frontend/pages/Products/Show.vue')).toBe('view')
  })

  it('no confunde un nombre de fichero con una carpeta', () => {
    expect(classifyFile('src/components/views.vue')).toBe('component')
    expect(classifyFile('src/components/Pages.vue')).toBe('component')
  })

  it('ignora mayúsculas y barras sobrantes en la configuración', () => {
    expect(classifyFile('src/Views/Home.vue')).toBe('view')
    expect(classifyFile('src/screens/Home.vue', ['/screens/'])).toBe('view')
  })

  it('con carpetas propias, las de por defecto dejan de contar', () => {
    expect(classifyFile('src/views/Home.vue', ['screens'])).toBe('component')
  })
})

describe('describeFiles', () => {
  it('devuelve nombre, carpeta, tipo y props de cada fichero', () => {
    const [button] = describeFiles([{ file: 'src/components/AppButton.vue', source: BUTTON }])
    expect(button.name).toBe('AppButton')
    expect(button.folder).toBe('src/components')
    expect(button.kind).toBe('component')
    expect(button.props.map((p) => p.name)).toEqual(['intent', 'block', 'label'])
    expect(button.props[0]).toMatchObject({ kind: 'enum', options: ['primary', 'danger'] })
    expect(button.props[1].kind).toBe('boolean')
    expect(button.error).toBeUndefined()
  })

  it('un componente sin defineProps tiene la lista de props vacía', () => {
    expect(describeFiles([{ file: 'src/views/Home.vue', source: PLAIN }])[0].props).toEqual([])
  })

  it('un fichero en la raíz no tiene carpeta', () => {
    expect(describeFiles([{ file: 'App.vue', source: PLAIN }])[0]).toMatchObject({ name: 'App', folder: '' })
  })

  it('ordena por carpeta y después por nombre', () => {
    const files = describeFiles([
      { file: 'src/views/B.vue', source: PLAIN },
      { file: 'src/components/Z.vue', source: PLAIN },
      { file: 'src/views/A.vue', source: PLAIN },
      { file: 'src/components/M.vue', source: PLAIN },
    ])
    expect(files.map((f) => f.file)).toEqual(['src/components/M.vue', 'src/components/Z.vue', 'src/views/A.vue', 'src/views/B.vue'])
  })

  it('un fichero que no se puede analizar no rompe el listado: lleva su error y el resto sigue', () => {
    const broken = '<script setup lang="ts">\ndefineProps<{ a: \n</script>\n<template><i /></template>\n'
    const files = describeFiles([
      { file: 'src/components/Broken.vue', source: broken },
      { file: 'src/components/Fine.vue', source: BUTTON },
    ])
    expect(files).toHaveLength(2)
    const b = files.find((f) => f.name === 'Broken')!
    expect(b.props).toEqual([])
    expect(b.error).toBeTruthy()
    expect(files.find((f) => f.name === 'Fine')!.props.length).toBe(3)
  })
})

describe('GET /__dsb/files', () => {
  let root: string
  const file = (rel: string) => path.join(root, rel)
  const put = (rel: string, content: string) => {
    fs.mkdirSync(path.dirname(file(rel)), { recursive: true })
    fs.writeFileSync(file(rel), content)
  }

  const get = (opts: DesignBridgeOptions = {}) => {
    const plugin = designBridge({ include: ['src/'], themeFile: 'src/style.css', ...opts }) as any
    plugin.configResolved({ root, command: 'serve' })
    let middleware: (req: any, res: any) => void
    plugin.configureServer({ middlewares: { use: (p: string, fn: typeof middleware) => { if (p === '/__dsb') middleware = fn } } })
    return new Promise<{ status: number; json: any }>((resolve) => {
      const req: any = new EventEmitter()
      req.method = 'GET'
      req.url = '/files'
      req.headers = {}
      const res: any = {
        statusCode: 200,
        setHeader() {},
        end: (s: string) => resolve({ status: res.statusCode, json: JSON.parse(s) }),
      }
      middleware(req, res)
      setImmediate(() => req.emit('end'))
    })
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-files-'))
    put('src/style.css', '@theme {}\n')
    put('src/App.vue', PLAIN)
    put('src/components/AppButton.vue', BUTTON)
    put('src/components/ui/Chip.vue', PLAIN)
    put('src/views/Home.vue', PLAIN)
    put('src/pages/About.vue', PLAIN)
    put('src/components/notes.txt', 'no es un .vue')
    put('node_modules/pkg/Evil.vue', PLAIN)
  })

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  it('lista los .vue del proyecto, también los de subcarpetas, con su tipo', async () => {
    const r = await get()
    expect(r.status).toBe(200)
    const byFile = Object.fromEntries(r.json.files.map((f: any) => [f.file, f.kind]))
    expect(byFile).toEqual({
      'src/App.vue': 'component',
      'src/components/AppButton.vue': 'component',
      'src/components/ui/Chip.vue': 'component',
      'src/pages/About.vue': 'view',
      'src/views/Home.vue': 'view',
    })
  })

  it('incluye las props de cada componente', async () => {
    const r = await get()
    const button = r.json.files.find((f: any) => f.name === 'AppButton')
    expect(button.props.map((p: any) => p.name)).toEqual(['intent', 'block', 'label'])
  })

  it('cada fichero lleva la URL con la que Vite lo sirve', async () => {
    const r = await get()
    const urls = Object.fromEntries(r.json.files.map((f: any) => [f.file, f.url]))
    expect(urls['src/components/AppButton.vue']).toBe('/src/components/AppButton.vue')
    expect(urls['src/views/Home.vue']).toBe('/src/views/Home.vue')
  })

  it('con `root`, un fichero fuera de la raíz de Vite se sirve con /@fs/', async () => {
    const vite = file('app/frontend')
    fs.mkdirSync(vite, { recursive: true })
    const plugin = designBridge({ include: ['src/'], themeFile: 'src/style.css', root: '../..' }) as any
    plugin.configResolved({ root: vite, command: 'serve' })
    let middleware: (req: any, res: any) => void
    plugin.configureServer({ middlewares: { use: (p: string, fn: typeof middleware) => { if (p === '/__dsb') middleware = fn } } })
    const r = await new Promise<any>((resolve) => {
      const req: any = new EventEmitter()
      req.method = 'GET'
      req.url = '/files'
      req.headers = {}
      const res: any = { statusCode: 200, setHeader() {}, end: (s: string) => resolve(JSON.parse(s)) }
      middleware(req, res)
      setImmediate(() => req.emit('end'))
    })
    const home = r.files.find((f: any) => f.name === 'Home')
    expect(home.url).toBe(`/@fs/${file('src/views/Home.vue').replace(/^\//, '')}`)
  })

  it('solo lista las carpetas editables: no entra en node_modules ni en carpetas fuera de `include`', async () => {
    const r = await get()
    expect(r.json.files.some((f: any) => f.file.includes('node_modules'))).toBe(false)
    expect(r.json.files.some((f: any) => f.file.includes('Evil'))).toBe(false)
  })

  it('respeta la opción `views`', async () => {
    const r = await get({ views: ['components'] })
    const byName = Object.fromEntries(r.json.files.map((f: any) => [f.name, f.kind]))
    expect(byName.AppButton).toBe('view')
    expect(byName.Home).toBe('component')
  })
})
