import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { extractProps } from '../design-bridge/server/props'
import { describeFiles } from '../design-bridge/server/files'
import { createTypeResolver } from '../design-bridge/server/types'

/**
 * Los tipos de las props: alias y interfaces del propio fichero, tipos importados de otros (con
 * rutas relativas y con alias `@/`) y el dato de ejemplo que se construye con ellos.
 */

let root: string
const write = (rel: string, content: string) => {
  const abs = path.join(root, rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, content)
  return abs
}
const resolver = () => createTypeResolver({ aliases: [{ find: '@', replacement: path.join(root, 'src') }], viteRoot: root })
const vue = (script: string) => `<script setup lang="ts">\n${script}\n</script>\n<template><div /></template>\n`
const props = (script: string, rel = 'src/components/C.vue') => {
  const file = write(rel, vue(script))
  return extractProps(fs.readFileSync(file, 'utf8'), { file, resolver: resolver() })
}
const byName = (list: ReturnType<typeof props>, n: string) => list.find((p) => p.name === n)!

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-types-'))
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

describe('alias e interfaces del propio fichero', () => {
  it('una unión de literales declarada como alias es una variante', () => {
    const p = props(`
type Variant = 'primary' | 'light' | 'glass'
type Size = 'md' | 'lg'
defineProps<{ variant?: Variant; size?: Size; block?: boolean }>()`)
    expect(byName(p, 'variant')).toMatchObject({ kind: 'enum', options: ['primary', 'light', 'glass'], optional: true })
    expect(byName(p, 'size')).toMatchObject({ kind: 'enum', options: ['md', 'lg'] })
  })

  it('`defineProps<Props>()` con una interfaz local', () => {
    const p = props(`
interface Props { title: string; count?: number; tone: 'a' | 'b' }
defineProps<Props>()`)
    expect(p.map((x) => [x.name, x.kind, x.optional])).toEqual([['title', 'string', false], ['count', 'number', true], ['tone', 'enum', false]])
  })

  it('un alias de objeto como tipo de las props', () => {
    const p = props(`type Props = { on: boolean }\ndefineProps<Props>()`)
    expect(p).toMatchObject([{ name: 'on', kind: 'boolean' }])
  })

  it('el alias puede estar en el <script> normal y las props en el <script setup>', () => {
    const file = write('src/components/D.vue', `<script lang="ts">\ntype Tone = 'x' | 'y'\n</script>\n<script setup lang="ts">\ndefineProps<{ tone: Tone }>()\n</script>\n<template><i /></template>`)
    expect(extractProps(fs.readFileSync(file, 'utf8'), { file })[0]).toMatchObject({ kind: 'enum', options: ['x', 'y'] })
  })

  it('`| null` y `| undefined` no cambian el tipo', () => {
    const p = props(`defineProps<{ a: number | null; b: string | null | undefined; c: boolean | null }>()`)
    expect(p.map((x) => x.kind)).toEqual(['number', 'string', 'boolean'])
  })

  it('una unión de literales con null sigue siendo una variante', () => {
    expect(props(`defineProps<{ t: 'a' | 'b' | null }>()`)[0]).toMatchObject({ kind: 'enum', options: ['a', 'b'] })
  })

  it('una unión mezclada no se inventa un tipo', () => {
    expect(props(`defineProps<{ x: string | number }>()`)[0].kind).toBe('unknown')
  })

  it('conserva los valores por defecto de withDefaults', () => {
    const p = props(`withDefaults(defineProps<{ v?: 'a' | 'b'; on?: boolean }>(), { v: 'b', on: true })`)
    expect(p.map((x) => x.default)).toEqual(['b', true])
  })
})

