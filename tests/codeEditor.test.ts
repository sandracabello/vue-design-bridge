import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { EditorState } from '@codemirror/state'
import { ensureSyntaxTree } from '@codemirror/language'
import { codeExtensions, marksField, markedLines, mapLineAfterEdit, setMarks, type Marks } from '../design-bridge/client/codeEditor'

/** Clases de las decoraciones de línea que hay en cada línea (1-based) */
function decorated(state: EditorState): Record<number, string> {
  const out: Record<number, string> = {}
  const { deco } = state.field(marksField)
  deco.between(0, state.doc.length, (from, _to, value) => {
    out[state.doc.lineAt(from).number] = (value as unknown as { spec: { class: string } }).spec.class
  })
  return out
}

const make = (doc: string) => EditorState.create({ doc, extensions: codeExtensions() })
const mark = (state: EditorState, marks: Marks) => state.update({ effects: setMarks.of(marks) }).state

const CODE = ['<template>', '  <div>', '    <p>a</p>', '  </div>', '</template>'].join('\n')

describe('markedLines', () => {
  const src = { line: 2, endLine: 4, found: true }

  it('marca el rango del elemento y la línea cambiada', () => {
    expect(markedLines(src, 3, 5)).toEqual({ selection: [2, 4], changed: 3 })
  })

  it('sin elemento encontrado no marca selección', () => {
    expect(markedLines({ ...src, found: false }, undefined, 5)).toEqual({ selection: null, changed: null })
  })

  it('recorta lo que se sale del documento y descarta lo inválido', () => {
    expect(markedLines({ line: 4, endLine: 99, found: true }, undefined, 5).selection).toEqual([4, 5])
    expect(markedLines({ line: 99, endLine: 99, found: true }, undefined, 5).selection).toBeNull()
    expect(markedLines(src, 0, 5).changed).toBeNull()
    expect(markedLines(src, 6, 5).changed).toBeNull()
    expect(markedLines(src, 1.5, 5).changed).toBeNull()
  })

  it('un fin anterior al principio se corrige a una sola línea', () => {
    expect(markedLines({ line: 3, endLine: 1, found: true }, undefined, 5).selection).toEqual([3, 3])
  })
})

describe('decoraciones de línea', () => {
  it('aplica la clase del rango seleccionado a cada línea', () => {
    const s = mark(make(CODE), { selection: [2, 4], changed: null })
    expect(decorated(s)).toEqual({ 2: 'cm-dsb-sel', 3: 'cm-dsb-sel', 4: 'cm-dsb-sel' })
  })

  it('la línea cambiada tiene su clase, y una línea en ambos grupos lleva las dos', () => {
    const s = mark(make(CODE), { selection: [2, 3], changed: 3 })
    expect(decorated(s)).toEqual({ 2: 'cm-dsb-sel', 3: 'cm-dsb-sel cm-dsb-changed' })
    expect(decorated(mark(make(CODE), { selection: null, changed: 5 }))).toEqual({ 5: 'cm-dsb-changed' })
  })

  it('quitar las marcas deja el documento limpio', () => {
    const s = mark(mark(make(CODE), { selection: [1, 5], changed: 2 }), { selection: null, changed: null })
    expect(decorated(s)).toEqual({})
  })

  it('al cambiar el documento, las marcas se recalculan sobre el nuevo', () => {
    const short = 'a\nb'
    const s = make(CODE).update({
      changes: { from: 0, to: CODE.length, insert: short },
      effects: setMarks.of({ selection: [2, 2], changed: null }),
    }).state
    expect(decorated(s)).toEqual({ 2: 'cm-dsb-sel' })
  })

  it('ignora líneas fuera del documento sin lanzar error', () => {
    expect(() => mark(make('solo una'), { selection: [1, 9], changed: 7 })).not.toThrow()
    expect(decorated(mark(make('solo una'), { selection: [1, 9], changed: 7 }))).toEqual({ 1: 'cm-dsb-sel' })
  })
})

describe('solo lectura', () => {
  it('el estado se declara de solo lectura', () => {
    expect(make(CODE).readOnly).toBe(true)
  })
})

