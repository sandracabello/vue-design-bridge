/**
 * Grupos de clases de Tailwind que el panel sabe editar.
 * Compartido entre el panel (para leer valores) y el servidor (para escribir).
 *
 * Solo se tocan clases "base": las que llevan variante (hover:, md:, focus:…)
 * se dejan tal cual.
 */

export interface Tokens {
  colors: string[]
  radius: string[]
  textSizes: string[]
  fontWeights: string[]
  spacing: string[]
}

export type GroupId =
  | 'px'
  | 'py'
  | 'gap'
  | 'bg'
  | 'text-color'
  | 'text-size'
  | 'font-weight'
  | 'rounded'
  | 'border-color'

export interface GroupDef {
  id: GroupId
  label: string
  /** Prefijo que se escribe: `${prefix}-${valor}` */
  prefix: string
  /** Devuelve el valor si la clase pertenece al grupo */
  match: (cls: string, t: Tokens) => string | null
  options: (t: Tokens) => string[]
}

const isBase = (cls: string) => !cls.includes(':')

function suffix(cls: string, prefix: string): string | null {
  if (!isBase(cls)) return null
  if (cls === prefix) return 'DEFAULT'
  return cls.startsWith(prefix + '-') ? cls.slice(prefix.length + 1) : null
}

const inList = (v: string | null, list: string[]) => (v !== null && list.includes(v) ? v : null)

export const GROUPS: Record<GroupId, GroupDef> = {
  px: {
    id: 'px',
    label: 'Padding horizontal',
    prefix: 'px',
    match: (c) => suffix(c, 'px'),
    options: (t) => t.spacing,
  },
  py: {
    id: 'py',
    label: 'Padding vertical',
    prefix: 'py',
    match: (c) => suffix(c, 'py'),
    options: (t) => t.spacing,
  },
  gap: {
    id: 'gap',
    label: 'Gap',
    prefix: 'gap',
    match: (c) => suffix(c, 'gap'),
    options: (t) => t.spacing,
  },
  bg: {
    id: 'bg',
    label: 'Relleno',
    prefix: 'bg',
    match: (c, t) => inList(suffix(c, 'bg'), t.colors),
    options: (t) => t.colors,
  },
  'text-color': {
    id: 'text-color',
    label: 'Color de texto',
    prefix: 'text',
    match: (c, t) => inList(suffix(c, 'text'), t.colors),
    options: (t) => t.colors,
  },
  'text-size': {
    id: 'text-size',
    label: 'Tamaño de texto',
    prefix: 'text',
    match: (c, t) => inList(suffix(c, 'text'), t.textSizes),
    options: (t) => t.textSizes,
  },
  'font-weight': {
    id: 'font-weight',
    label: 'Peso',
    prefix: 'font',
    match: (c, t) => inList(suffix(c, 'font'), t.fontWeights),
    options: (t) => t.fontWeights,
  },
  rounded: {
    id: 'rounded',
    label: 'Radio',
    prefix: 'rounded',
    match: (c, t) => inList(suffix(c, 'rounded'), [...t.radius, 'none', 'DEFAULT']),
    options: (t) => ['none', ...t.radius],
  },
  'border-color': {
    id: 'border-color',
    label: 'Color de borde',
    prefix: 'border',
    match: (c, t) => inList(suffix(c, 'border'), t.colors),
    options: (t) => t.colors,
  },
}

/** `p-4` cuenta como px-4 y py-4 a la vez */
function shorthandPadding(cls: string): string | null {
  return suffix(cls, 'p')
}

export function readGroup(classes: string[], group: GroupId, t: Tokens): string | null {
  const def = GROUPS[group]
  let value: string | null = null
  for (const c of classes) {
    const v = def.match(c, t)
    if (v !== null) value = v
    else if ((group === 'px' || group === 'py') && shorthandPadding(c) !== null) value = shorthandPadding(c)
  }
  return value
}

/** Qué clases de la lista pertenecen a un grupo (para detectar conflictos con :class) */
export function classesInGroup(classes: string[], group: GroupId, t: Tokens): string[] {
  return classes.filter(
    (c) => GROUPS[group].match(c, t) !== null || ((group === 'px' || group === 'py') && shorthandPadding(c) !== null),
  )
}

/**
 * Aplica un valor a un grupo y devuelve la nueva lista de clases.
 * value = null quita el grupo. Mantiene el orden: la clase nueva ocupa
 * el sitio de la que sustituye.
 */
export function applyGroup(classes: string[], group: GroupId, value: string | null, t: Tokens): string[] {
  const def = GROUPS[group]
  const out: string[] = []
  let insertAt = -1

  for (const c of classes) {
    if (def.match(c, t) !== null) {
      if (insertAt === -1) insertAt = out.length
      continue
    }
    // p-4 + cambio de px → py-4 se conserva, px pasa a ser el nuevo valor
    if ((group === 'px' || group === 'py') && shorthandPadding(c) !== null) {
      if (insertAt === -1) insertAt = out.length
      const other = group === 'px' ? 'py' : 'px'
      out.push(`${other}-${shorthandPadding(c)}`)
      continue
    }
    out.push(c)
  }

  if (value !== null) {
    const cls = value === 'DEFAULT' ? def.prefix : `${def.prefix}-${value}`
    if (insertAt === -1) out.push(cls)
    else out.splice(insertAt, 0, cls)
  }
  return out
}

export function splitClasses(value: string): string[] {
  return value.split(/\s+/).filter(Boolean)
}