describe('tipos importados de otros ficheros', () => {
  const MODEL = `
export type Kind = 'strength' | 'cardio'
export interface SetModel { id: string; number: number; completed: boolean }
/** Un ejercicio. */
export interface ItemModel {
  entryId: string
  name: string
  nameEn: string | null
  mediaUrl: string | null
  kind: Kind
  weightKg: number | null
  sets: SetModel[]
  progress: { done: number; total: number }
  done: boolean
  created_at: string
}
`

  it('un modelo importado con ruta relativa se convierte en un dato de ejemplo', () => {
    write('src/features/session/types.ts', MODEL)
    const p = props(`import type { ItemModel } from '../types'\ndefineProps<{ item: ItemModel }>()`, 'src/features/session/components/Card.vue')
    const item = byName(p, 'item')
    expect(item).toMatchObject({ kind: 'object', typeLabel: 'ItemModel', optional: false })
    expect(item.sample).toEqual({
      entryId: 'entryId-1',
      name: 'Nombre de ejemplo',
      nameEn: 'Texto de ejemplo',
      mediaUrl: '',
      kind: 'strength',
      weightKg: 10,
      sets: [{ id: 'id-1', number: 10, completed: false }],
      progress: { done: 10, total: 10 },
      done: false,
      created_at: '2026-01-15T10:00:00.000Z',
    })
  })

  it('con alias `@/`', () => {
    write('src/domain/types.ts', `export type Status = 'draft' | 'done'\nexport interface Plan { id: string; status: Status }`)
    const p = props(`import type { Plan } from '@/domain/types'\ndefineProps<{ plan: Plan }>()`)
    expect(byName(p, 'plan').sample).toEqual({ id: 'id-1', status: 'draft' })
  })

  it('un tipo importado que es una unión de literales es una variante', () => {
    write('src/domain/types.ts', `export type Status = 'draft' | 'done'`)
    const p = props(`import type { Status } from '@/domain/types'\ndefineProps<{ status: Status }>()`)
    expect(byName(p, 'status')).toMatchObject({ kind: 'enum', options: ['draft', 'done'] })
  })

  it('el modelo que usa un tipo de otro fichero (modelo → dominio)', () => {
    write('src/domain/types.ts', `export type Status = 'draft' | 'done'`)
    write('src/features/x/types.ts', `import type { Status } from '@/domain/types'\nexport interface M { status: Status; n: number }`)
    const p = props(`import type { M } from '../types'\ndefineProps<{ m: M }>()`, 'src/features/x/components/X.vue')
    expect(byName(p, 'm').sample).toEqual({ status: 'draft', n: 10 })
  })

  it('un array de arrays de modelos (el calendario)', () => {
    write('src/features/cal/types.ts', `export interface Cell { day: number; label: string }`)
    const p = props(`import type { Cell } from '../types'\ndefineProps<{ weeks: Cell[][] }>()`, 'src/features/cal/components/G.vue')
    const weeks = byName(p, 'weeks')
    expect(weeks).toMatchObject({ kind: 'array', typeLabel: 'Cell[][]' })
    expect(weeks.sample).toEqual([[{ day: 10, label: 'Etiqueta de ejemplo' }]])
  })

  it('un objeto escrito en el propio tipo y con `| null`: se rellena', () => {
    const p = props(`defineProps<{ last: { name: string; whenLabel: string } | null }>()`)
    expect(byName(p, 'last')).toMatchObject({ kind: 'object', sample: { name: 'Nombre de ejemplo', whenLabel: 'Texto de ejemplo' } })
  })

  it('sigue reexportaciones (`export *` y `export { X } from`)', () => {
    write('src/domain/model.ts', `export interface A { a: string }\nexport interface B { b: number }`)
    write('src/domain/index.ts', `export * from './model'`)
    write('src/other/index.ts', `export type { B as Renamed } from '../domain/model'`)
    const p = props(`import type { A } from '@/domain'\nimport type { Renamed } from '../../../other'\ndefineProps<{ a: A; r: Renamed }>()`, 'src/features/x/components/R.vue')
    expect(byName(p, 'a').sample).toEqual({ a: 'Texto de ejemplo' })
    expect(byName(p, 'r').sample).toEqual({ b: 10 })
  })

  it('une lo que hereda con `extends` y las intersecciones', () => {
    write('src/t.ts', `interface Base { id: string }\nexport interface Child extends Base { name: string }\nexport type Both = Base & { extra: boolean }`)
    const p = props(`import type { Child, Both } from '@/t'\ndefineProps<{ c: Child; b: Both }>()`)
    expect(byName(p, 'c').sample).toEqual({ id: 'id-1', name: 'Nombre de ejemplo' })
    expect(byName(p, 'b').sample).toEqual({ id: 'id-1', extra: false })
  })

  it('el tipo de las props puede venir de otro fichero', () => {
    write('src/props.ts', `export interface CardProps { title: string; tone?: 'a' | 'b' }`)
    const p = props(`import type { CardProps } from '@/props'\ndefineProps<CardProps>()`)
    expect(p.map((x) => [x.name, x.kind])).toEqual([['title', 'string'], ['tone', 'enum']])
  })

  it('un import que no se puede resolver no rompe nada: queda como desconocido', () => {
    const p = props(`import type { Nada } from '@/no/existe'\nimport type { Otro } from 'paquete-externo'\ndefineProps<{ a: Nada; b: Otro; ok: boolean }>()`)
    expect(p.map((x) => x.kind)).toEqual(['unknown', 'unknown', 'boolean'])
  })

  it('sin resolutor solo se leen los tipos del propio fichero', () => {
    const src = vue(`import type { M } from '../types'\ntype V = 'a' | 'b'\ndefineProps<{ m: M; v: V }>()`)
    expect(extractProps(src).map((x) => x.kind)).toEqual(['unknown', 'enum'])
  })
})

