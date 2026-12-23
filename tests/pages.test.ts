import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import designBridge, { type DesignBridgeOptions } from '../design-bridge/server/plugin'
import { renderHtml, shellHtml, SHELL_PATH, RENDER_PATH } from '../design-bridge/server/pages'

describe('shellHtml', () => {
  it('carga el módulo del workbench y no lleva el panel inyectado', () => {
    const html = shellHtml()
    expect(html).toContain('<div id="workbench"></div>')
    expect(html).toContain('client/workbench/main.ts')
    expect(html).not.toContain('mountDesignBridge')
  })
})

describe('renderHtml', () => {
  it('importa los CSS en orden y el runtime el último, para que el componente nazca con estilos', () => {
    const html = renderHtml({ styles: ['/src/a.css', '/src/b.css'], setup: null })
    const a = html.indexOf('/src/a.css')
    const b = html.indexOf('/src/b.css')
    const runtime = html.indexOf('client/render.ts')
    expect(a).toBeGreaterThan(-1)
    expect(a).toBeLessThan(b)
    expect(b).toBeLessThan(runtime)
  })

  it('lleva el punto de montaje y la configuración en un bloque JSON', () => {
    const html = renderHtml({ styles: [], setup: '/design-bridge.setup.ts' })
    expect(html).toContain('<div id="app"></div>')
    const raw = html.match(/<script type="application\/json" id="dsb-render-config">(.*?)<\/script>/)![1]
    expect(JSON.parse(raw)).toEqual({ setup: '/design-bridge.setup.ts' })
  })

  it('sin setup, la configuración lo dice con null', () => {
    const html = renderHtml({ styles: [], setup: null })
    const raw = html.match(/id="dsb-render-config">(.*?)<\/script>/)![1]
    expect(JSON.parse(raw)).toEqual({ setup: null })
  })

  it('una ruta con `</script>` no puede cerrar el bloque de configuración', () => {
    const html = renderHtml({ styles: [], setup: '/x</script><script>alert(1)//' })
    expect(html).not.toContain('</script><script>alert(1)')
    const raw = html.match(/id="dsb-render-config">(.*?)<\/script>/)![1]
    expect(JSON.parse(raw).setup).toBe('/x</script><script>alert(1)//')
  })
})

