import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import designBridge, { type DesignBridgeOptions } from '../design-bridge/server/plugin'

/**
 * Inyección del grabador (`entry`), raíz del proyecto (`root`) y control de orígenes (`cors`).
 * Se monta el plugin sobre una carpeta temporal y se le hacen peticiones simuladas, sin arrancar Vite.
 */

const STATE = { file: 'src/Host.vue', state: { name: 'Con texto', props: { label: 'Hola' } } }
const STATES_FILE = '.design-bridge/states.json'

let root: string
const file = (rel: string) => path.join(root, rel)

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-inj-'))
  fs.mkdirSync(file('src/components'), { recursive: true })
  fs.copyFileSync('demo/src/style.css', file('src/style.css'))
  fs.writeFileSync(file('src/Host.vue'), '<template>\n  <main class="p-4">hola</main>\n</template>\n')
})

afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

/** Crea el plugin como lo haría Vite: con `config.root` y el comando (`serve` o `build`) */
function setup(opts: DesignBridgeOptions = {}, viteRoot = root, command: 'serve' | 'build' = 'serve') {
  const plugin = designBridge({ include: ['src/'], themeFile: 'src/style.css', ...opts }) as any
  plugin.configResolved({ root: viteRoot, command })
  let middleware: (req: any, res: any) => void
  plugin.configureServer({ middlewares: { use: (p: string, fn: typeof middleware) => { if (p === '/__dsb') middleware = fn } } })

  type Reply = { status: number; headers: Record<string, string>; json: any }
  const call = (method: string, url: string, headers: Record<string, string> = {}, body?: unknown) =>
    new Promise<Reply>((resolve) => {
      const req: any = new EventEmitter()
      req.method = method
      req.url = url.replace(/^\/__dsb/, '')
      req.headers = { host: 'localhost:5173', ...headers }
      const out: Record<string, string> = {}
      const res: any = {
        statusCode: 200,
        setHeader: (k: string, v: string) => (out[k.toLowerCase()] = v),
        end: (s?: string) => resolve({ status: res.statusCode, headers: out, json: s ? JSON.parse(s) : null }),
      }
      middleware(req, res)
      setImmediate(() => {
        if (body !== undefined) req.emit('data', JSON.stringify(body))
        req.emit('end')
      })
    })
  return { plugin, call }
}

describe('inyección del grabador sin `entry` (Vite sirve el HTML)', () => {
  it('solo añade el grabador: ya no se inyecta ningún panel', () => {
    const { plugin } = setup()
    const tags = plugin.transformIndexHtml()
    expect(tags).toHaveLength(1)
    expect(JSON.stringify(tags)).not.toContain('mountDesignBridge')
  })

  it('pone el grabador de respuestas HTTP lo primero del <head>, como módulo con src', () => {
    const { plugin } = setup()
    const recorder = plugin.transformIndexHtml().find((t: any) => t.injectTo === 'head-prepend')
    expect(recorder.attrs.type).toBe('module')
    expect(recorder.attrs.src).toContain('/@fs/')
    expect(recorder.attrs.src).toContain('client/recorder.ts')
  })

  it('no toca ningún módulo JS', () => {
    const { plugin } = setup()
    expect(plugin.transform('console.log(1)', file('src/main.ts'))).toBeUndefined()
  })
})

describe('inyección del grabador con `entry` (un backend sirve el HTML)', () => {
  const ENTRY = 'src/entry.ts'

  it('no añade nada al HTML: lo hace el módulo de entrada', () => {
    const { plugin } = setup({ entry: ENTRY })
    expect(plugin.transformIndexHtml()).toBeUndefined()
  })

  it('añade la carga del grabador al final del módulo de entrada, sin tocar el código original', () => {
    const { plugin } = setup({ entry: ENTRY })
    const r = plugin.transform("import './app'\n", file(ENTRY))
    expect(r.code.startsWith("import './app'\n")).toBe(true)
    expect(r.code).toContain('client/recorder.ts')
    expect(r.code).not.toContain('mountDesignBridge')
  })

  it('reconoce la entrada aunque se escriba con `./` o llegue con query', () => {
    const { plugin } = setup({ entry: `./${ENTRY}` })
    expect(plugin.transform('x', `${file(ENTRY)}?t=123`)?.code).toContain('client/recorder.ts')
  })

  it('no toca el resto de módulos', () => {
    const { plugin } = setup({ entry: ENTRY })
    expect(plugin.transform('x', file('src/otro.ts'))).toBeUndefined()
  })

  it('sigue anotando los .vue', () => {
    const { plugin } = setup({ entry: ENTRY })
    const src = fs.readFileSync(file('src/Host.vue'), 'utf8')
    expect(plugin.transform(src, file('src/Host.vue'))?.code).toContain('data-dsb=')
  })
})

describe('fuera de `vite dev` no se inyecta nada', () => {
  it('ni en el HTML ni en la entrada', () => {
    const a = setup({}, root, 'build').plugin
    expect(a.transformIndexHtml()).toBeUndefined()
    const b = setup({ entry: 'src/entry.ts' }, root, 'build').plugin
    expect(b.transform('x', file('src/entry.ts'))).toBeUndefined()
  })
})

