import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin, ViteDevServer } from 'vite'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { annotate, findNodeAt, parseLocId, resolveComponentImport, TAG_COMPONENT } from './sfc'
import { readTokens } from './theme'
import { readTailwindTheme } from './tailwindTheme'
import { parseTokens, setToken, createToken, clearTokenMode, deleteToken, addMode, renameMode, deleteMode, findClassUsages, type TokenResult } from './tokensFile'
import { extractProps } from './props'
import { setGroup, setProp, setClassList, insertInstance, insertElement, readStaticClasses, readInstanceProps, type ElementSpec, type WriteResult } from './writer'
import { createComponent, type ComponentSpec } from './creator'
import { describeFiles, DEFAULT_VIEW_DIRS } from './files'
import { renderHtml, shellHtml, SHELL_PATH, RENDER_PATH } from './pages'
import { parseStates, validateState, saveState, deleteState, serializeStates, STATES_FILE, type StatesFile } from './states'
import type { GroupId } from '../shared/classes'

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
}

/** Ruta absoluta del módulo del panel, en el formato que Vite sirve fuera de la raíz (`/@fs/...`) */
const PANEL_MODULE = '/@fs/' + fileURLToPath(new URL('../client/mount.ts', import.meta.url)).split(path.sep).join('/').replace(/^\//, '')
/** Carga el panel de forma diferida. mountDesignBridge ignora una segunda llamada, así que es seguro inyectarlo dos veces. */
const INJECT = `import(${JSON.stringify(PANEL_MODULE)}).then((m) => m.mountDesignBridge())`

/** Un cambio en un archivo. `null` = el archivo no existe (antes de crearlo / después de borrarlo). */
interface Change { file: string; before: string | null; after: string | null }
/** Un paso del historial: puede tocar varios archivos y se deshace de una vez */
interface HistoryEntry { label: string; changes: Change[] }

export default function designBridge(opts: DesignBridgeOptions = {}): Plugin {
  const include = opts.include ?? ['src/']
  const themeFile = opts.themeFile ?? 'src/style.css'
  const viewDirs = opts.views ?? DEFAULT_VIEW_DIRS
  let root = process.cwd()
  /** Raíz de Vite: las URLs que se sirven son relativas a ella, no a `root` */
  let viteRoot = process.cwd()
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
    } else {
      await fs.mkdir(path.dirname(abs), { recursive: true })
      await fs.writeFile(abs, content)
    }
  }

  function record(label: string, changes: Change[]) {
    undoStack.push({ label, changes })
    redoStack.length = 0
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
      if (depth >= 3) return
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

  /** Los .vue editables, para avisar de qué clases usan un token antes de borrarlo */
  async function readVueFiles() {
    const out: { file: string; source: string }[] = []
    for (const dir of await listFolders()) {
      for (const e of await fs.readdir(path.resolve(root, dir), { withFileTypes: true })) {
        if (e.isFile() && e.name.endsWith('.vue')) {
          out.push({ file: `${dir}/${e.name}`, source: await fs.readFile(path.resolve(root, dir, e.name), 'utf8') })
        }
      }
    }
    return out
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
      return { file: loc.file, code, line: loc.line, endLine: found?.node.loc.end.line ?? loc.line, found: !!found }
    },

    /** Información de una instancia de componente: props declaradas y valores en el template */
    'GET /instance': async (_b, url) => {
      const loc = parseLocId(url.searchParams.get('loc') ?? '')
      if (!loc) throw new HttpError(400, 'loc inválido')
      const abs = safePath(loc.file)
      const source = await fs.readFile(abs, 'utf8')
      const found = findNodeAt(source, loc.line, loc.column)
      if (!found || found.node.tagType !== TAG_COMPONENT) throw new HttpError(404, 'No encuentro la instancia.')
      const compAbs = resolveComponentImport(source, found.node.tag, abs)
      const compSource = compAbs ? await fs.readFile(compAbs, 'utf8').catch(() => null) : null
      return {
        file: loc.file,
        line: loc.line,
        column: loc.column,
        name: found.node.tag,
        componentFile: compAbs ? rel(compAbs) : null,
        props: compSource ? extractProps(compSource) : [],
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

    /** Añade un elemento (con texto y clases opcionales) como último hijo del seleccionado */
    'POST /element': async (b: { loc: string; element: ElementSpec }) => {
      assertElement(b?.element)
      const loc = parseLocId(b.loc)
      if (!loc) throw new HttpError(400, 'loc inválido')
      const abs = safePath(loc.file)
      const source = await fs.readFile(abs, 'utf8')
      const r = insertElement(source, loc.line, loc.column, b.element, await tokens())
      return commit(abs, r, `<${b.element.tag}> insertado`, source)
    },

    'POST /prop': async (b: { loc: string; name: string; value: string | boolean | null }) => {
      const loc = parseLocId(b.loc)
      if (!loc) throw new HttpError(400, 'loc inválido')
      const abs = safePath(loc.file)
      const source = await fs.readFile(abs, 'utf8')
      const found = findNodeAt(source, loc.line, loc.column)
      if (!found) throw new HttpError(404, 'No encuentro la instancia.')
      const compAbs = resolveComponentImport(source, found.node.tag, abs)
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
          await put(c.file, c.after)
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
    for (const c of ordered) await put(c.file, c[restore])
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
      root = opts.root ? path.resolve(config.root, opts.root) : config.root
      enabled = config.command === 'serve'
    },

    // Backend que sirve su propio HTML: el panel entra por el módulo de entrada configurado
    transform(code, id) {
      if (enabled && opts.entry && rel(id.split('?')[0]) === opts.entry.replace(/^\.\//, '')) {
        return { code: `${code}\n;${INJECT}\n`, map: null }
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
      return [{ tag: 'script', attrs: { type: 'module' }, children: INJECT, injectTo: 'body' as const }]
    },

    // @vitejs/plugin-vue relee el archivo en cada cambio: le pasamos la versión anotada
    handleHotUpdate(ctx) {
      const r = rel(ctx.file)
      if (!editable(r)) return
      const read = ctx.read
      ctx.read = async () => annotate(await read(), r)?.code ?? (await read())
    },

    configureServer(server: ViteDevServer) {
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

function readJson(req: IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (c) => (data += c))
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
