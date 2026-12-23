import fs from 'node:fs/promises'
import { statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { searchForWorkspaceRoot, type Plugin, type ViteDevServer } from 'vite'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { annotate } from './sfc'
import { findThemeFile, scanVueFiles } from './project'
import { describeFiles, DEFAULT_VIEW_DIRS } from './files'
import { createTypeResolver, type TypeResolver } from './types'
import type { Alias } from './imports'
import { renderHtml, shellHtml, fsUrl, SHELL_PATH, RENDER_PATH } from './pages'
import { createProxy, isViteRequest, parseAppUrl } from './proxy'
import { parseFixtures, mergeFixtures, serializeFixtures, FIXTURES_FILE } from './fixtures'
import type { Fixtures } from '../shared/http'
import { parseStates, validateState, saveState, deleteState, serializeStates, STATES_FILE, type StatesFile } from './states'

export interface DesignBridgeOptions {
  /** Carpetas (relativas a la raíz) cuyos .vue se muestran en el workbench */
  include?: string[]
  /** CSS global del proyecto (el de Tailwind y su `@theme`): es el que carga por defecto el lienzo */
  themeFile?: string
  /**
   * Módulo de entrada (relativo a la raíz) donde inyectar el grabador de respuestas HTTP, p. ej.
   * `app/frontend/entrypoints/application.js`. Úsalo cuando el HTML lo sirve un backend
   * (Rails, Laravel, Node…) y no Vite. Sin `entry`, se inyecta en el HTML que sirve Vite.
   */
  entry?: string
  /**
   * Raíz del proyecto (relativa a la raíz de Vite, o absoluta) contra la que se resuelven
   * `include`, `themeFile` y las rutas que se leen. Por defecto, la raíz de Vite.
   * Útil cuando Vite vive en una subcarpeta (p. ej. `app/frontend` en Rails: `root: '../..'`).
   */
  root?: string
  /**
   * Orígenes que pueden usar la API del workbench desde otra URL, p. ej. `['http://localhost:3000']`
   * cuando el HTML lo sirve un backend. Por defecto ninguno: solo el propio servidor de Vite.
   */
  cors?: string[]
  /**
   * Carpetas cuyo contenido son vistas completas y no componentes sueltos (por defecto
   * `['views', 'pages']`). Solo afecta a cómo se agrupan los ficheros en el navegador del proyecto.
   */
  views?: string[]
  /**
   * CSS globales (relativos a `root`) que carga la página de render, para que un componente
   * suelto se vea con sus estilos. Por defecto, el `themeFile`.
   */
  styles?: string[]
  /**
   * Módulo (relativo a `root`) con el contexto que necesitan las vistas: router, Pinia, plugins…
   * Debe exportar por defecto una función `(app) => void`. Por defecto se busca
   * `design-bridge.setup.ts` (o `.js`) y, si no existe, se renderiza sin contexto.
   */
  setup?: string
  /**
   * URL del backend que sirve el HTML de la app (`'http://localhost:3000'`). Vale cualquier
   * backend: el plugin solo reenvía HTTP. Con ella, el workbench puede abrir la app real con su
   * sesión y sus datos. Sin ella, se asume que Vite sirve el HTML (una SPA).
   */
  app?: string
}

/** Grabador de respuestas HTTP: solo actúa dentro del iframe «en vivo» del workbench */
const RECORDER_MODULE = fsUrl('../client/recorder.ts')
/** En el módulo de entrada de un backend que sirve su propio HTML: el grabador */
const ENTRY_INJECT = `import(${JSON.stringify(RECORDER_MODULE)})`
/** Raíz de este paquete: desde `design-bridge/server` o desde `design-bridge/dist`, dos niveles arriba */
const PACKAGE_ROOT = fileURLToPath(new URL('../..', import.meta.url))
/** Plantilla del skill para el agente, que el workbench ofrece para descargar */
const SKILL_FILE = fileURLToPath(new URL('../skill/SKILL.md', import.meta.url))
/** Dónde escribe la plantilla la dirección del servidor de desarrollo */
export const SKILL_DEV_URL = '{{DEV_URL}}'

export default function designBridge(opts: DesignBridgeOptions = {}): Plugin {
  const include = opts.include ?? ['src/']
  /** El CSS global del proyecto: el indicado, o el que se encuentre bajo `include` (se busca al arrancar) */
  let themeFile = opts.themeFile ?? 'src/style.css'
  const viewDirs = opts.views ?? DEFAULT_VIEW_DIRS
  const appTarget = opts.app ? parseAppUrl(opts.app) : null
  let root = process.cwd()
  /** Raíz de Vite: las URLs que se sirven son relativas a ella, no a `root` */
  let viteRoot = process.cwd()
  let publicDir = ''
  let enabled = false
  /** Sigue los `import` de los tipos de las props (con los alias de Vite) hasta su declaración */
  let types: TypeResolver = createTypeResolver({ aliases: [], viteRoot: process.cwd() })

  const rel = (abs: string) => path.relative(root, abs).split(path.sep).join('/')
  const editable = (relFile: string) =>
    relFile.endsWith('.vue') && !relFile.startsWith('..') && include.some((dir) => relFile.startsWith(dir))

  /** Convierte la ruta que llega del navegador en una ruta segura dentro del proyecto */
  function safePath(relFile: string) {
    const abs = path.resolve(root, relFile)
    const r = rel(abs)
    if (!editable(r)) throw new HttpError(403, `Archivo fuera de las carpetas incluidas: ${relFile}`)
    return abs
  }

  async function readOrNull(abs: string): Promise<string | null> {
    try {
      return await fs.readFile(abs, 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw e
    }
  }

  /** Escribe el contenido, o borra el archivo si es null */
  async function put(abs: string, content: string | null) {
    if (content === null) {
      await fs.rm(abs, { force: true })
      return
    }
    await fs.mkdir(path.dirname(abs), { recursive: true })
    await fs.writeFile(abs, content)
  }

  /** Los .vue de cualquier carpeta bajo `include`, sea cual sea la arquitectura de ficheros */
  const readVueFiles = () => scanVueFiles(root, include)

  /** URL con la que Vite sirve un fichero del proyecto: `/src/style.css`, o `/@fs/...` si queda fuera de su raíz */
  function urlFor(rel: string) {
    const abs = path.resolve(root, rel)
    const fromVite = path.relative(viteRoot, abs).split(path.sep).join('/')
    return fromVite.startsWith('..') || path.isAbsolute(fromVite) ? '/@fs/' + abs.split(path.sep).join('/').replace(/^\//, '') : '/' + fromVite
  }

  /** El módulo de setup del proyecto, si existe */
  async function setupUrl() {
    for (const candidate of opts.setup ? [opts.setup] : ['design-bridge.setup.ts', 'design-bridge.setup.js']) {
      const found = await fs.stat(path.resolve(root, candidate)).then((s) => s.isFile(), () => false)
      if (found) return urlFor(candidate)
    }
    return null
  }

  /** ¿Es un fichero que Vite sirve (de su raíz o de `public/`)? Lo usa el proxy para saber de quién es una petición */
  function viteServes(pathname: string): boolean {
    for (const base of [viteRoot, publicDir]) {
      if (!base) continue
      const abs = path.join(base, pathname)
      if (!abs.startsWith(base + path.sep)) continue
      try {
        if (statSync(abs).isFile()) return true
      } catch {
        /* no existe */
      }
    }
    return false
  }

  async function readFixtures(): Promise<Fixtures> {
    return parseFixtures(await readOrNull(path.resolve(root, FIXTURES_FILE)))
  }

  async function readStates(): Promise<StatesFile> {
    return parseStates(await readOrNull(path.resolve(root, STATES_FILE)))
  }

  async function writeStates(all: StatesFile) {
    await put(path.resolve(root, STATES_FILE), serializeStates(all))
  }

  /** Un estado que no se puede guardar es un error del cliente, no del servidor */
  function checked<T>(fn: () => T): T {
    try {
      return fn()
    } catch (e) {
      throw new HttpError(400, (e as Error).message)
    }
  }

  const handlers: Record<string, (body: any, url: URL) => Promise<unknown>> = {
    /** Cómo está configurado el plugin, para el workbench */
    'GET /config': async () => ({ app: opts.app ?? null }),

    /** Respuestas HTTP grabadas desde la app en vivo */
    'GET /fixtures': async () => ({ fixtures: await readFixtures() }),

    'POST /fixtures': async (b: { entries: unknown }) => {
      const current = await readFixtures()
      const next = checked(() => mergeFixtures(current, b?.entries))
      await put(path.resolve(root, FIXTURES_FILE), serializeFixtures(next))
      return { ok: true, count: Object.keys(next).length }
    },

    'POST /fixtures-clear': async () => {
      const file = path.resolve(root, FIXTURES_FILE)
      await put(file, null)
      await fs.rmdir(path.dirname(file)).catch(() => {}) // la carpeta es de la herramienta: si queda vacía, se va
      return { ok: true, count: 0 }
    },

    /** Estados guardados de todos los componentes (previsualización, no código) */
    'GET /states': async () => ({ states: await readStates() }),

    'POST /state': async (b: { file: string; state: unknown }) => {
      assertStrings(b, 'file')
      safePath(b.file) // solo ficheros incluidos
      const state = checked(() => validateState(b.state))
      const next = saveState(await readStates(), b.file, state)
      await writeStates(next)
      return { ok: true, states: next[b.file] }
    },

    'POST /state-delete': async (b: { file: string; name: string }) => {
      assertStrings(b, 'file', 'name')
      safePath(b.file)
      const next = deleteState(await readStates(), b.file, b.name)
      await writeStates(next)
      return { ok: true, states: next[b.file] ?? [] }
    },

    /** Navegador del proyecto: todos los .vue incluidos, como componente o vista, con sus props */
    'GET /files': async () => ({ files: describeFiles(await readVueFiles(), viewDirs, { root, resolver: types }).map((f) => ({ ...f, url: urlFor(f.file) })) }),
  }

  return {
    name: 'vue-design-bridge',
    enforce: 'pre',
    apply: 'serve', // solo en desarrollo: el build de producción no lleva ni un atributo

    /**
     * El cliente del workbench se sirve desde este paquete con rutas `/@fs/…`. Si el paquete está
     * enlazado (`npm link`, o instalado desde una carpeta) vive fuera del proyecto y Vite lo negaría:
     * se permite su carpeta, sin perder la detección de la raíz que Vite hace por defecto. Y `vue` se
     * resuelve siempre desde el proyecto, para que no haya dos copias (rompería Pinia y el router).
     */
    config(config) {
      const base = path.resolve(config.root ?? process.cwd())
      return {
        resolve: { dedupe: ['vue'] },
        server: { fs: { allow: [...(config.server?.fs?.allow ?? [searchForWorkspaceRoot(base)]), PACKAGE_ROOT] } },
      }
    },

    configResolved(config) {
      viteRoot = config.root
      publicDir = config.publicDir || ''
      root = opts.root ? path.resolve(config.root, opts.root) : config.root
      if (!opts.themeFile) themeFile = findThemeFile(root, include) ?? themeFile
      // Solo en `vite dev`. Vitest también arranca Vite en modo `serve` (con `mode: 'test'`): ahí no se anota nada
      enabled = config.command === 'serve' && config.mode !== 'test'
      types = createTypeResolver({ aliases: (config.resolve?.alias as Alias[] | undefined) ?? [], viteRoot: config.root })
    },

    // Backend que sirve su propio HTML: el grabador entra por el módulo de entrada configurado
    transform(code, id) {
      if (enabled && opts.entry && rel(id.split('?')[0]) === opts.entry.replace(/^\.\//, '')) {
        return { code: `${code}\n;${ENTRY_INJECT}\n`, map: null }
      }
      if (!enabled || id.includes('?') || !id.endsWith('.vue')) return
      const r = rel(id)
      if (!editable(r)) return
      return annotate(code, r) ?? undefined
    },

    // Vite sirve el HTML (SPA): el grabador se añade sin tocar main.ts
    // Las páginas del propio workbench quedan fuera
    transformIndexHtml(_html: string, ctx?: { path?: string }) {
      if (!enabled || opts.entry || (ctx?.path ?? '').startsWith(SHELL_PATH)) return
      // Lo primero del <head>, para que el grabador esté puesto antes de que la app haga su primera llamada
      return [{ tag: 'script', attrs: { type: 'module', src: RECORDER_MODULE }, injectTo: 'head-prepend' as const }]
    },

    // @vitejs/plugin-vue relee el archivo en cada cambio: le pasamos la versión anotada
    handleHotUpdate(ctx) {
      const r = rel(ctx.file)
      if (!editable(r)) return
      const read = ctx.read
      ctx.read = async () => annotate(await read(), r)?.code ?? (await read())
    },

    configureServer(server: ViteDevServer) {
      // Backend que sirve el HTML: va el primero. Lo que es de Vite pasa de largo; el resto, al backend.
      if (appTarget) {
        const proxy = createProxy({
          target: appTarget,
          isVite: (req) => isViteRequest(req.method, req.url, req.headers.accept, viteServes),
          inject: { head: `<script type="module" src="${RECORDER_MODULE}"></script>`, body: '' },
        })
        server.middlewares.use(proxy.middleware)
        server.httpServer?.on('upgrade', (req, socket) => void proxy.upgrade(req, socket))
      }

      // Workbench: lo sirve Vite (con HMR, anotaciones y Tailwind). Va antes del fallback de SPA.
      server.middlewares.use(SHELL_PATH, async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next()
        const route = new URL(req.url ?? '/', 'http://localhost').pathname.replace(/\/+$/, '')
        let html: string
        if (route === '') html = shellHtml()
        else if (route === RENDER_PATH.slice(SHELL_PATH.length)) {
          html = renderHtml({ styles: (opts.styles ?? [themeFile]).map(urlFor), setup: await setupUrl() })
        } else return next()
        res.setHeader('Content-Type', 'text/html')
        res.setHeader('Cache-Control', 'no-cache')
        res.end(await server.transformIndexHtml(SHELL_PATH + route, html))
      })

      server.middlewares.use('/__dsb', async (req: IncomingMessage, res: ServerResponse) => {
        // Origen distinto al del servidor de Vite: solo se admite si está en la lista `cors`.
        // Así otra web local no puede escribir en los estados y grabaciones del proyecto.
        const origin = req.headers.origin
        if (origin) {
          const sameOrigin = (() => { try { return new URL(origin).host === req.headers.host } catch { return false } })()
          if (!sameOrigin && !(opts.cors ?? []).includes(origin)) {
            res.statusCode = 403
            res.setHeader('Content-Type', 'application/json')
            return res.end(JSON.stringify({ ok: false, reason: `Origen no permitido: ${origin}` }))
          }
          res.setHeader('Access-Control-Allow-Origin', origin)
          res.setHeader('Vary', 'Origin')
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
        }
        if (req.method === 'OPTIONS') {
          res.statusCode = 204
          return res.end()
        }
        const url = new URL(req.url ?? '/', 'http://localhost')

        // El skill para el agente: un fichero para descargar, no JSON. Lleva escrita la dirección de este servidor.
        if (req.method === 'GET' && url.pathname === '/skill') {
          try {
            const template = await fs.readFile(SKILL_FILE, 'utf8')
            res.setHeader('Content-Type', 'text/markdown; charset=utf-8')
            res.setHeader('Content-Disposition', 'attachment; filename="SKILL.md"')
            res.setHeader('Cache-Control', 'no-cache')
            return res.end(template.split(SKILL_DEV_URL).join(`http://${req.headers.host ?? 'localhost:5173'}`))
          } catch {
            res.statusCode = 500
            res.setHeader('Content-Type', 'application/json')
            return res.end(JSON.stringify({ ok: false, reason: 'No se ha podido leer la plantilla del skill.' }))
          }
        }

        const handler = handlers[`${req.method} ${url.pathname}`]
        res.setHeader('Content-Type', 'application/json')
        try {
          if (!handler) throw new HttpError(404, 'Ruta desconocida')
          const body = req.method === 'POST' ? await readJson(req) : undefined
          res.end(JSON.stringify(await handler(body, url)))
        } catch (e) {
          res.statusCode = e instanceof HttpError ? e.status : 500
          res.end(JSON.stringify({ ok: false, reason: (e as Error).message }))
        }
      })
    },
  }
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

/** El cuerpo viene del navegador: comprueba que las claves indicadas son strings */
function assertStrings(b: any, ...keys: string[]) {
  if (!b || typeof b !== 'object' || !keys.every((k) => typeof b[k] === 'string')) {
    throw new HttpError(400, `Faltan campos de texto: ${keys.join(', ')}`)
  }
}

/** Tope del cuerpo de una petición: las grabaciones HTTP pueden ser grandes */
const MAX_BODY_BYTES = 64 * 1024 * 1024

function readJson(req: IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let data = ''
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, 'La petición es demasiado grande.'))
        req.destroy()
        return
      }
      data += c
    })
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {})
      } catch (e) {
        reject(new HttpError(400, 'JSON inválido'))
      }
    })
    req.on('error', reject)
  })
}
