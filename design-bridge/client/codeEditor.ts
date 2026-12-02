import { Compartment, EditorState, RangeSetBuilder, StateEffect, StateField, Transaction, type Extension, type Text } from '@codemirror/state'
import { Decoration, EditorView, keymap, lineNumbers, type DecorationSet } from '@codemirror/view'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { autocompletion, type Completion, type CompletionSource } from '@codemirror/autocomplete'
import { vue } from '@codemirror/lang-vue'
import { diffLines, mapLine } from '../shared/lineMap'

/**
 * Visor de código con CodeMirror 6. Colorea Vue, enseña números de línea, ajusta las líneas largas
 * y marca dos cosas: el rango del elemento seleccionado y la línea que acaba de cambiar. Por defecto
 * es de solo lectura; con `setEditable(true)` se puede escribir (deshacer, indentar, ⌘S para guardar).
 * Guardar lo decide quien lo usa: aquí solo se avisa con los `hooks`.
 */

/** Líneas 1-based. `selection` es un rango inclusivo. */
export interface Marks {
  selection: [number, number] | null
  changed: number | null
}

/** Convierte lo que devuelve el servidor en marcas válidas para un documento de `lineCount` líneas */
export function markedLines(
  source: { line: number; endLine: number; found: boolean },
  changed: number | undefined,
  lineCount: number,
): Marks {
  const inDoc = (n: number) => Number.isInteger(n) && n >= 1 && n <= lineCount
  const selection: Marks['selection'] =
    source.found && inDoc(source.line) ? [source.line, Math.min(Math.max(source.endLine, source.line), lineCount)] : null
  return { selection, changed: changed !== undefined && inDoc(changed) ? changed : null }
}

// ---------- Marcas como decoraciones de línea ----------

export const setMarks = StateEffect.define<Marks>()

const lineDeco = (sel: boolean, changed: boolean) =>
  Decoration.line({ class: [sel && 'cm-dsb-sel', changed && 'cm-dsb-changed'].filter(Boolean).join(' ') })

function build(doc: Text, marks: Marks): DecorationSet {
  const lines = new Set<number>()
  if (marks.selection) for (let n = marks.selection[0]; n <= marks.selection[1]; n++) lines.add(n)
  if (marks.changed) lines.add(marks.changed)

  const builder = new RangeSetBuilder<Decoration>()
  // RangeSetBuilder exige orden ascendente
  for (const n of [...lines].sort((a, b) => a - b)) {
    if (n < 1 || n > doc.lines) continue
    const from = doc.line(n).from
    const inSel = !!marks.selection && n >= marks.selection[0] && n <= marks.selection[1]
    builder.add(from, from, lineDeco(inSel, marks.changed === n))
  }
  return builder.finish()
}

