import type { GroupId, Tokens } from '../shared/classes'
import type { TokenRow, Usage } from '../server/tokensFile'
import type { WorkbenchFile } from '../server/files'
import type { DesignState } from '../server/states'

import type { Fixtures } from '../shared/http'
import type { ClassIndex } from '../server/tailwindClasses'
import type { Placement } from '../shared/tags'

export type FixturesResponse = { ok: true; count: number } | { ok: false; reason: string }
export type StateResponse = { ok: true; states: DesignState[] } | { ok: false; reason: string }

export type { TokenRow, Usage }

/** Gestor de tokens: los tokens del CSS con sus modos, y las primitivas del Tailwind instalado */
export interface TokenModel {
  /** CSS donde viven los tokens, relativo a la raíz */
  file: string
  /** Siempre empieza por `base` */
  modes: string[]
  tokens: TokenRow[]
  tailwind: { version: string; primitives: { name: string; value: string }[] }
}

export interface ThemeTokens extends Tokens {
  colorValues: Record<string, string>
}

/** Un atributo editable de un elemento: su valor fijo, o `dynamic` si viene de una expresión */
export interface AttrInfo {
  name: string
  value: string
  dynamic: boolean
}

/** Dónde está el elemento entre sus hermanos (para subir/bajar) y el texto/atributos que se pueden editar */
interface Arrangeable {
  text: string | null
  isRoot: boolean
  index: number
  count: number
}

export interface NodeInfo extends Arrangeable {
  attrs: AttrInfo[]
  file: string
  line: number
  column: number
  tag: string
  staticClasses: string[]
  hasDynamicClass: boolean
  inLoop: boolean
  conditional: boolean
}

export interface PropDef {
  name: string
  kind: 'enum' | 'boolean' | 'string' | 'unknown'
  options?: string[]
  default?: string | boolean | null
  optional: boolean
}

export interface InstanceInfo extends Arrangeable {
  file: string
  line: number
  column: number
  name: string
  componentFile: string | null
  props: PropDef[]
  values: Record<string, string | boolean>
  dynamic: Record<string, string>
}

/** Un archivo para el visor de código, con el rango de líneas del elemento seleccionado */
export interface SourceInfo {
  file: string
  code: string
  /** Hash de lo que hay en disco: se devuelve al guardar para no pisar cambios hechos por otro lado */
  hash: string
  line: number
  endLine: number
  /** false si el archivo ha cambiado y el elemento ya no está en esa posición */
  found: boolean
}

/** Lo que el esquema necesita de una instancia: su nombre y las props tal como están escritas */
export type InstanceBrief =
  | { name: string; values: Record<string, string | boolean>; dynamic: Record<string, string>; error?: undefined }
  | { error: string }

/** Especificación de un componente nuevo (la misma forma que valida el servidor) */
export interface ComponentSpec {
  name: string
  dir: string
  tag: string
  slot: boolean
  classes: string[]
  props: { name: string; kind: 'enum' | 'boolean' | 'string'; options?: string[]; default?: string | boolean | null }[]
}

/** Lo que se inserta: ver `ElementSpec` en el servidor */
export interface ElementInput {
  tag: string
  text?: string
  classes?: string[]
  position?: Placement
  src?: string
  alt?: string
}

/** Lo que se inserta: un elemento nuevo, o la instancia de un componente que ya existe (su fichero) */
export type InsertInput = ElementInput | { component: string; position: Placement }

/** Las clases de Tailwind del proyecto, o `unchanged` si el hash enviado sigue siendo el actual */
export type TailwindClassesResponse =
  | ({ ok: true; hash: string } & (ClassIndex | { unchanged: true }))
  | { ok: false; reason: string }

export type WriteResponse =
  | {
      ok: true
      file: string
      label: string
      before?: string
      after?: string
      /** Línea (1-based) donde ha cambiado el archivo, si se sabe */
      line?: number
      /** Solo al crear un componente: archivo creado, dónde se insertó y el código generado */
      created?: string
      /** Solo al mover: la ubicación en el código donde ha quedado el elemento */
      moved?: string
      /** Solo al insertar un elemento: su ubicación en el código (`src/Home.vue:12:7`) */
      inserted?: string
      /** Solo al insertar: dónde ha quedado el elemento que estaba seleccionado (lo escrito antes lo desplaza) */
      anchor?: string
      insertedIn?: string | null
      code?: string
    }
  | {
      ok: false
      /** Solo al guardar código: el archivo cambió en disco desde que se abrió (y su hash actual) */
      conflict?: boolean
      hash?: string
      /** Solo al guardar código: el archivo no se podría leer, y no se guarda */
      invalid?: boolean
      reason: string
      needsAgent: boolean
      /** Al borrar un token: las líneas de los .vue cuyas clases lo usan */
      usages?: Usage[]
    }

/**
 * Origen del servidor de Vite: el mismo desde el que se cargó este módulo. En una SPA coincide
 * con el de la página; con un backend que sirve el HTML (Rails, Laravel…) la página es otra y la API no.
 */
