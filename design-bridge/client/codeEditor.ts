import { EditorState, RangeSetBuilder, StateEffect, StateField, type Extension, type Text } from '@codemirror/state'
import { Decoration, EditorView, lineNumbers, type DecorationSet } from '@codemirror/view'
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { vue } from '@codemirror/lang-vue'

/**
 * Visor de código de solo lectura con CodeMirror 6. Colorea Vue, enseña números de línea,
 * ajusta las líneas largas y marca dos cosas: el rango del elemento seleccionado y la
 * línea que acaba de cambiar. No es un editor: el código se cambia desde el panel.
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

// ---------- Aspecto: el mismo que el resto del panel ----------

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '11.5px', backgroundColor: '#fafafc', color: '#1d1d24' },
  '&.cm-focused': { outline: '2px solid #0d99ff', outlineOffset: '-2px' },
  '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', lineHeight: '1.6' },
  '.cm-content': { padding: '4px 0' },
  '.cm-gutters': { backgroundColor: '#fafafc', color: '#6b6b78', border: 'none' },
  '.cm-gutterElement': { padding: '0 8px 0 12px' },
  '.cm-line': { padding: '0 14px 0 6px' },
  '.cm-line.cm-dsb-sel': { backgroundColor: '#e5f3ff' },
  '.cm-line.cm-dsb-changed': { backgroundColor: '#e1f4e8', boxShadow: 'inset 3px 0 0 #1a7f45' },
  '.cm-line.cm-dsb-sel.cm-dsb-changed': { backgroundColor: '#d6efe0' },
})

export function codeExtensions(): Extension[] {
  return [
    lineNumbers(),
    vue(),
    syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
    EditorState.readOnly.of(true), // se puede seleccionar y copiar, no escribir
    EditorView.lineWrapping, // sin scroll horizontal
    EditorView.contentAttributes.of({ 'aria-label': 'Código del archivo, solo lectura', 'aria-readonly': 'true' }),
    marksField,
    theme,
  ]
}

// ---------- Montaje ----------

export interface CodeEditor {
  /** Pone el código, aplica las marcas y se desplaza hasta el elemento (o, si no, hasta el cambio) */
  show(code: string, marks: Marks): void
  destroy(): void
}

export function createCodeEditor(parent: HTMLElement): CodeEditor {
  const view = new EditorView({
    state: EditorState.create({ doc: '', extensions: codeExtensions() }),
    parent,
    // El panel vive en un Shadow DOM: CodeMirror tiene que inyectar sus estilos ahí dentro
    root: parent.getRootNode() as Document | ShadowRoot,
  })

  return {
    show(code, marks) {
      const { doc } = view.state
      view.dispatch({
        // Si el texto es el mismo no se reemplaza, para no perder la posición de lectura sin necesidad
        changes: doc.toString() === code ? undefined : { from: 0, to: doc.length, insert: code },
        effects: setMarks.of(marks),
      })
      const target = marks.selection?.[0] ?? marks.changed
      if (target) {
        const line = view.state.doc.line(Math.min(target, view.state.doc.lines))
        view.dispatch({ effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 48 }) })
      }
    },
    destroy: () => view.destroy(),
  }
}
