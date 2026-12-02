import { splitClasses } from '../../shared/classes'
import { classifyFile } from '../../server/files'
import type { ComponentSpec, PropKind, PropSpec } from '../../server/creator'

/**
 * Lógica del formulario «Nuevo»: pasa lo que escribe la persona a la especificación que entiende
 * el generador de componentes. Sin Vue ni DOM, para poder probarla.
 */

export type NewKind = 'component' | 'view'

export interface PropRow {
  name: string
  kind: PropKind
  /** Solo variantes: opciones separadas por comas */
  options: string
  default: string
}

export interface NewForm {
  kind: NewKind
  name: string
  /** Carpeta existente, relativa a la raíz del proyecto */
  folder: string
  /** Subcarpeta opcional dentro de `folder`, que se crea si no existe */
  subfolder: string
  tag: string
  slot: boolean
  classes: string
  props: PropRow[]
}

export const NAME = /^[A-Z][A-Za-z0-9]*$/

/** `mi vista nueva` → `MiVistaNueva`. Quita acentos y todo lo que no sea letra o número. */
export function toPascal(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join('')
}

const list = (text: string) => text.split(',').map((s) => s.trim()).filter(Boolean)

export function buildSpec(f: NewForm): ComponentSpec {
  const props: PropSpec[] = f.props
    .filter((p) => p.name.trim())
    .map((p): PropSpec => {
      const name = p.name.trim()
      if (p.kind === 'enum') return { name, kind: 'enum', options: list(p.options), default: p.default.trim() || null }
      if (p.kind === 'string') return { name, kind: 'string', default: p.default.trim() || null }
      return { name, kind: 'boolean', default: null }
    })
  return {
    name: f.name.trim(),
    dir: [f.folder, f.subfolder.trim().replace(/^\/+|\/+$/g, '')].filter(Boolean).join('/'),
    tag: f.tag,
    slot: f.slot,
    classes: splitClasses(f.classes),
    props,
  }
}

/** Primer motivo por el que el formulario aún no se puede enviar, o null si está listo */
export function formProblem(f: NewForm): string | null {
  if (!f.name.trim()) return 'Escribe un nombre.'
  if (!NAME.test(f.name.trim())) return 'El nombre va en PascalCase, sin espacios: por ejemplo ProductCard.'
  if (!f.folder) return 'Elige una carpeta.'
  return null
}

/**
 * Carpeta (y subcarpeta) con la que se abre el formulario. Una vista busca una carpeta de vistas;
 * si no hay ninguna, propone crear `views` dentro de la primera. Un componente busca una carpeta
 * `components` y, si no la hay, la primera que no sea de vistas.
 */
export function defaultLocation(kind: NewKind, folders: string[], viewDirs?: string[]): { folder: string; subfolder: string } {
  if (folders.length === 0) return { folder: '', subfolder: '' }
  const isView = (f: string) => classifyFile(`${f}/x.vue`, viewDirs) === 'view'
  if (kind === 'view') {
    const found = folders.find(isView)
    if (found) return { folder: found, subfolder: '' }
    return { folder: [...folders].sort((a, b) => a.length - b.length)[0], subfolder: 'views' }
  }
  const components = folders.find((f) => /(^|\/)components$/i.test(f))
  return { folder: components ?? folders.find((f) => !isView(f)) ?? folders[0], subfolder: '' }
}

/** Forma inicial del formulario según sea componente o vista */
export function emptyForm(kind: NewKind, folders: string[], viewDirs?: string[]): NewForm {
  const { folder, subfolder } = defaultLocation(kind, folders, viewDirs)
  return { kind, name: '', folder, subfolder, tag: kind === 'view' ? 'section' : 'div', slot: false, classes: '', props: [] }
}

export const emptyProp = (): PropRow => ({ name: '', kind: 'string', options: '', default: '' })

/**
 * Una vista nueva es solo el fichero: para que aparezca en la app hay que conectarla, y eso
 * depende del proyecto (router de Vue, o una ruta y un controlador en el backend). Se deja
 * escrito para pegárselo a un agente, sin suponer ninguna tecnología.
 */
export function viewInstruction(file: string, name: string): string {
  return (
    `He creado la vista ${file} (componente ${name}) y todavía no es alcanzable desde la app. ` +
    `Conéctala a una ruta nueva siguiendo la convención de este proyecto: si hay un router de Vue, ` +
    `registra la ruta allí; si las páginas las resuelve el backend (por ejemplo con Inertia), añade la ruta y el controlador que la rendericen. ` +
    `Mira cómo están conectadas las otras vistas y haz lo mismo. No cambies el contenido de ${file}.`
  )
}