export const marksField = StateField.define<{ marks: Marks; deco: DecorationSet }>({
  create: () => ({ marks: { selection: null, changed: null }, deco: Decoration.none }),
  update(value, tr) {
    let marks = value.marks
    for (const e of tr.effects) if (e.is(setMarks)) marks = e.value
    if (marks === value.marks && !tr.docChanged) return value
    return { marks, deco: build(tr.state.doc, marks) }
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
})

// ---------- Aspecto: dos temas, oscuro (como una terminal) y claro ----------

export type CodeTheme = 'dark' | 'light'

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

/** Todos los colores de un tema del editor. Se eligen con contraste suficiente sobre su fondo (hay un test que lo calcula). */
export interface Palette {
  bg: string
  fg: string
  gutter: string
  cursor: string
  focus: string
  selection: { bg: string; fg: string }
  /** El elemento seleccionado y la línea que acaba de cambiar */
  selectedLine: { bg: string; bar: string }
  changedLine: { bg: string; bar: string }
  /** Colores de la sintaxis (plantilla, script y estilos de un .vue) */
  syntax: {
    comment: string
    keyword: string
    string: string
    number: string
    tag: string
    attribute: string
    punctuation: string
    property: string
    function: string
    type: string
    operator: string
    regexp: string
    link: string
    invalid: string
  }
  /** Las sugerencias (autocompletado de clases) y su panel de información */
  tooltip: { bg: string; border: string; fg: string; shadow: string; selectedBg: string; selectedFg: string; detail: string; match: string; infoBg: string; infoFg: string }
  swatchBorder: string
}

export const PALETTES: Record<CodeTheme, Palette> = {
  dark: {
    bg: '#14151a',
    fg: '#d6deeb',
    gutter: '#7b8497',
    cursor: '#ffffff',
    focus: '#3b82f6',
    selection: { bg: '#3a5f8f', fg: '#ffffff' },
    selectedLine: { bg: 'rgb(56 139 253 / 0.16)', bar: '#388bfd' },
    changedLine: { bg: 'rgb(46 160 67 / 0.2)', bar: '#3fb950' },
    syntax: {
      comment: '#8494a7', keyword: '#c792ea', string: '#ecc48d', number: '#f78c6c', tag: '#7fdbca', attribute: '#addb67',
      punctuation: '#8aa4c8', property: '#80cbc4', function: '#82aaff', type: '#ffcb8b', operator: '#89ddff', regexp: '#5ca7e4', link: '#82aaff', invalid: '#ff6b6b',
    },
    tooltip: { bg: '#1d1f26', border: '#343842', fg: '#d6deeb', shadow: '0 12px 32px rgb(0 0 0 / 0.5)', selectedBg: '#2a3a55', selectedFg: '#ffffff', detail: '#8f99ab', match: '#7fdbca', infoBg: '#16171c', infoFg: '#c9d1d9' },
    swatchBorder: 'rgb(255 255 255 / 0.4)',
  },
  light: {
    bg: '#ffffff',
    fg: '#1f2328',
    gutter: '#6e7781',
    cursor: '#1f2328',
    focus: '#0969da',
    selection: { bg: '#b6d6fb', fg: '#1f2328' },
    selectedLine: { bg: 'rgb(9 105 218 / 0.09)', bar: '#0969da' },
    changedLine: { bg: 'rgb(26 127 55 / 0.13)', bar: '#1a7f37' },
    syntax: {
      comment: '#59636e', keyword: '#cf222e', string: '#0a3069', number: '#0550ae', tag: '#116329', attribute: '#0550ae',
      punctuation: '#59636e', property: '#0550ae', function: '#8250df', type: '#953800', operator: '#0550ae', regexp: '#0a3069', link: '#0969da', invalid: '#cf222e',
    },
    tooltip: { bg: '#ffffff', border: '#d0d7de', fg: '#1f2328', shadow: '0 12px 28px rgb(31 35 40 / 0.18)', selectedBg: '#ddf4ff', selectedFg: '#0550ae', detail: '#59636e', match: '#0550ae', infoBg: '#f6f8fa', infoFg: '#1f2328' },
    swatchBorder: 'rgb(0 0 0 / 0.3)',
  },
}

/** Los colores de la sintaxis de un tema */
export function highlightFor(theme: CodeTheme): HighlightStyle {
  const c = PALETTES[theme]
  return HighlightStyle.define([
    { tag: t.comment, color: c.syntax.comment, fontStyle: 'italic' },
    { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword], color: c.syntax.keyword },
    { tag: [t.string, t.special(t.string), t.attributeValue], color: c.syntax.string },
    { tag: [t.number, t.bool, t.null, t.atom], color: c.syntax.number },
    { tag: t.tagName, color: c.syntax.tag },
    { tag: t.attributeName, color: c.syntax.attribute },
    { tag: [t.angleBracket, t.bracket, t.punctuation, t.separator], color: c.syntax.punctuation },
    { tag: t.propertyName, color: c.syntax.property },
    { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName))], color: c.syntax.function },
    { tag: [t.variableName, t.name, t.content], color: c.fg },
    { tag: [t.typeName, t.className, t.namespace], color: c.syntax.type },
    { tag: [t.operator, t.compareOperator, t.logicOperator, t.arithmeticOperator, t.definitionOperator], color: c.syntax.operator },
    { tag: [t.regexp, t.escape], color: c.syntax.regexp },
    { tag: t.link, color: c.syntax.link, textDecoration: 'underline' },
    { tag: t.invalid, color: c.syntax.invalid },
  ])
}