describe('el dato de ejemplo', () => {
  it('un tipo que se contiene a sí mismo termina', () => {
    write('src/t.ts', `export interface Node { name: string; children: Node[]; parent: Node | null; other: { n: Node } }`)
    const s = byName(props(`import type { Node } from '@/t'\ndefineProps<{ n: Node }>()`), 'n').sample
    expect(JSON.stringify(s).length).toBeLessThan(5000)
    expect(s).toMatchObject({ name: 'Nombre de ejemplo' })
  })

  it('siempre se puede enviar al navegador: es JSON', () => {
    write('src/t.ts', `export interface M { d: Date; f: () => void; u: unknown; m: Map<string, number>; r: Record<string, number>; t: [string, number]; fn(): void }`)
    const s = byName(props(`import type { M } from '@/t'\ndefineProps<{ m: M }>()`), 'm').sample
    expect(JSON.parse(JSON.stringify(s))).toEqual(s)
    expect(s).toEqual({ d: '2026-01-15T10:00:00.000Z', f: null, u: null, m: null, r: { clave: 10 }, t: ['Texto de ejemplo', 10] })
  })

  it('Pick, Omit y Partial', () => {
    write('src/t.ts', `export interface U { id: string; name: string; age: number }`)
    const p = props(`import type { U } from '@/t'\ndefineProps<{ a: Pick<U, 'id'>; b: Omit<U, 'id' | 'age'>; c: Partial<U> }>()`)
    expect(byName(p, 'a').sample).toEqual({ id: 'id-1' })
    expect(byName(p, 'b').sample).toEqual({ name: 'Nombre de ejemplo' })
    expect(byName(p, 'c').sample).toEqual({ id: 'id-1', name: 'Nombre de ejemplo', age: 10 })
  })

  it('un enum de TypeScript', () => {
    write('src/t.ts', `export enum Level { Low = 'low', High = 'high' }\nexport interface M { level: Level }`)
    const p = props(`import type { Level, M } from '@/t'\ndefineProps<{ level: Level; m: M }>()`)
    expect(byName(p, 'level')).toMatchObject({ kind: 'enum', options: ['low', 'high'] })
    expect(byName(p, 'm').sample).toEqual({ level: 'low' })
  })

  it('los genéricos no se resuelven: sus parámetros quedan en null', () => {
    write('src/t.ts', `export interface Box<T> { value: T; label: string }`)
    expect(byName(props(`import type { Box } from '@/t'\ndefineProps<{ b: Box<number> }>()`), 'b').sample).toEqual({ value: null, label: 'Etiqueta de ejemplo' })
  })

  it('los componentes (iconos) se reconocen aparte: no hay un dato que valga', () => {
    const p = props(`import type { Component } from 'vue'\ndefineProps<{ icon: Component }>()`)
    expect(byName(p, 'icon')).toMatchObject({ kind: 'component', typeLabel: 'Component' })
    expect(byName(p, 'icon').sample).toEqual({ __dsb: 'component' }) // una marca: el lienzo pone el icono de verdad
  })

  it('un componente dentro de un modelo también lleva la marca', () => {
    write('src/t.ts', `import type { Component } from 'vue'\nexport interface Tile { title: string; icon: Component }`)
    const p = props(`import type { Tile } from '@/t'\ndefineProps<{ tile: Tile }>()`)
    expect(byName(p, 'tile').sample).toEqual({ title: 'Título de ejemplo', icon: { __dsb: 'component' } })
  })

  it('una prop opcional de tipo objeto también lleva su ejemplo, pero queda opcional', () => {
    write('src/t.ts', `export interface O { a: string }`)
    expect(byName(props(`import type { O } from '@/t'\ndefineProps<{ o?: O }>()`), 'o')).toMatchObject({ kind: 'object', optional: true, sample: { a: 'Texto de ejemplo' } })
  })
})