describe('soporte de Vue', () => {
  it('entiende un .vue real del proyecto sin nodos de error', () => {
    const code = fs.readFileSync('src/components/AppButton.vue', 'utf8')
    const state = make(code)
    // ensureSyntaxTree espera al análisis completo; syntaxTree devuelve lo que haya dentro de su
    // presupuesto de tiempo, y con la máquina cargada el árbol llegaba a medias
    const tree = ensureSyntaxTree(state, state.doc.length, 5000)!
    let errors = 0
    tree.iterate({ enter: (n) => void (n.type.isError && errors++) })
    expect(tree.length).toBe(code.length) // se ha analizado el documento entero
    expect(errors).toBe(0)
  })

  it('reconoce el template, el script y las directivas', () => {
    const code = fs.readFileSync('src/components/LoginForm.vue', 'utf8')
    const names = new Set<string>()
    const state = make(code)
    ensureSyntaxTree(state, state.doc.length, 5000)!.iterate({ enter: (n) => void names.add(n.name) })
    expect([...names]).toEqual(expect.arrayContaining(['Element', 'Attribute']))
  })
})

describe('mapLineAfterEdit: dónde está una línea después de editar', () => {
  const before = ['a', 'b', 'c', 'd', 'e'].join('\n')

  it('lo que queda antes del cambio no se mueve', () => {
    const after = ['a', 'b', 'C', 'd', 'e'].join('\n')
    expect(mapLineAfterEdit(before, after, 1)).toBe(1)
    expect(mapLineAfterEdit(before, after, 2)).toBe(2)
  })

  it('lo que queda después de un cambio que no mueve líneas, tampoco', () => {
    const after = ['a', 'b', 'C', 'd', 'e'].join('\n')
    expect(mapLineAfterEdit(before, after, 4)).toBe(4)
    expect(mapLineAfterEdit(before, after, 5)).toBe(5)
  })

  it('insertar líneas desplaza lo que viene después', () => {
    const after = ['a', 'b', 'nueva 1', 'nueva 2', 'c', 'd', 'e'].join('\n')
    expect(mapLineAfterEdit(before, after, 2)).toBe(2)
    expect(mapLineAfterEdit(before, after, 3)).toBe(5)
    expect(mapLineAfterEdit(before, after, 5)).toBe(7)
  })

  it('borrar líneas lo sube', () => {
    const after = ['a', 'd', 'e'].join('\n')
    expect(mapLineAfterEdit(before, after, 4)).toBe(2)
    expect(mapLineAfterEdit(before, after, 5)).toBe(3)
  })

  it('una línea editada sin cambiar el número de líneas sigue en su sitio (quien llama comprueba que el elemento sigue ahí)', () => {
    const after = ['a', 'b', 'C', 'd', 'e'].join('\n')
    expect(mapLineAfterEdit(before, after, 3)).toBe(3)
    const several = ['a', 'X', 'Y', 'd', 'e'].join('\n')
    expect(mapLineAfterEdit(before, several, 2)).toBe(2)
    expect(mapLineAfterEdit(before, several, 3)).toBe(3)
  })

  it('una línea tocada por una edición que ganó o perdió líneas no se puede seguir: null', () => {
    const removed = ['a', 'd', 'e'].join('\n')
    expect(mapLineAfterEdit(before, removed, 2)).toBeNull()
    expect(mapLineAfterEdit(before, removed, 3)).toBeNull()
    const grown = ['a', 'b', 'c', 'c2', 'd', 'e'].join('\n')
    expect(mapLineAfterEdit(before, grown, 4)).toBe(5) // lo de después sí se desplaza
    const replacedByTwo = ['a', 'b', 'X', 'Y', 'd', 'e'].join('\n')
    expect(mapLineAfterEdit(before, replacedByTwo, 3)).toBeNull()
  })

  it('sin cambios, todo se queda donde estaba', () => {
    for (let n = 1; n <= 5; n++) expect(mapLineAfterEdit(before, before, n)).toBe(n)
  })

  it('añadir al principio o al final', () => {
    expect(mapLineAfterEdit(before, 'nueva\n' + before, 1)).toBe(2)
    expect(mapLineAfterEdit(before, 'nueva\n' + before, 5)).toBe(6)
    expect(mapLineAfterEdit(before, before + '\nnueva', 5)).toBe(5)
  })

  it('líneas repetidas: no se confunde con una línea igual de otro sitio', () => {
    const rep = ['<p>', 'x', '</p>', '<p>', 'x', '</p>'].join('\n')
    const after = ['<p>', 'x', '</p>', '<p>', 'CAMBIADO', 'y', '</p>'].join('\n')
    expect(mapLineAfterEdit(rep, after, 1)).toBe(1)
    expect(mapLineAfterEdit(rep, after, 5)).toBeNull() // la edición creció: la línea 5 ya no se puede seguir
    expect(mapLineAfterEdit(rep, after, 6)).toBe(7)
  })
})
