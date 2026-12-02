import fs from 'node:fs/promises'
import { statSync } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { Plugin, ViteDevServer } from 'vite'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { annotate, findComponentImport, findNodeAt, parseLocId, validateSfc, TAG_COMPONENT } from './sfc'
import { applyAlias, type Alias } from './imports'
import { findThemeFile, scanVueFiles } from './project'
import { readTokens } from './theme'
import { readTailwindTheme } from './tailwindTheme'
import { loadDesign, type DesignResult } from './tailwindClasses'
import { parseTokens, setToken, createToken, clearTokenMode, deleteToken, addMode, renameMode, deleteMode, findClassUsages, type TokenResult } from './tokensFile'
import { extractProps } from './props'
import { setGroup, setProp, setClassList, setTag, setText, setAttr, deleteElement, moveElement, moveStep, readText, readAttrs, insertInstance, insertElement, readStaticClasses, readInstanceProps, type ElementSpec, type WriteResult } from './writer'
import { createComponent, type ComponentSpec } from './creator'
import { describeFiles, DEFAULT_VIEW_DIRS } from './files'
import { renderHtml, shellHtml, fsUrl, SHELL_PATH, RENDER_PATH } from './pages'
import { createProxy, isViteRequest, parseAppUrl } from './proxy'
import { parseFixtures, mergeFixtures, serializeFixtures, FIXTURES_FILE } from './fixtures'
import type { Fixtures } from '../shared/http'
import { parseStates, validateState, saveState, deleteState, serializeStates, STATES_FILE, type StatesFile } from './states'
import type { GroupId } from '../shared/classes'
import { IMAGE_TYPES, MAX_IMAGE_BYTES, PLACEMENTS, type Placement } from '../shared/tags'

export interface DesignBridgeOptions {
  /** Carpetas (relativas a la raíz) cuyos .vue se pueden editar */
  include?: string[]
  /** CSS con el bloque @theme de Tailwind */
  themeFile?: string
  /** Escala de espaciado que ofrece el panel */
  spacing?: string[]
  /**
   * Módulo de entrada (relativo a la raíz) donde inyectar el panel, p. ej.
   * `app/frontend/entrypoints/application.js`. Úsalo cuando el HTML lo sirve un backend
   * (Rails, Laravel, Node…) y no Vite. Sin `entry`, el panel se inyecta en el HTML que sirve Vite.
   */
  entry?: string
  /**
   * Raíz del proyecto (relativa a la raíz de Vite, o absoluta) contra la que se resuelven
   * `include`, `themeFile` y las rutas que se escriben. Por defecto, la raíz de Vite.
   * Útil cuando Vite vive en una subcarpeta (p. ej. `app/frontend` en Rails: `root: '../..'`).
   */
  root?: string
  /**
   * Orígenes que pueden usar la API del panel desde otra URL, p. ej. `['http://localhost:3000']`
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
   * sesión y sus datos, y el panel se engancha a cada página. Sin ella, se asume que Vite sirve
   * el HTML (una SPA).
   */
  app?: string
}