describe('bajo Vitest (`mode: test`) no se toca nada', () => {
  const inTest = () => {
    const plugin = designBridge({ include: ['src/'], themeFile: 'src/style.css', entry: undefined }) as any
    plugin.configResolved({ root, command: 'serve', mode: 'test' })
    return plugin
  }

  it('no anota los .vue: los tests del proyecto ven el DOM tal cual', () => {
    const src = fs.readFileSync(file('src/Host.vue'), 'utf8')
    expect(inTest().transform(src, file('src/Host.vue'))).toBeUndefined()
  })

  it('no inyecta el grabador', () => {
    expect(inTest().transformIndexHtml()).toBeUndefined()
  })
})

describe('`root`: Vite vive en una subcarpeta', () => {
  const sub = () => {
    fs.mkdirSync(file('app/frontend'), { recursive: true })
    return file('app/frontend')
  }
  const names = (r: { json: any }) => r.json.files.map((f: any) => f.file)

  it('sin `root`, los ficheros se buscan desde la raíz de Vite y no se encuentran', async () => {
    const { call } = setup({}, sub())
    expect(names(await call('GET', '/__dsb/files'))).toEqual([])
  })

  it('con `root`, se resuelven contra la raíz del proyecto', async () => {
    const { call } = setup({ root: '../..' }, sub())
    expect(names(await call('GET', '/__dsb/files'))).toEqual(['src/Host.vue'])
  })

  it('con `root`, los .vue del proyecto se anotan con su ruta relativa a esa raíz', () => {
    const { plugin } = setup({ root: '../..' }, sub())
    const src = fs.readFileSync(file('src/Host.vue'), 'utf8')
    expect(plugin.transform(src, file('src/Host.vue'))?.code).toContain('data-dsb="src/Host.vue:')
  })

  it('acepta una raíz absoluta', async () => {
    const { call } = setup({ root }, sub())
    expect(names(await call('GET', '/__dsb/files'))).toEqual(['src/Host.vue'])
  })
})

describe('`cors`: quién puede usar la API del workbench', () => {
  const FOREIGN = 'http://localhost:3000'

  it('sin cabecera Origin (misma página, o una herramienta como curl) funciona sin cabeceras CORS', async () => {
    const { call } = setup()
    const r = await call('GET', '/__dsb/config')
    expect(r.status).toBe(200)
    expect(r.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('el propio servidor de Vite siempre puede usarla', async () => {
    const { call } = setup()
    const r = await call('GET', '/__dsb/config', { origin: 'http://localhost:5173' })
    expect(r.status).toBe(200)
  })

  it('un origen ajeno recibe 403 por defecto', async () => {
    const { call } = setup()
    const r = await call('GET', '/__dsb/config', { origin: FOREIGN })
    expect(r.status).toBe(403)
    expect(r.json.reason).toContain(FOREIGN)
    expect(r.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('un origen ajeno no puede escribir en el proyecto', async () => {
    const { call } = setup()
    const r = await call('POST', '/__dsb/state', { origin: FOREIGN, 'content-type': 'application/json' }, STATE)
    expect(r.status).toBe(403)
    expect(fs.existsSync(file(STATES_FILE))).toBe(false)
  })

  it('un origen de la lista funciona y recibe las cabeceras CORS', async () => {
    const { call } = setup({ cors: [FOREIGN] })
    const r = await call('GET', '/__dsb/config', { origin: FOREIGN })
    expect(r.status).toBe(200)
    expect(r.headers['access-control-allow-origin']).toBe(FOREIGN)
    expect(r.headers['vary']).toBe('Origin')
  })

  it('la lista no abre otros orígenes', async () => {
    const { call } = setup({ cors: [FOREIGN] })
    expect((await call('GET', '/__dsb/config', { origin: 'http://localhost:4000' })).status).toBe(403)
    expect((await call('GET', '/__dsb/config', { origin: 'http://evil.example' })).status).toBe(403)
  })

  it('un origen de la lista puede escribir', async () => {
    const { call } = setup({ cors: [FOREIGN] })
    const r = await call('POST', '/__dsb/state', { origin: FOREIGN }, STATE)
    expect(r.status).toBe(200)
    expect(fs.existsSync(file(STATES_FILE))).toBe(true)
  })

  it('el preflight de un origen de la lista se responde con 204 y los métodos permitidos', async () => {
    const { call } = setup({ cors: [FOREIGN] })
    const r = await call('OPTIONS', '/__dsb/state', { origin: FOREIGN })
    expect(r.status).toBe(204)
    expect(r.headers['access-control-allow-methods']).toContain('POST')
    expect(r.headers['access-control-allow-headers']).toContain('Content-Type')
  })

  it('el preflight de un origen ajeno se rechaza', async () => {
    const { call } = setup()
    expect((await call('OPTIONS', '/__dsb/state', { origin: FOREIGN })).status).toBe(403)
  })
})
