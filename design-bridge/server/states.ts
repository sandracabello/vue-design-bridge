/**
 * Estados guardados de un componente: una combinación de props (y de contenido del slot) con
 * nombre, p. ej. «Botón deshabilitado». Viven en un JSON dentro del proyecto para poder
 * versionarlos en git. Son datos de previsualización: no tocan ningún .vue.
 */

/** Lo que puede valer una prop de un estado: JSON (los objetos y listas son los datos de los modelos) */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

export interface DesignState {
  name: string
  props: Record<string, JsonValue>
  slot?: string
}

/** Estados por fichero: la clave es la ruta del .vue relativa a la raíz del proyecto */
export type StatesFile = Record<string, DesignState[]>

export const STATES_FILE = '.design-bridge/states.json'

const MAX_NAME = 60
const MAX_SLOT = 500
const MAX_PROPS = 50
/** Un modelo de ejemplo no tiene por qué ser profundo: más que esto casi seguro es un error (o un ciclo) */
const MAX_DEPTH = 8
/** Tamaño de las props de un estado, ya escritas: el fichero se versiona en git y tiene que seguir siendo legible */
const MAX_PROPS_CHARS = 50_000

/** Lee el contenido del JSON. `null` (no existe todavía) es un fichero vacío; si está corrupto, falla en vez de pisarlo. */
export function parseStates(text: string | null): StatesFile {
  if (text === null || text.trim() === '') return {}
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error(`${STATES_FILE} no es un JSON válido. Corrígelo o bórralo: no lo sobrescribo.`)
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${STATES_FILE} debe ser un objeto { fichero: [estados] }.`)
  const out: StatesFile = {}
  for (const [file, list] of Object.entries(data)) {
    if (!Array.isArray(list)) continue
    out[file] = list.flatMap((s) => {
      try {
        return [validateState(s)]
      } catch {
        return [] // una entrada rota no tumba las demás
      }
    })
  }
  return out
}

/** ¿Es un valor que se puede guardar como JSON? Números finitos, objetos planos y no demasiado hondos */
function isJson(v: unknown, depth: number): boolean {
  if (depth > MAX_DEPTH) return false
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true
  if (typeof v === 'number') return Number.isFinite(v)
  if (Array.isArray(v)) return v.every((x) => isJson(x, depth + 1))
  if (typeof v === 'object') return Object.getPrototypeOf(v) === Object.prototype && Object.values(v as object).every((x) => isJson(x, depth + 1))
  return false
}

/** El cuerpo viene del navegador: comprueba la forma antes de guardarlo */
export function validateState(x: unknown): DesignState {
  const s = x as Partial<DesignState> | null
  if (!s || typeof s !== 'object') throw new Error('Estado inválido.')
  const name = typeof s.name === 'string' ? s.name.trim() : ''
  if (!name) throw new Error('El estado necesita un nombre.')
  if (name.length > MAX_NAME) throw new Error(`El nombre del estado no puede pasar de ${MAX_NAME} caracteres.`)
  if (!s.props || typeof s.props !== 'object' || Array.isArray(s.props)) throw new Error('Las props del estado deben ser un objeto.')
  const entries = Object.entries(s.props)
  if (entries.length > MAX_PROPS) throw new Error(`Un estado no puede tener más de ${MAX_PROPS} props.`)
  const props: DesignState['props'] = {}
  for (const [k, v] of entries) {
    if (!isJson(v, 0)) throw new Error(`La prop «${k}» solo puede ser texto, número, booleano, lista u objeto (máximo ${MAX_DEPTH} niveles).`)
    props[k] = v as JsonValue
  }
  if (JSON.stringify(props).length > MAX_PROPS_CHARS) throw new Error(`Las props del estado ocupan demasiado (más de ${MAX_PROPS_CHARS / 1000} mil caracteres).`)
  if (s.slot !== undefined && (typeof s.slot !== 'string' || s.slot.length > MAX_SLOT)) throw new Error(`El contenido del slot debe ser texto de hasta ${MAX_SLOT} caracteres.`)
  return { name, props, ...(s.slot ? { slot: s.slot } : {}) }
}

/** Guarda un estado: si ya hay uno con ese nombre en ese fichero, lo sustituye en su sitio */
export function saveState(all: StatesFile, file: string, state: DesignState): StatesFile {
  const list = all[file] ?? []
  const i = list.findIndex((s) => s.name === state.name)
  return { ...all, [file]: i < 0 ? [...list, state] : list.map((s, j) => (j === i ? state : s)) }
}

/** Borra un estado. Si el fichero se queda sin ninguno, desaparece del JSON. */
export function deleteState(all: StatesFile, file: string, name: string): StatesFile {
  const rest = (all[file] ?? []).filter((s) => s.name !== name)
  const { [file]: _gone, ...others } = all
  return rest.length ? { ...others, [file]: rest } : others
}

/** JSON estable para git: ficheros ordenados, sangría de 2 y salto de línea final */
export function serializeStates(all: StatesFile): string {
  const sorted = Object.fromEntries(Object.entries(all).sort(([a], [b]) => a.localeCompare(b)))
  return JSON.stringify(sorted, null, 2) + '\n'
}