/** Ruta absoluta del módulo del panel, en el formato que Vite sirve fuera de la raíz (`/@fs/...`) */
const PANEL_MODULE = '/@fs/' + fileURLToPath(new URL('../client/mount.ts', import.meta.url)).split(path.sep).join('/').replace(/^\//, '')
/** Carga el panel de forma diferida. mountDesignBridge ignora una segunda llamada, así que es seguro inyectarlo dos veces. */
const INJECT = `import(${JSON.stringify(PANEL_MODULE)}).then((m) => m.mountDesignBridge())`
/** Grabador de respuestas HTTP: solo actúa dentro del iframe «en vivo» del workbench */
const RECORDER_MODULE = fsUrl('../client/recorder.ts')
/** Montaje del panel como `src` (para las páginas que pasan por el proxy) */
const AUTO_MODULE = fsUrl('../client/auto.ts')
/** En el módulo de entrada de un backend que sirve su propio HTML: el panel y el grabador */
const ENTRY_INJECT = `${INJECT}\nimport(${JSON.stringify(RECORDER_MODULE)})`

/** Un cambio en un archivo. `null` = el archivo no existe (antes de crearlo / después de borrarlo). */
interface Change {
  file: string
  before: string | null
  after: string | null
  /** La carpeta más alta que se creó al escribir el archivo: al deshacer, se quita si queda vacía */
  createdDir?: string
}
/** Un paso del historial: puede tocar varios archivos y se deshace de una vez */
interface HistoryEntry { label: string; changes: Change[] }

export default function designBridge(opts: DesignBridgeOptions = {}): Plugin {
  const include = opts.include ?? ['src/']
  /** El CSS con el `@theme`: el indicado, o el que se encuentre bajo `include` (se busca al arrancar) */
  let themeFile = opts.themeFile ?? 'src/style.css'
  const viewDirs = opts.views ?? DEFAULT_VIEW_DIRS
  const appTarget = opts.app ? parseAppUrl(opts.app) : null
  let root = process.cwd()
  /** Raíz de Vite: las URLs que se sirven son relativas a ella, no a `root` */
  let viteRoot = process.cwd()
  let publicDir = ''
  /** Alias de Vite (`@` → src…): hacen falta para encontrar el componente que importa una instancia */
  let aliases: Alias[] = []
  let devServer: ViteDevServer | null = null
  let enabled = false
  const undoStack: HistoryEntry[] = []
  const redoStack: HistoryEntry[] = []

  const rel = (abs: string) => path.relative(root, abs).split(path.sep).join('/')
  const editable = (relFile: string) =>
    relFile.endsWith('.vue') && !relFile.startsWith('..') && include.some((dir) => relFile.startsWith(dir))

  /** Convierte la ruta que llega del navegador en una ruta segura dentro del proyecto */
  function safePath(relFile: string) {
    const abs = path.resolve(root, relFile)
    const r = rel(abs)
    if (!editable(r)) throw new HttpError(403, `Archivo fuera de las carpetas editables: ${relFile}`)
    return abs
  }

  async function tokens() {
    return readTokens(await fs.readFile(path.resolve(root, themeFile), 'utf8'), opts.spacing)
  }

  async function readBuffer(abs: string): Promise<Buffer | null> {
    try {
      return await fs.readFile(abs)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw e
    }
  }

  async function readOrNull(abs: string): Promise<string | null> {
    try {
      return await fs.readFile(abs, 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw e
    }
  }

  /**
   * Quita las carpetas que una escritura creó (desde la del archivo hasta `createdDir`, la más
   * alta que se creó), pero solo las que se queden vacías. Nunca toca carpetas que ya existían:
   * si el archivo estaba en una carpeta de antes, `createdDir` no existe y no se borra nada.
   * `rmdir` solo borra carpetas vacías, así que no puede perder contenido.
   */
  async function removeCreatedDirs(abs: string, createdDir: string) {
    let dir = path.dirname(abs)
    while (dir === createdDir || dir.startsWith(createdDir + path.sep)) {
      try {
        await fs.rmdir(dir)
      } catch {
        return // no está vacía (o ya no existe): se acabó
      }
      if (dir === createdDir) return
      dir = path.dirname(dir)
    }
  }

  /**
   * Escribe el contenido, o borra el archivo si es null. Devuelve la carpeta más alta que ha
   * tenido que crear, si creó alguna (para poder quitarla al deshacer).
   */
  async function put(abs: string, content: string | null): Promise<string | undefined> {
    if (content === null) {
      await fs.rm(abs, { force: true })
      return undefined
    }
    const created = await fs.mkdir(path.dirname(abs), { recursive: true })
    await fs.writeFile(abs, content)
    return created
  }

  function record(label: string, changes: Change[]) {
    undoStack.push({ label, changes })
    redoStack.length = 0
  }

  /** El sistema de diseño de Tailwind con el CSS del proyecto; se vuelve a cargar solo si el CSS del tema cambia */
  let design: { key: string; result: DesignResult } | null = null
  async function tailwindDesign() {
    const css = await readOrNull(path.resolve(root, themeFile))
    if (css === null) return { key: '', result: { ok: false, reason: `No encuentro el CSS del tema (${themeFile}).` } as DesignResult }
    const key = sha1(css)
    if (design?.key !== key) design = { key, result: await loadDesign(root, themeFile, css) }
    return design
  }

  /** El .vue y la posición que indica una ubicación `src/X.vue:12:5`, con su contenido */
  async function target(locId: string) {
    const loc = parseLocId(locId)
    if (!loc) throw new HttpError(400, 'loc inválido')
    const abs = safePath(loc.file)
    return { abs, loc, source: await fs.readFile(abs, 'utf8') }
  }

  /** La etiqueta de lo que hay en esa ubicación, para el nombre del cambio en el historial */
  const tagAt = (source: string, loc: { line: number; column: number }) => findNodeAt(source, loc.line, loc.column)?.node.tag ?? 'elemento'

  /** Añade a la respuesta la ubicación donde ha quedado el elemento, si la operación la conoce */
  function withAt<T extends object>(key: string, abs: string, r: WriteResult, done: T): T | (T & Record<string, string>) {
    return r.ok && r.at ? { ...done, [key]: `${rel(abs)}:${r.at.line}:${r.at.column}` } : done
  }

  async function commit(abs: string, result: WriteResult, label: string, before: string) {
    if (!result.ok) return result
    await fs.writeFile(abs, result.code)
    record(label, [{ file: abs, before, after: result.code }])
    return { ok: true, file: rel(abs), label, before: result.before, after: result.after, line: firstDiffLine(before, result.code) }
  }

  /** Ruta de import de `to` vista desde `from`: `./AppBadge.vue`, `../ui/AppBadge.vue` */
  function importPathFor(fromFileAbs: string, toFileAbs: string) {
    const p = path.relative(path.dirname(fromFileAbs), toFileAbs).split(path.sep).join('/')
    return p.startsWith('.') ? p : `./${p}`
  }

  /** Carpetas del proyecto donde se puede crear un componente (las de `include` y sus subcarpetas) */
  async function listFolders(): Promise<string[]> {
    const out: string[] = []
    const walk = async (dir: string, depth: number) => {
      out.push(dir)
      if (depth >= 6) return
      const entries = await fs.readdir(path.resolve(root, dir), { withFileTypes: true })
      for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        // Solo nombres que el generador aceptaría después
        if (e.isDirectory() && /^[A-Za-z0-9_-]+$/.test(e.name) && e.name !== 'node_modules') await walk(`${dir}/${e.name}`, depth + 1)
      }
    }
    for (const dir of include) {
      const d = dir.replace(/\/+$/, '')
      const exists = await fs.stat(path.resolve(root, d)).then((s) => s.isDirectory(), () => false)
      if (exists) await walk(d, 0)
    }
    return out
  }

  /** Aplica una operación sobre el CSS de tokens y la deja en el historial de deshacer */
  async function editTheme(make: (css: string, known: Set<string>) => TokenResult, guard?: (css: string) => Promise<WriteResult | null>) {
    const abs = path.resolve(root, themeFile)
    const css = await fs.readFile(abs, 'utf8')
    const r = make(css, new Set(readTailwindTheme(root).primitives.map((p) => p.name)))
    if (!r.ok) return r
    const blocked = await guard?.(css)
    if (blocked) return blocked
    return commit(abs, r, r.label, css)
  }

  /** Los .vue editables de cualquier carpeta bajo `include`, sea cual sea la arquitectura de ficheros */
  const readVueFiles = () => scanVueFiles(root, include)

  /**
   * El fichero del componente que una instancia importa. Sirve con rutas relativas, con los alias
   * de Vite (`@/features/…`) y, como último recurso, con el propio resolvedor de Vite (que conoce
   * también los plugins de `paths` de tsconfig). Null si no se puede encontrar: no se adivina.
   */
  async function resolveImport(source: string, tag: string, hostAbs: string): Promise<string | null> {
    const spec = findComponentImport(source, tag)
    if (spec === null) return null
    if (spec.startsWith('.')) return path.resolve(path.dirname(hostAbs), spec)
    const viaAlias = applyAlias(spec, aliases, viteRoot)
    if (viaAlias) return viaAlias
    try {
      const r = await devServer?.pluginContainer.resolveId(spec, hostAbs)
      const id = r?.id.split('?')[0]
      return id?.endsWith('.vue') ? id : null
    } catch {
      return null
    }
  }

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
    'GET /tokens': async () => tokens(),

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
      safePath(b.file) // solo ficheros editables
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

    /** Navegador del proyecto: todos los .vue editables, como componente o vista, con sus props */
    'GET /files': async () => ({ files: describeFiles(await readVueFiles(), viewDirs).map((f) => ({ ...f, url: urlFor(f.file) })) }),

    /** Gestor de tokens: los tuyos (con sus modos) y las primitivas del Tailwind instalado */
    'GET /token-model': async () => {
      const css = await fs.readFile(path.resolve(root, themeFile), 'utf8')
      return { file: themeFile, tailwind: readTailwindTheme(root), ...parseTokens(css) }
    },

    'POST /token': async (b: { name: string; mode: string; value: string }) => {
      assertStrings(b, 'name', 'mode', 'value')
      return editTheme((css, known) => setToken(css, b.name, b.mode, b.value, known))
    },

    'POST /token-create': async (b: { name: string; value: string }) => {
      assertStrings(b, 'name', 'value')
      return editTheme((css, known) => createToken(css, b.name, b.value, known))
    },

    /** Quita el valor propio de un token en un modo (vuelve a heredar el del base) */
    'POST /token-clear': async (b: { name: string; mode: string }) => {
      assertStrings(b, 'name', 'mode')
      return editTheme((css) => clearTokenMode(css, b.name, b.mode))
    },

    /**
     * Borra un token. Se niega si otro token lo usa como alias; si lo usan clases de los .vue
     * avisa y espera a que se repita con `force: true`.
     */
    'POST /token-delete': async (b: { name: string; force?: boolean }) => {
      assertStrings(b, 'name')
      return editTheme(
        (css) => deleteToken(css, b.name),
        async () => {
          if (b.force) return null
          const usages = findClassUsages(b.name, await readVueFiles())
          if (!usages.length) return null
          return {
            ok: false,
            reason: `${usages.length} línea${usages.length === 1 ? '' : 's'} de tus .vue usan clases de --${b.name} (${[...new Set(usages.map((u) => u.file.split('/').pop()))].join(', ')}). Si lo borras, esas clases dejarán de funcionar.`,
            needsAgent: false,
            usages,
          } as WriteResult & { usages: unknown }
        },
      )
    },

    'POST /mode': async (b: { action: 'add' | 'rename' | 'delete'; name: string; to?: string }) => {
      assertStrings(b, 'action', 'name')
      if (b.action === 'add') return editTheme((css) => addMode(css, b.name))
      if (b.action === 'delete') return editTheme((css) => deleteMode(css, b.name))
      if (b.action === 'rename') {
        assertStrings(b, 'to')
        return editTheme((css) => renameMode(css, b.name, b.to!))
      }
      throw new HttpError(400, 'action inválida')
    },

    /** Información del elemento seleccionado: clases estáticas del código fuente */
    'GET /node': async (_b, url) => {
      const loc = parseLocId(url.searchParams.get('loc') ?? '')
      if (!loc) throw new HttpError(400, 'loc inválido')
      const source = await fs.readFile(safePath(loc.file), 'utf8')
      const found = findNodeAt(source, loc.line, loc.column)
      if (!found) throw new HttpError(404, 'No encuentro el elemento; puede que el archivo haya cambiado.')
      const { node, ancestors } = found
      const has = (n: typeof node, dir: string) => n.props.some((p) => p.type === 7 && p.name === dir)
      return {
        file: loc.file,
        line: loc.line,
        column: loc.column,
        tag: node.tag,
        staticClasses: readStaticClasses(node),
        hasDynamicClass: node.props.some((p) => p.type === 7 && p.name === 'bind' && p.arg?.content === 'class'),
        inLoop: has(node, 'for') || ancestors.some((a) => has(a, 'for')),
        conditional: has(node, 'if') || has(node, 'else-if') || has(node, 'else') || has(node, 'show'),
        /** El texto fijo que se puede editar (`''` si está vacío), o null si lo decide el código */
        text: readText(node),
        attrs: readAttrs(node),
        ...siblingInfo(found),
      }
    },

    /**
     * El archivo completo, para el visor de código (solo lectura), y el rango de líneas del
     * elemento. Si el archivo ha cambiado y ya no se encuentra el elemento, se devuelve igual
     * con `found: false`: es mejor enseñar el código que un error.
     */
    'GET /source': async (_b, url) => {
      const loc = parseLocId(url.searchParams.get('loc') ?? '')
      if (!loc) throw new HttpError(400, 'loc inválido')
      const code = await fs.readFile(safePath(loc.file), 'utf8')
      const found = findNodeAt(code, loc.line, loc.column)
      return { file: loc.file, code, hash: sha1(code), line: loc.line, endLine: found?.node.loc.end.line ?? loc.line, found: !!found }
    },

    /** Información de una instancia de componente: props declaradas y valores en el template */
    'GET /instance': async (_b, url) => {
      const loc = parseLocId(url.searchParams.get('loc') ?? '')
      if (!loc) throw new HttpError(400, 'loc inválido')
      const abs = safePath(loc.file)
      const source = await fs.readFile(abs, 'utf8')
      const found = findNodeAt(source, loc.line, loc.column)
      if (!found || found.node.tagType !== TAG_COMPONENT) throw new HttpError(404, 'No encuentro la instancia.')
      const compAbs = await resolveImport(source, found.node.tag, abs)
      const compSource = compAbs ? await fs.readFile(compAbs, 'utf8').catch(() => null) : null
      return {
        file: loc.file,
        line: loc.line,
        column: loc.column,
        name: found.node.tag,
        componentFile: compAbs ? rel(compAbs) : null,
        props: compSource ? extractProps(compSource) : [],
        text: readText(found.node),
        ...siblingInfo(found),
        ...readInstanceProps(found.node),
      }
    },

    /**
     * Nombre y props escritas de varias instancias a la vez (para el esquema de estructura).
     * Un fallo en una ubicación no tumba las demás: se devuelve como `{ error }` en su entrada.
     */
    'POST /instances': async (b: { locs: string[] }) => {
      if (!Array.isArray(b?.locs) || b.locs.length > 300 || !b.locs.every((l) => typeof l === 'string')) {
        throw new HttpError(400, 'locs inválido')
      }
      const files = new Map<string, string>()
      const instances: Record<string, unknown> = {}
      for (const id of new Set(b.locs)) {
        try {
          const loc = parseLocId(id)
          if (!loc) throw new HttpError(400, 'loc inválido')
          const abs = safePath(loc.file)
          if (!files.has(abs)) files.set(abs, await fs.readFile(abs, 'utf8'))
          const found = findNodeAt(files.get(abs)!, loc.line, loc.column)
          if (!found || found.node.tagType !== TAG_COMPONENT) throw new HttpError(404, 'No encuentro la instancia.')
          instances[id] = { name: found.node.tag, ...readInstanceProps(found.node) }
        } catch (e) {
          instances[id] = { error: (e as Error).message }
        }
      }
      return { instances }
    },

    'POST /group': async (b: { loc: string; group: GroupId; value: string | null; dynamicConflicts?: string[] }) => {
      const loc = parseLocId(b.loc)
      if (!loc) throw new HttpError(400, 'loc inválido')
      const abs = safePath(loc.file)
      const source = await fs.readFile(abs, 'utf8')
      const r = setGroup(source, loc.line, loc.column, b.group, b.value, await tokens(), b.dynamicConflicts)
      return commit(abs, r, `${b.group} → ${b.value ?? 'ninguno'}`, source)
    },

    'POST /classes': async (b: { loc: string; classes: string[] }) => {
      const loc = parseLocId(b.loc)
      if (!loc) throw new HttpError(400, 'loc inválido')
      const abs = safePath(loc.file)
      const source = await fs.readFile(abs, 'utf8')
      return commit(abs, setClassList(source, loc.line, loc.column, b.classes), 'clases', source)
    },

    /** Añade un elemento (texto, clases, imagen…) dentro del seleccionado, o antes o después de él */
    'POST /element': async (b: { loc: string; element: ElementSpec }) => {
      assertElement(b?.element)
      const loc = parseLocId(b.loc)
      if (!loc) throw new HttpError(400, 'loc inválido')
      const abs = safePath(loc.file)
      const source = await fs.readFile(abs, 'utf8')
      const r = insertElement(source, loc.line, loc.column, b.element, await tokens())
      const done = await commit(abs, r, `<${b.element.tag}> insertado`, source)
      if (!r.ok || !done.ok) return done
      // Dónde ha quedado el elemento nuevo (su línea, y la columna de su `<`): el panel puede seleccionarlo
      const line = firstDiffLine(source, r.code)
      return {
        ...done,
        inserted: `${rel(abs)}:${line}:${r.code.split('\n')[line - 1].search(/\S/) + 1}`,
        anchor: r.anchor ? `${rel(abs)}:${r.anchor.line}:${r.anchor.column}` : undefined,
      }
    },

    /**
     * Inserta la instancia de un componente que ya existe (`<AppBadge />`) dentro del elemento seleccionado
     * o a su lado, y añade su import. El nombre sale del fichero, que tiene que estar en PascalCase.
     */
    'POST /instance-add': async (b: { loc: string; file: string; position?: string }) => {
      assertStrings(b, 'loc', 'file')
      const position = b.position ?? 'inside'
      if (!PLACEMENTS.includes(position as Placement)) throw new HttpError(400, 'position inválida')
      const compAbs = safePath(b.file)
      if ((await readOrNull(compAbs)) === null) return { ok: false, reason: `No existe ${b.file}.`, needsAgent: false }
      const name = path.basename(b.file, '.vue')
      if (!/^[A-Z][A-Za-z0-9]*$/.test(name)) {
        return { ok: false, reason: `"${name}" no es un nombre de componente válido (PascalCase, como AppBadge): renombra el fichero o pídeselo al agente.`, needsAgent: true }
      }
      const { abs, loc, source } = await target(b.loc)
      if (abs === compAbs) return { ok: false, reason: 'Un componente no se puede insertar dentro de sí mismo.', needsAgent: false }
      const r = insertInstance(source, loc.line, loc.column, { name, importPath: importPathFor(abs, compAbs), position: position as Placement })
      const done = withAt('inserted', abs, r, await commit(abs, r, `<${name}> insertado`, source))
      return r.ok && r.anchor ? { ...done, anchor: `${rel(abs)}:${r.anchor.line}:${r.anchor.column}` } : done
    },

    /** El hash de lo que hay ahora en disco, para avisar mientras se edita de que el archivo ha cambiado por otro lado */
    'GET /file-hash': async (_b, url) => {
      const file = url.searchParams.get('file') ?? ''
      const source = await readOrNull(safePath(file))
      return source === null ? { ok: false, reason: `${file} ya no existe en el disco.` } : { ok: true, hash: sha1(source) }
    },

    /**
     * Guarda el código que se ha editado a mano en el visor. `base` es el hash de lo que había en disco
     * cuando se abrió: si ha cambiado desde entonces (otro editor, o el panel), no se pisa. Tampoco se
     * guarda un .vue que no se pueda leer: Vite lo mostraría roto y el editor visual no podría anotarlo.
     * Entra en el historial, así que ⌘Z lo deshace.
     */
    'POST /save': async (b: { file: string; code: string; base: string }) => {
      assertStrings(b, 'file', 'code', 'base')
      if (b.code.length > MAX_SAVE_CHARS) return { ok: false, reason: `El archivo es demasiado grande (más de ${MAX_SAVE_CHARS / 1000} mil caracteres).`, needsAgent: false }
      const abs = safePath(b.file)
      const source = await readOrNull(abs)
      if (source === null) return { ok: false, reason: `${b.file} ya no existe.`, needsAgent: false }
      if (sha1(source) !== b.base) {
        return {
          ok: false,
          conflict: true,
          hash: sha1(source),
          reason: `${b.file} ha cambiado en el disco desde que lo abriste (otro editor, o el panel). No lo piso: recárgalo, o guarda de todos modos si quieres quedarte con tu versión.`,
          needsAgent: false,
        }
      }
      if (b.code === source) return { ok: false, reason: 'No hay cambios que guardar.', needsAgent: false }
      const problem = validateSfc(b.code, b.file)
      if (problem) return { ok: false, invalid: true, reason: `No se guarda, el archivo no se podría leer: ${problem}`, needsAgent: false }

      const line = firstDiffLine(source, b.code)
      const result: WriteResult = { ok: true, code: b.code, before: source.split('\n')[line - 1]?.trim() ?? '', after: b.code.split('\n')[line - 1]?.trim() ?? '' }
      const done = await commit(abs, result, 'código editado', source)
      return { ...done, hash: sha1(b.code) }
    },

    /**
     * Las clases de Tailwind que existen en este proyecto (con su tema), para el autocompletado del
     * editor de código. Con `?hash=` igual al actual no se vuelve a enviar la lista (son ~140 KB).
     */
    'GET /tailwind-classes': async (_b, url) => {
      const { key, result } = await tailwindDesign()
      if (!result.ok) return { ok: false, reason: result.reason }
      if (url.searchParams.get('hash') === key) return { ok: true, hash: key, unchanged: true }
      return { ok: true, hash: key, ...result.handle.index }
    },

    /** El CSS que generaría una clase, para enseñarlo junto a la sugerencia */
    'GET /tailwind-css': async (_b, url) => {
      const c = url.searchParams.get('c') ?? ''
      // eslint-disable-next-line no-control-regex
      if (!c || c.length > 200 || /[\u0000-\u001f]/.test(c)) throw new HttpError(400, 'clase inválida')
      const { result } = await tailwindDesign()
      return { css: result.ok ? result.handle.css(c) : null }
    },

    /** Cambia la etiqueta del elemento (`div` → `section`) sin tocar atributos ni contenido */
    'POST /tag': async (b: { loc: string; tag: string }) => {
      assertStrings(b, 'loc', 'tag')
      const loc = parseLocId(b.loc)
      if (!loc) throw new HttpError(400, 'loc inválido')
      const abs = safePath(loc.file)
      const source = await fs.readFile(abs, 'utf8')
      return commit(abs, setTag(source, loc.line, loc.column, b.tag), `etiqueta → <${b.tag}>`, source)
    },

    /** Quita el elemento (o la instancia) y las líneas que ocupa */
    'POST /delete': async (b: { loc: string }) => {
      assertStrings(b, 'loc')
      const { abs, loc, source } = await target(b.loc)
      return commit(abs, deleteElement(source, loc.line, loc.column), `<${tagAt(source, loc)}> eliminado`, source)
    },

    /** Mueve un elemento dentro de otro, o antes o después de él, en el mismo archivo */
    'POST /move': async (b: { loc: string; target: string; position: string }) => {
      assertStrings(b, 'loc', 'target', 'position')
      if (!PLACEMENTS.includes(b.position as Placement)) throw new HttpError(400, 'position inválida')
      const { abs, loc, source } = await target(b.loc)
      const to = parseLocId(b.target)
      if (!to) throw new HttpError(400, 'target inválido')
      if (to.file !== loc.file) {
        return { ok: false, reason: 'Solo se puede mover dentro del mismo archivo: pasar un elemento a otro .vue cambiaría sus importaciones y su alcance. Pídeselo al agente.', needsAgent: true }
      }
      const r = moveElement(source, loc.line, loc.column, to, b.position as Placement)
      return withAt('moved', abs, r, await commit(abs, r, `<${tagAt(source, loc)}> movido`, source))
    },

    /** Sube o baja un elemento entre sus hermanos */
    'POST /step': async (b: { loc: string; dir: string }) => {
      assertStrings(b, 'loc', 'dir')
      const { abs, loc, source } = await target(b.loc)
      const r = moveStep(source, loc.line, loc.column, b.dir as 'up' | 'down')
      return withAt('moved', abs, r, await commit(abs, r, `<${tagAt(source, loc)}> ${b.dir === 'up' ? 'subido' : 'bajado'}`, source))
    },

    /** Cambia el texto fijo de un elemento */
    'POST /text': async (b: { loc: string; text: string }) => {
      assertStrings(b, 'loc', 'text')
      const { abs, loc, source } = await target(b.loc)
      return commit(abs, setText(source, loc.line, loc.column, b.text), 'texto', source)
    },

    /** Cambia (o quita, con null) un atributo fijo: alt, src, href, title, aria-label, placeholder */
    'POST /attr': async (b: { loc: string; name: string; value: string | null }) => {
      assertStrings(b, 'loc', 'name')
      if (b.value !== null && typeof b.value !== 'string') throw new HttpError(400, 'value inválido')
      const { abs, loc, source } = await target(b.loc)
      return commit(abs, setAttr(source, loc.line, loc.column, b.name, b.value), `${b.name}`, source)
    },

    /**
     * Copia una imagen a `public/images/` y devuelve la ruta con la que usarla (`/images/foto.png`).
     * Si ya hay un fichero con ese nombre y el mismo contenido se reutiliza; si el contenido es
     * otro, se guarda con un sufijo (`foto-2.png`). Nunca pisa nada. No entra en el historial de
     * deshacer: deshacer quita el `<img>`, pero la imagen se queda en la carpeta.
     */
    'POST /asset': async (b: { name: string; data: string }) => {
      assertStrings(b, 'name', 'data')
      if (!publicDir) throw new HttpError(400, 'Este proyecto no tiene carpeta public/: no sé dónde guardar la imagen.')
      const m = /^(.+?)(?:\.([A-Za-z0-9]+))?$/.exec(path.basename(b.name))
      const ext = (m?.[2] ?? '').toLowerCase()
      if (!IMAGE_TYPES.includes(ext)) throw new HttpError(400, `Tipo de imagen no admitido ".${ext}". Admitidos: ${IMAGE_TYPES.join(', ')}.`)
      const stem = m![1].toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'imagen'
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b.data)) throw new HttpError(400, 'La imagen no llegó bien codificada.')
      const bytes = Buffer.from(b.data, 'base64')
      if (!bytes.length) throw new HttpError(400, 'La imagen está vacía.')
      if (bytes.length > MAX_IMAGE_BYTES) throw new HttpError(400, `La imagen pesa ${(bytes.length / 1048576).toFixed(1)} MB; el máximo son ${MAX_IMAGE_BYTES / 1048576} MB.`)

      const dir = path.join(publicDir, 'images')
      await fs.mkdir(dir, { recursive: true })
      for (let n = 1; n < 1000; n++) {
        const name = `${stem}${n === 1 ? '' : `-${n}`}.${ext}`
        const abs = path.join(dir, name)
        const existing = await readBuffer(abs)
        if (existing === null) {
          await fs.writeFile(abs, bytes, { flag: 'wx' })
          return { ok: true, src: `/images/${name}`, reused: false }
        }
        if (existing.equals(bytes)) return { ok: true, src: `/images/${name}`, reused: true }
      }
      throw new HttpError(400, 'Hay demasiadas imágenes con ese nombre.')
    },

    'POST /prop': async (b: { loc: string; name: string; value: string | boolean | null }) => {
      const loc = parseLocId(b.loc)
      if (!loc) throw new HttpError(400, 'loc inválido')
      const abs = safePath(loc.file)
      const source = await fs.readFile(abs, 'utf8')
      const found = findNodeAt(source, loc.line, loc.column)
      if (!found) throw new HttpError(404, 'No encuentro la instancia.')
      const compAbs = await resolveImport(source, found.node.tag, abs)
      const props = compAbs ? extractProps(await fs.readFile(compAbs, 'utf8')) : []
      const def = props.find((p) => p.name === b.name) ?? { name: b.name, kind: 'unknown' as const, optional: true }
      return commit(abs, setProp(source, loc.line, loc.column, def, b.value), `${found.node.tag}.${b.name} → ${b.value}`, source)
    },

    'GET /folders': async () => ({ folders: await listFolders() }),

    /**
     * Crea un componente nuevo y, si se indica `insertAt`, lo inserta como último hijo
     * de ese elemento. Todo o nada: si no puede insertarlo, no crea ni escribe nada.
     * Se niega a sobrescribir un archivo que ya existe.
     */
    'POST /create-component': async (b: { spec: ComponentSpec; insertAt?: string | null }) => {
      assertSpec(b?.spec)
      const made = createComponent(b.spec, await tokens())
      if (!made.ok) return made

      const abs = safePath(made.file)
      if ((await readOrNull(abs)) !== null) {
        return { ok: false, reason: `Ya existe ${made.file}. No lo sobrescribo: elige otro nombre u otra carpeta.`, needsAgent: false }
      }

      const changes: Change[] = [{ file: abs, before: null, after: made.code }]
      let inserted: { file: string; line: string } | null = null

      if (b.insertAt) {
        const loc = parseLocId(b.insertAt)
        if (!loc) throw new HttpError(400, 'insertAt inválido')
        const targetAbs = safePath(loc.file)
        const source = await fs.readFile(targetAbs, 'utf8')
        const r = insertInstance(source, loc.line, loc.column, { name: b.spec.name, importPath: importPathFor(targetAbs, abs) })
        if (!r.ok) return { ...r, reason: `No se ha creado nada. ${r.reason}` }
        changes.push({ file: targetAbs, before: source, after: r.code })
        inserted = { file: loc.file, line: r.after }
      }

      // Si falla a medias, se devuelve todo a como estaba
      const done: Change[] = []
      try {
        for (const c of changes) {
          const createdDir = await put(c.file, c.after)
          if (createdDir) c.createdDir = createdDir
          done.push(c)
        }
      } catch (e) {
        for (const c of done.reverse()) await put(c.file, c.before).catch(() => {})
        throw e
      }

      const label = `Componente ${b.spec.name} creado` + (inserted ? ` e insertado en ${inserted.file.split('/').pop()}` : '')
      record(label, changes)
      return { ok: true, file: made.file, label, before: '', after: inserted?.line ?? '', created: made.file, insertedIn: inserted?.file ?? null, code: made.code }
    },

    'POST /undo': async () => moveHistory(undoStack, redoStack, 'before'),
    'POST /redo': async () => moveHistory(redoStack, undoStack, 'after'),
    'GET /history': async () => ({ undo: undoStack.length, redo: redoStack.length }),
  }

  /**
   * Deshace (`restore: 'before'`) o rehace (`'after'`) un paso del historial.
   * Antes de tocar nada comprueba que TODOS los archivos del paso están como el panel
   * los dejó; si alguno ha cambiado fuera del panel, no escribe nada y vacía el historial.
   * Al deshacer se restaura en orden inverso (primero quita el import, luego borra el
   * componente) para que Vite nunca vea un import a un archivo que no existe.
   */
  async function moveHistory(from: HistoryEntry[], to: HistoryEntry[], restore: 'before' | 'after') {
    const entry = from.pop()
    if (!entry) return { ok: false, reason: 'No hay nada que deshacer.', needsAgent: false }
    const expected = restore === 'before' ? 'after' : 'before'

    for (const c of entry.changes) {
      if ((await readOrNull(c.file)) !== c[expected]) {
        from.length = 0
        return { ok: false, reason: `${rel(c.file)} ha cambiado fuera del panel; se vacía el historial para no pisar tu código.`, needsAgent: false }
      }
    }
    const ordered = restore === 'before' ? [...entry.changes].reverse() : entry.changes
    for (const c of ordered) {
      await put(c.file, c[restore])
      if (restore === 'before' && c.createdDir) await removeCreatedDirs(c.file, c.createdDir)
    }
    to.push(entry)
    // Con un solo archivo se puede decir en qué línea ha cambiado; con varios (crear + insertar), no
    const [only] = entry.changes
    const line = entry.changes.length === 1 && only.before !== null && only.after !== null ? firstDiffLine(only.before, only.after) : undefined
    return { ok: true, file: rel(entry.changes[0].file), label: entry.label, line }
  }

  return {
    name: 'vue-design-bridge',
    enforce: 'pre',
    apply: 'serve', // solo en desarrollo: el build de producción no lleva ni un atributo

    configResolved(config) {
      viteRoot = config.root
      publicDir = config.publicDir || ''
      root = opts.root ? path.resolve(config.root, opts.root) : config.root
      aliases = (config.resolve?.alias as Alias[] | undefined) ?? []
      if (!opts.themeFile) themeFile = findThemeFile(root, include) ?? themeFile
      enabled = config.command === 'serve'
    },

    // Backend que sirve su propio HTML: el panel entra por el módulo de entrada configurado
    transform(code, id) {
      if (enabled && opts.entry && rel(id.split('?')[0]) === opts.entry.replace(/^\.\//, '')) {
        return { code: `${code}\n;${ENTRY_INJECT}\n`, map: null }
      }
      if (!enabled || id.includes('?') || !id.endsWith('.vue')) return
      const r = rel(id)
      if (!editable(r)) return
      return annotate(code, r) ?? undefined
    },

    // Vite sirve el HTML (SPA): el panel se añade sin tocar main.ts
    // Las páginas del propio workbench quedan fuera: el shell monta su panel y el lienzo no lleva ninguno
    transformIndexHtml(_html: string, ctx?: { path?: string }) {
      if (!enabled || opts.entry || (ctx?.path ?? '').startsWith(SHELL_PATH)) return
      return [
        // Lo primero del <head>, para que el grabador esté puesto antes de que la app haga su primera llamada
        { tag: 'script', attrs: { type: 'module', src: RECORDER_MODULE }, injectTo: 'head-prepend' as const },
        { tag: 'script', attrs: { type: 'module' }, children: INJECT, injectTo: 'body' as const },
      ]
    },

    // @vitejs/plugin-vue relee el archivo en cada cambio: le pasamos la versión anotada
    handleHotUpdate(ctx) {
      const r = rel(ctx.file)
      if (!editable(r)) return
      const read = ctx.read
      ctx.read = async () => annotate(await read(), r)?.code ?? (await read())
    },

    configureServer(server: ViteDevServer) {
      devServer = server
      // Backend que sirve el HTML: va el primero. Lo que es de Vite pasa de largo; el resto, al backend.
      if (appTarget) {
        const proxy = createProxy({
          target: appTarget,
          isVite: (req) => isViteRequest(req.method, req.url, req.headers.accept, viteServes),
          inject: {
            head: `<script type="module" src="${RECORDER_MODULE}"></script>`,
            body: `<script type="module" src="${AUTO_MODULE}"></script>`,
          },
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
        // Así otra web local no puede escribir en los .vue del proyecto.
        const origin = req.headers.origin
        if (origin) {
          const sameOrigin = (() => { try { return new URL(origin).host === req.headers.host } catch { return false } })()
          if (!sameOrigin && !(opts.cors ?? []).includes(origin)) {
            res.statusCode = 403
            res.setHeader('Content-Type', 'application/json')
            return res.end(JSON.stringify({ ok: false, reason: `Origen no permitido: ${origin}`, needsAgent: false }))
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
        const handler = handlers[`${req.method} ${url.pathname}`]
        res.setHeader('Content-Type', 'application/json')
        try {
          if (!handler) throw new HttpError(404, 'Ruta desconocida')
          const body = req.method === 'POST' ? await readJson(req) : undefined
          res.end(JSON.stringify(await handler(body, url)))
        } catch (e) {
          res.statusCode = e instanceof HttpError ? e.status : 500
          res.end(JSON.stringify({ ok: false, reason: (e as Error).message, needsAgent: false }))
        }
      })
    },
  }
}

/** Un hash corto del contenido de un archivo: dice si ha cambiado desde que se leyó */
const sha1 = (text: string) => createHash('sha1').update(text).digest('hex')

/** Tope de lo que se guarda desde el visor: un .vue de más de esto no es un componente */
const MAX_SAVE_CHARS = 2_000_000

/**
 * Dónde está el elemento entre sus hermanos (para habilitar subir y bajar en el panel). El raíz de la
 * plantilla no tiene padre y no se puede ni mover ni borrar.
 */
function siblingInfo(found: { node: unknown; ancestors: { children: any[] }[] }) {
  const parent = found.ancestors[found.ancestors.length - 1]
  if (!parent) return { isRoot: true, index: 0, count: 1 }
  const siblings = parent.children.filter((c: any) => c.type === 1)
  return { isRoot: false, index: siblings.indexOf(found.node), count: siblings.length }
}

/** Primera línea (1-based) en la que dos versiones de un archivo difieren */
function firstDiffLine(a: string, b: string) {
  const A = a.split('\n')
  const B = b.split('\n')
  let i = 0
  while (i < A.length && i < B.length && A[i] === B[i]) i++
  return i + 1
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

function assertElement(e: any): asserts e is ElementSpec {
  const str = (v: unknown) => typeof v === 'string'
  const valid =
    e && typeof e === 'object' && str(e.tag) &&
    (e.text === undefined || str(e.text)) &&
    (e.position === undefined || PLACEMENTS.includes(e.position)) &&
    (e.src === undefined || str(e.src)) &&
    (e.alt === undefined || str(e.alt)) &&
    (e.classes === undefined || (Array.isArray(e.classes) && e.classes.every(str)))
  if (!valid) throw new HttpError(400, 'Especificación de elemento inválida')
}

/** El cuerpo viene del navegador: se comprueba la forma antes de pasárselo al generador */
function assertSpec(s: any): asserts s is ComponentSpec {
  const str = (v: unknown) => typeof v === 'string'
  const valid =
    s && typeof s === 'object' &&
    str(s.name) && str(s.dir) && str(s.tag) && typeof s.slot === 'boolean' &&
    Array.isArray(s.classes) && s.classes.every(str) &&
    Array.isArray(s.props) &&
    s.props.every((p: any) => p && str(p.name) && str(p.kind) && (p.options === undefined || (Array.isArray(p.options) && p.options.every(str))))
  if (!valid) throw new HttpError(400, 'Especificación de componente inválida')
}

/** Tope del cuerpo de una petición: una imagen de 5 MB en base64 pesa ~6,7 MB */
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