describe('páginas del workbench servidas por el plugin', () => {
  let root: string
  const file = (rel: string) => path.join(root, rel)
  const put = (rel: string, content = '') => {
    fs.mkdirSync(path.dirname(file(rel)), { recursive: true })
    fs.writeFileSync(file(rel), content)
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-pages-'))
    put('src/style.css', '@theme {}\n')
  })
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  /** Monta el plugin con un servidor falso: guarda los middlewares y la llamada a transformIndexHtml */
  function setup(opts: DesignBridgeOptions = {}, viteRoot = root) {
    const plugin = designBridge({ include: ['src/'], themeFile: 'src/style.css', ...opts }) as any
    plugin.configResolved({ root: viteRoot, command: 'serve' })
    const mounted: Record<string, any> = {}
    const transform = vi.fn(async (_url: string, html: string) => `<!--vite-->${html}`)
    plugin.configureServer({ middlewares: { use: (p: string, fn: any) => (mounted[p] = fn) }, transformIndexHtml: transform })

    const get = (url: string, method = 'GET') =>
      new Promise<{ status: number; headers: Record<string, string>; body: string; next: boolean }>((resolve) => {
        const headers: Record<string, string> = {}
        const res: any = {
          statusCode: 200,
          setHeader: (k: string, v: string) => (headers[k.toLowerCase()] = v),
          end: (body: string) => resolve({ status: res.statusCode, headers, body, next: false }),
        }
        // Connect recorta el prefijo con el que se monta el middleware: `/__design-bridge/render` llega como `/render`
        mounted[SHELL_PATH]({ method, url, headers: {} }, res, () => resolve({ status: 0, headers, body: '', next: true }))
      })
    return { plugin, get, transform }
  }

  const configOf = (body: string) => JSON.parse(body.match(/id="dsb-render-config">(.*?)<\/script>/)![1])

  it('sirve el shell en la raíz del workbench, pasado por Vite', async () => {
    const { get, transform } = setup()
    const r = await get('/')
    expect(r.status).toBe(200)
    expect(r.headers['content-type']).toBe('text/html')
    expect(r.headers['cache-control']).toBe('no-cache')
    expect(r.body).toContain('<!--vite-->')
    expect(r.body).toContain('id="workbench"')
    expect(transform).toHaveBeenCalledWith(SHELL_PATH, expect.any(String))
  })

  it('también responde sin la barra final', async () => {
    const { get } = setup()
    expect((await get('')).body).toContain('id="workbench"')
  })

  it('sirve la página de render, pasada por Vite', async () => {
    const { get, transform } = setup()
    const r = await get('/render?file=src%2Fcomponents%2FAppButton.vue')
    expect(r.status).toBe(200)
    expect(r.body).toContain('<!--vite-->')
    expect(r.body).toContain('id="app"')
    expect(transform).toHaveBeenCalledWith(RENDER_PATH, expect.any(String))
  })

  it('el CSS por defecto es el de los tokens', async () => {
    const { get } = setup()
    expect((await get('/render')).body).toContain('"/src/style.css"')
  })

  it('la opción `styles` sustituye al CSS por defecto', async () => {
    put('src/theme.css')
    put('src/extra.css')
    const { get } = setup({ styles: ['src/theme.css', 'src/extra.css'] })
    const body = (await get('/render')).body
    expect(body).toContain('"/src/theme.css"')
    expect(body).toContain('"/src/extra.css"')
    expect(body).not.toContain('"/src/style.css"')
  })

  it('sin fichero de setup, la configuración lo dice con null', async () => {
    const { get } = setup()
    expect(configOf((await get('/render')).body)).toEqual({ setup: null })
  })

  it('detecta design-bridge.setup.ts en la raíz del proyecto', async () => {
    put('design-bridge.setup.ts', 'export default () => {}')
    const { get } = setup()
    expect(configOf((await get('/render')).body)).toEqual({ setup: '/design-bridge.setup.ts' })
  })

  it('detecta también la versión .js', async () => {
    put('design-bridge.setup.js', 'export default () => {}')
    const { get } = setup()
    expect(configOf((await get('/render')).body).setup).toBe('/design-bridge.setup.js')
  })

  it('la opción `setup` indica otro fichero', async () => {
    put('src/dev/context.ts', 'export default () => {}')
    const { get } = setup({ setup: 'src/dev/context.ts' })
    expect(configOf((await get('/render')).body).setup).toBe('/src/dev/context.ts')
  })

  it('si el fichero de `setup` no existe, se renderiza sin contexto en vez de fallar', async () => {
    const { get } = setup({ setup: 'src/no-existe.ts' })
    const r = await get('/render')
    expect(r.status).toBe(200)
    expect(configOf(r.body).setup).toBeNull()
  })

  it('con `root`, lo que queda fuera de la raíz de Vite se sirve con /@fs/', async () => {
    const vite = file('app/frontend')
    fs.mkdirSync(vite, { recursive: true })
    put('design-bridge.setup.ts', 'export default () => {}')
    const { get } = setup({ root: '../..' }, vite)
    const body = (await get('/render')).body
    expect(body).toContain(`"/@fs/${file('src/style.css').replace(/^\//, '')}"`)
    expect(configOf(body).setup).toBe(`/@fs/${file('design-bridge.setup.ts').replace(/^\//, '')}`)
  })

  it('deja pasar lo que no es suyo', async () => {
    const { get } = setup()
    expect((await get('/otra-cosa')).next).toBe(true)
    expect((await get('/render/extra')).next).toBe(true)
  })

  it('solo atiende GET y HEAD', async () => {
    const { get } = setup()
    expect((await get('/', 'POST')).next).toBe(true)
    expect((await get('/', 'HEAD')).status).toBe(200)
  })
})

describe('dónde se inyecta el grabador automáticamente', () => {
  const hook = (opts: DesignBridgeOptions = {}) => {
    const plugin = designBridge(opts) as any
    plugin.configResolved({ root: process.cwd(), command: 'serve' })
    return (p?: string) => plugin.transformIndexHtml('', p === undefined ? undefined : { path: p })
  }

  it('en las páginas de la app, sí (solo el grabador)', () => {
    expect(hook()('/')).toHaveLength(1)
    expect(hook()('/index.html')).toHaveLength(1)
  })

  it('ni el shell ni el lienzo del workbench llevan nada inyectado', () => {
    expect(hook()(SHELL_PATH)).toBeUndefined()
    expect(hook()(RENDER_PATH)).toBeUndefined()
  })

  it('con `entry`, nunca se inyecta en el HTML', () => {
    expect(hook({ entry: 'src/main.ts' })('/')).toBeUndefined()
  })
})