/** El aspecto del editor (colores del texto, de las líneas marcadas y de las sugerencias) */
function themeFor(theme: CodeTheme): Extension {
  const c = PALETTES[theme]
  const k = c.tooltip
  return EditorView.theme(
    {
      '&': { height: '100%', fontSize: '12.5px', backgroundColor: c.bg, color: c.fg },
      '&.cm-focused': { outline: `2px solid ${c.focus}`, outlineOffset: '-2px' },
      '.cm-scroller': { fontFamily: MONO, lineHeight: '1.65' },
      '.cm-content': { padding: '8px 0', caretColor: c.cursor },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: c.cursor },
      '.cm-content ::selection': { backgroundColor: c.selection.bg, color: c.selection.fg },
      '.cm-gutters': { backgroundColor: c.bg, color: c.gutter, border: 'none' },
      '.cm-gutterElement': { padding: '0 10px 0 14px' },
      '.cm-line': { padding: '0 16px 0 6px' },
      '.cm-line.cm-dsb-sel': { backgroundColor: c.selectedLine.bg, boxShadow: `inset 2px 0 0 ${c.selectedLine.bar}` },
      '.cm-line.cm-dsb-changed': { backgroundColor: c.changedLine.bg },
      '.cm-line.cm-dsb-sel.cm-dsb-changed': { backgroundColor: c.changedLine.bg, boxShadow: `inset 2px 0 0 ${c.changedLine.bar}` },
      '.cm-tooltip.cm-tooltip-autocomplete': { border: `1px solid ${k.border}`, borderRadius: '8px', backgroundColor: k.bg, boxShadow: k.shadow, overflow: 'hidden' },
      '.cm-tooltip-autocomplete > ul': { fontFamily: MONO, fontSize: '12px', maxHeight: '220px' },
      '.cm-tooltip-autocomplete > ul > li': { padding: '2px 8px', color: k.fg },
      '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: k.selectedBg, color: k.selectedFg },
      '.cm-completionDetail': { color: k.detail, marginLeft: '10px', fontStyle: 'normal' },
      '.cm-completionMatchedText': { textDecoration: 'none', fontWeight: '700', color: k.match },
      '.cm-dsb-swatch': { display: 'inline-block', width: '10px', height: '10px', marginLeft: '8px', borderRadius: '3px', border: `1px solid ${c.swatchBorder}`, verticalAlign: 'middle' },
      '.cm-tooltip.cm-completionInfo': { maxWidth: '380px', padding: '6px 10px', backgroundColor: k.infoBg, border: `1px solid ${k.border}`, borderRadius: '8px', color: k.infoFg },
      '.cm-dsb-tw-css': { margin: '0', fontFamily: MONO, fontSize: '11.5px', lineHeight: '1.5', whiteSpace: 'pre-wrap', color: k.infoFg },
    },
    { dark: theme === 'dark' },
  )
}

/** Tema y colores de sintaxis de uno de los dos temas: es lo que se cambia al elegir */
export const themeExtensions = (theme: CodeTheme): Extension[] => [themeFor(theme), syntaxHighlighting(highlightFor(theme))]

/** Lo común al visor y al editor: todo menos decidir si se puede escribir */
function baseExtensions(): Extension[] {
  return [
    lineNumbers(),
    vue(),
    EditorView.lineWrapping, // sin scroll horizontal
    marksField,
  ]
}

/** Solo lectura: se puede seleccionar y copiar, no escribir */
const readOnlyMode = (): Extension[] => [
  EditorState.readOnly.of(true),
  EditorView.contentAttributes.of({ 'aria-label': 'Código del archivo, solo lectura', 'aria-readonly': 'true' }),
]

export function codeExtensions(theme: CodeTheme = 'dark'): Extension[] {
  return [...baseExtensions(), ...themeExtensions(theme), ...readOnlyMode()]
}

/** Avisos del editor a quien lo usa */
export interface EditHooks {
  /** El texto ha cambiado (por quien escribe, o porque se ha cargado otro): hay que volver a mirar si hay cambios sin guardar */
  onChange(): void
  /** ⌘S / Ctrl+S */
  onSave(): void
  /** Escape: salir del editor, para no dejar el foco atrapado (Tab indenta, así que no puede sacarlo) */
  onLeave(): void
  /** De dónde salen las sugerencias al escribir (las clases de Tailwind). Sin esto, no hay autocompletado. */
  completion?: CompletionSource
}

const noHooks: EditHooks = { onChange() {}, onSave() {}, onLeave() {} }

