import { startCompletion, type Completion, type CompletionSource } from '@codemirror/autocomplete'
import type { EditorView } from '@codemirror/view'
import type { ClassIndex } from '../server/tailwindClasses'

/**
 * Autocompletado de clases de Tailwind dentro de `class="…"` (y de las cadenas de `:class="…"`).
 * Las clases salen de `ClassIndex`, que el servidor saca del Tailwind y el CSS del proyecto: solo
 * sugiere lo que existe aquí, con tus colores, y no una lista genérica.
 */

// ---------- ¿Está el cursor donde van clases? ----------

/** `class="`, `className="` y `:class="` / `v-bind:class="`, sin que sean parte de otro nombre (`subclass=`, `x-class=`) */
const OPEN = /(?<![\w@.$-])(:|v-bind:)?(?:class|className)\s*=\s*(["'])/g

/** Cuánto texto anterior se mira para saber dónde empezó el atributo */
export const LOOKBEHIND = 4000

/**
 * Si el cursor (al final de `before`) está dentro del valor de un atributo de clases, devuelve la palabra
 * que se está escribiendo (puede ser vacía). En `class="…"` vale todo el valor; en `:class="…"` solo
 * dentro de una cadena de texto (`['p-4', ok && 'bg-primary']`): fuera de ella hay expresiones, no clases.
 */
export function classContext(before: string): { token: string } | null {
  const text = before.slice(-LOOKBEHIND)
  let open: { index: number; bound: boolean; quote: string } | null = null
  for (const m of text.matchAll(OPEN)) {
    const end = m.index + m[0].length
    // Si la comilla de cierre ya está escrita antes del cursor, ese atributo ya terminó
    if (!text.slice(end).includes(m[2])) open = { index: end, bound: !!m[1], quote: m[2] }
  }
  if (!open) return null
  const rest = text.slice(open.index)

  if (!open.bound) return { token: /[^\s"'`]*$/.exec(rest)![0] }

  // `:class`: ¿el cursor está dentro de una cadena? (comillas distintas de la del atributo, con escapes)
  let inString: string | null = null
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i]
    if (inString) {
      if (c === '\\') i++
      else if (c === inString) inString = null
    } else if (c !== open.quote && (c === "'" || c === '"' || c === '`')) {
      inString = c
    }
  }
  return inString ? { token: /[^\s"'`,]*$/.exec(rest)![0] } : null
}

// ---------- Qué sugerir ----------

/** La palabra, partida en lo que ya son variantes (`md:hover:`) y la utilidad que se está escribiendo */
export function splitToken(token: string): { variants: string; utility: string } {
  const i = token.lastIndexOf(':')
  return { variants: token.slice(0, i + 1), utility: token.slice(i + 1) }
}

/** Las utilidades de color: de ellas se enseña el valor del color junto a la sugerencia */
const COLOR_FAMILIES = [
  'inset-shadow', 'inset-ring', 'text-shadow', 'drop-shadow', 'ring-offset', 'decoration', 'placeholder', 'outline', 'divide',
  'border', 'shadow', 'accent', 'stroke', 'caret', 'fill', 'from', 'text', 'ring', 'via', 'bg', 'to',
].sort((a, b) => b.length - a.length) // la más larga primero: `text-shadow-x` antes que `text-`

function colorOf(name: string, colors: Record<string, string>): string | undefined {
  const bare = name.startsWith('-') ? name.slice(1) : name
  for (const family of COLOR_FAMILIES) {
    if (bare.startsWith(`${family}-`)) {
      const rest = bare.slice(family.length + 1)
      if (colors[rest]) return colors[rest]
      const side = /^[xytrblse]-(.+)$/.exec(rest) // border-x-fg
      if (side && colors[side[1]]) return colors[side[1]]
    }
  }
  return undefined
}

/** Las sugerencias ya montadas, para no recrear miles de objetos en cada tecla */
export interface Built {
  index: ClassIndex
  classes: Completion[]
  variants: Completion[]
}

/** `css`: el CSS de una clase, para enseñarlo en el panel de información de la sugerencia */
export function buildOptions(index: ClassIndex, colors: Record<string, string>, css?: (name: string) => Promise<string | null>): Built {
  const info = css
    ? (c: Completion) =>
        css(c.label).then((text) => {
          if (!text) return null
          const pre = document.createElement('pre')
          pre.className = 'cm-dsb-tw-css'
          pre.textContent = text.trim()
          return pre
        })
    : undefined

  // Los valores negativos (`-m-4`, `-bg-conic-0`) van al final: con la palabra vacía no son lo que se busca,
  // y al escribir un `-` se encuentran igual
  const ordered = [...index.classes.filter((c) => !c.startsWith('-')), ...index.classes.filter((c) => c.startsWith('-'))]
  const classes = ordered.map((label): Completion => {
    const detail = colorOf(label, colors)
    return { label, type: 'class', ...(detail ? { detail } : {}), ...(info ? { info } : {}) }
  })

  // Elegir una variante deja los dos puntos y vuelve a abrir la lista: `hov` → `hover:` → clases
  const variants = index.variants.map(
    (label): Completion => ({
      label,
      type: 'keyword',
      boost: -1,
      apply: (view: EditorView, completion: Completion, from: number, to: number) => {
        view.dispatch({ changes: { from, to, insert: completion.label }, selection: { anchor: from + completion.label.length }, userEvent: 'input.complete' })
        startCompletion(view)
      },
    }),
  )
  return { index, classes, variants }
}

/**
 * Qué ofrecer para la palabra `token` y cuántos caracteres de ella se reemplazan (la utilidad, sin las
 * variantes que ya están escritas ni un `!` inicial). Tras una barra (`bg-primary/`) se ofrecen los
 * modificadores de esa clase (la opacidad).
 */
export function suggest(built: Built, token: string): { replaceLength: number; options: Completion[] } {
  const { utility } = splitToken(token)
  const important = utility.startsWith('!') ? '!' : ''
  const bare = utility.slice(important.length)

  const slash = bare.indexOf('/')
  if (slash >= 0) {
    const base = bare.slice(0, slash)
    const set = built.index.modifiers[base]
    const mods = set === undefined ? [] : built.index.modifierSets[set]
    // `boost` conserva el orden de la lista (0, 5, 10… 100): ordenadas como texto saldrían 0, 10, 100, 15
    return { replaceLength: bare.length, options: mods.map((m, i): Completion => ({ label: `${base}/${m}`, type: 'constant', boost: mods.length - i })) }
  }
  return { replaceLength: bare.length, options: [...built.variants, ...built.classes] }
}

// ---------- La fuente para CodeMirror ----------

/**
 * `load` da las sugerencias montadas (o null si Tailwind no está disponible: entonces no se sugiere nada).
 * La lista no se abre sola con la palabra vacía (al escribir un espacio), pero sí con Ctrl+Espacio.
 */
export function createClassSource(load: () => Promise<Built | null>): CompletionSource {
  return async (ctx) => {
    const context = classContext(ctx.state.sliceDoc(Math.max(0, ctx.pos - LOOKBEHIND), ctx.pos))
    if (!context) return null
    if (!ctx.explicit && context.token === '') return null
    const built = await load()
    if (!built) return null
    const { replaceLength, options } = suggest(built, context.token)
    return {
      from: ctx.pos - replaceLength,
      options,
      // Mientras se siga en la misma palabra la lista vale; con `:`, `/`, un espacio o una comilla hay que pedirla de nuevo
      validFor: /^[^\s"'`:/]*$/,
    }
  }
}