const ORIGIN = import.meta.url.startsWith('http') ? new URL(import.meta.url).origin : ''

async function req<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${ORIGIN}/__dsb${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json()
  if (!res.ok && method === 'GET') throw new Error(data.reason ?? res.statusText)
  return data as T
}

export const api = {
  tokens: () => req<ThemeTokens>('GET', '/tokens'),
  files: () => req<{ files: WorkbenchFile[] }>('GET', '/files'),
  config: () => req<{ app: string | null }>('GET', '/config'),
  fixtures: () => req<{ fixtures: Fixtures }>('GET', '/fixtures'),
  saveFixtures: (entries: Fixtures) => req<FixturesResponse>('POST', '/fixtures', { entries }),
  clearFixtures: () => req<FixturesResponse>('POST', '/fixtures-clear'),
  states: () => req<{ states: Record<string, DesignState[]> }>('GET', '/states'),
  saveState: (file: string, state: DesignState) => req<StateResponse>('POST', '/state', { file, state }),
  deleteState: (file: string, name: string) => req<StateResponse>('POST', '/state-delete', { file, name }),
  node: (loc: string) => req<NodeInfo>('GET', `/node?loc=${encodeURIComponent(loc)}`),
  instance: (loc: string) => req<InstanceInfo>('GET', `/instance?loc=${encodeURIComponent(loc)}`),
  setGroup: (loc: string, group: GroupId, value: string | null, dynamicConflicts: string[]) =>
    req<WriteResponse>('POST', '/group', { loc, group, value, dynamicConflicts }),
  setClasses: (loc: string, classes: string[]) => req<WriteResponse>('POST', '/classes', { loc, classes }),
  setProp: (loc: string, name: string, value: string | boolean | null) =>
    req<WriteResponse>('POST', '/prop', { loc, name, value }),
  source: (loc: string) => req<SourceInfo>('GET', `/source?loc=${encodeURIComponent(loc)}`),
  instances: (locs: string[]) => req<{ instances: Record<string, InstanceBrief> }>('POST', '/instances', { locs }),
  addElement: (loc: string, element: ElementInput) => req<WriteResponse>('POST', '/element', { loc, element }),
  addInstance: (loc: string, file: string, position: Placement) => req<WriteResponse>('POST', '/instance-add', { loc, file, position }),
  setTag: (loc: string, tag: string) => req<WriteResponse>('POST', '/tag', { loc, tag }),
  fileHash: (file: string) => req<{ ok: true; hash: string } | { ok: false; reason: string }>('GET', `/file-hash?file=${encodeURIComponent(file)}`),
  tailwindClasses: (hash?: string) => req<TailwindClassesResponse>('GET', `/tailwind-classes${hash ? `?hash=${hash}` : ''}`),
  tailwindCss: (candidate: string) => req<{ css: string | null }>('GET', `/tailwind-css?c=${encodeURIComponent(candidate)}`),
  save: (file: string, code: string, base: string) =>
    req<WriteResponse & { hash?: string }>('POST', '/save', { file, code, base }),
  remove: (loc: string) => req<WriteResponse>('POST', '/delete', { loc }),
  step: (loc: string, dir: 'up' | 'down') => req<WriteResponse>('POST', '/step', { loc, dir }),
  move: (loc: string, target: string, position: Placement) => req<WriteResponse>('POST', '/move', { loc, target, position }),
  setText: (loc: string, text: string) => req<WriteResponse>('POST', '/text', { loc, text }),
  setAttr: (loc: string, name: string, value: string | null) => req<WriteResponse>('POST', '/attr', { loc, name, value }),
  uploadAsset: (name: string, data: string) =>
    req<{ ok: true; src: string; reused: boolean } | { ok: false; reason: string }>('POST', '/asset', { name, data }),
  folders: () => req<{ folders: string[] }>('GET', '/folders'),
  createComponent: (spec: ComponentSpec, insertAt: string | null) =>
    req<WriteResponse>('POST', '/create-component', { spec, insertAt }),
  tokenModel: () => req<TokenModel>('GET', '/token-model'),
  setToken: (name: string, mode: string, value: string) => req<WriteResponse>('POST', '/token', { name, mode, value }),
  createToken: (name: string, value: string) => req<WriteResponse>('POST', '/token-create', { name, value }),
  clearToken: (name: string, mode: string) => req<WriteResponse>('POST', '/token-clear', { name, mode }),
  deleteToken: (name: string, force = false) => req<WriteResponse>('POST', '/token-delete', { name, force }),
  mode: (action: 'add' | 'rename' | 'delete', name: string, to?: string) => req<WriteResponse>('POST', '/mode', { action, name, to }),
  undo: () => req<WriteResponse>('POST', '/undo'),
  redo: () => req<WriteResponse>('POST', '/redo'),
  history: () => req<{ undo: number; redo: number }>('GET', '/history'),
}