describe('defineModel (la prop del v-model)', () => {
  it('`defineModel<string>({ required: true })` es la prop `modelValue`', () => {
    const p = props(`const model = defineModel<string>({ required: true })`)
    expect(p).toMatchObject([{ name: 'modelValue', kind: 'string', optional: false }])
  })

  it('con nombre: `defineModel<string>(\'query\', { required: true })`', () => {
    const p = props(`const query = defineModel<string>('query', { required: true })`)
    expect(p).toMatchObject([{ name: 'query', kind: 'string', optional: false }])
  })

  it('sin `required` es opcional, y recoge su valor por defecto', () => {
    const p = props(`defineModel<boolean>('open', { default: true })`)
    expect(p).toMatchObject([{ name: 'open', kind: 'boolean', optional: true, default: true }])
  })

  it('se suma a lo que declara defineProps', () => {
    const p = props(`defineProps<{ label: string }>()\nconst v = defineModel<number | null>({ required: true })`)
    expect(p.map((x) => [x.name, x.kind, x.optional])).toEqual([['label', 'string', false], ['modelValue', 'number', false]])
  })

  it('un modelo con un tipo en una unión de literales es una variante', () => {
    const p = props(`type Tab = 'a' | 'b'\nconst tab = defineModel<Tab>('tab')`)
    expect(p[0]).toMatchObject({ name: 'tab', kind: 'enum', options: ['a', 'b'] })
  })

  it('sin tipo no se inventa nada: queda como desconocido', () => {
    expect(props(`defineModel()`)[0]).toMatchObject({ name: 'modelValue', kind: 'unknown' })
  })

  it('si defineProps ya declara esa prop, no se duplica', () => {
    const p = props(`defineProps<{ modelValue: string }>()\ndefineModel<string>()`)
    expect(p.map((x) => x.name)).toEqual(['modelValue'])
  })
})

describe('describeFiles con el resolutor', () => {
  it('lee los tipos importados de cada componente', () => {
    write('src/features/f/types.ts', `export interface Row { id: string; name: string }`)
    write('src/features/f/components/Row.vue', vue(`import type { Row } from '../types'\ndefineProps<{ row: Row }>()`))
    const source = fs.readFileSync(path.join(root, 'src/features/f/components/Row.vue'), 'utf8')
    const [f] = describeFiles([{ file: 'src/features/f/components/Row.vue', source }], undefined, { root, resolver: resolver() })
    expect(f.props[0]).toMatchObject({ name: 'row', kind: 'object', sample: { id: 'id-1', name: 'Nombre de ejemplo' } })
  })

  it('un cambio en el fichero de tipos se nota sin reiniciar (caché por fecha de modificación)', () => {
    const t = write('src/t.ts', `export interface M { a: string }`)
    const r = resolver()
    const file = write('src/c.vue', vue(`import type { M } from '@/t'\ndefineProps<{ m: M }>()`))
    const read = () => extractProps(fs.readFileSync(file, 'utf8'), { file, resolver: r })[0].sample
    expect(read()).toEqual({ a: 'Texto de ejemplo' })
    fs.writeFileSync(t, `export interface M { a: string; b: number }`)
    fs.utimesSync(t, new Date(Date.now() + 5000), new Date(Date.now() + 5000))
    expect(read()).toEqual({ a: 'Texto de ejemplo', b: 10 })
  })
})