/** Un cuadrito con el color, junto a la sugerencia de una clase de color (su `detail` es el valor) */
const colorSwatch = {
  position: 20,
  render(completion: Completion): Node | null {
    const value = completion.detail
    if (!value || !/^(#|rgb|hsl|oklch|oklab|color\()/i.test(value)) return null
    const dot = document.createElement('span')
    dot.className = 'cm-dsb-swatch'
    dot.style.background = value
    return dot
  },
}

/** Escribir: deshacer y rehacer, indentar con Tab, ⌘S y Escape, y las sugerencias si hay de dónde sacarlas */
const editMode = (hooks: EditHooks): Extension[] => [
  EditorState.readOnly.of(false),
  history(),
  ...(hooks.completion
    ? [autocompletion({ override: [hooks.completion], icons: false, addToOptions: [colorSwatch], maxRenderedOptions: 60 })]
    : []),
  keymap.of([
    { key: 'Mod-s', preventDefault: true, run: () => (hooks.onSave(), true) },
    { key: 'Escape', run: () => (hooks.onLeave(), true) },
    indentWithTab,
    ...defaultKeymap,
    ...historyKeymap,
  ]),
  EditorView.updateListener.of((u) => {
    if (u.docChanged) hooks.onChange()
  }),
  EditorView.contentAttributes.of({ 'aria-label': 'Editor del código del archivo. Escape sale del editor.' }),
]

// ---------- Recolocar la selección tras editar ----------

/** Dónde está ahora una línea después de editar el archivo, o null si no se puede saber (ver shared/lineMap.ts) */
export function mapLineAfterEdit(before: string, after: string, line: number): number | null {
  return mapLine(diffLines(before, after), line)
}

// ---------- Montaje ----------

export interface CodeEditor {
  /** Pone el código, aplica las marcas y se desplaza hasta el elemento (o, si no, hasta el cambio) */
  show(code: string, marks: Marks): void
  /** Solo las marcas: no toca el texto (hay cambios sin guardar que no se deben pisar) */
  mark(marks: Marks): void
  /** El texto tal como se escribiría en el archivo, con sus mismos saltos de línea */
  getCode(): string
  setEditable(on: boolean): void
  /** Cambia de tema sin recrear el editor: no se pierde lo escrito ni la posición */
  setTheme(theme: CodeTheme): void
  focus(): void
  destroy(): void
}

export function createCodeEditor(parent: HTMLElement, hooks: EditHooks = noHooks, initialTheme: CodeTheme = 'dark'): CodeEditor {
  const mode = new Compartment()
  const themeSlot = new Compartment()
  const lineSeparator = new Compartment()
  let editable = false

  const view = new EditorView({
    state: EditorState.create({ doc: '', extensions: [...baseExtensions(), themeSlot.of(themeExtensions(initialTheme)), mode.of(readOnlyMode()), lineSeparator.of([])] }),
    parent,
    // El panel vive en un Shadow DOM: CodeMirror tiene que inyectar sus estilos ahí dentro
    root: parent.getRootNode() as Document | ShadowRoot,
  })

  const modeExtension = () => (editable ? editMode(hooks) : readOnlyMode())

  /** Un archivo con CRLF se edita y se guarda con CRLF: si no, guardar cambiaría todas sus líneas */
  function matchSeparator(code: string) {
    const crlf = code.includes('\r\n')
    if ((view.state.lineBreak === '\r\n') !== crlf) {
      view.dispatch({ effects: lineSeparator.reconfigure(crlf ? EditorState.lineSeparator.of('\r\n') : []) })
    }
  }

  function scrollToMarks(marks: Marks) {
    const target = marks.selection?.[0] ?? marks.changed
    if (target) {
      const line = view.state.doc.line(Math.min(target, view.state.doc.lines))
      view.dispatch({ effects: EditorView.scrollIntoView(line.from, { y: 'center' }) })
    }
  }

  return {
    show(code, marks) {
      matchSeparator(code)
      const { doc } = view.state
      const same = view.state.sliceDoc() === code
      view.dispatch({
        // Si el texto es el mismo no se reemplaza, para no perder la posición de lectura sin necesidad.
        // Cargar un texto no es una edición: no entra en el historial de deshacer.
        changes: same ? undefined : { from: 0, to: doc.length, insert: code },
        effects: setMarks.of(marks),
        annotations: Transaction.addToHistory.of(false),
      })
      // Un texto cargado empieza un historial nuevo: deshacer no tiene que volver a un archivo anterior
      if (!same && editable) view.dispatch({ effects: mode.reconfigure(modeExtension()) })
      scrollToMarks(marks)
    },
    mark(marks) {
      view.dispatch({ effects: setMarks.of(marks) })
    },
    getCode: () => view.state.sliceDoc(),
    setTheme(theme) {
      view.dispatch({ effects: themeSlot.reconfigure(themeExtensions(theme)) })
    },
    setEditable(on) {
      editable = on
      view.dispatch({ effects: mode.reconfigure(modeExtension()) })
    },
    focus: () => view.focus(),
    destroy: () => view.destroy(),
  }
}
