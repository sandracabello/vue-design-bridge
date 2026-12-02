import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { buildSpec, defaultLocation, emptyForm, emptyProp, formProblem, toPascal, viewInstruction, type NewForm } from '../design-bridge/client/workbench/newfile'
import { createComponent } from '../design-bridge/server/creator'
import { readTokens } from '../design-bridge/server/theme'
import { extractProps } from '../design-bridge/server/props'

const tokens = readTokens(fs.readFileSync('src/style.css', 'utf8'))
const FOLDERS = ['src', 'src/components', 'src/components/ui', 'src/views']

const form = (patch: Partial<NewForm> = {}): NewForm => ({ ...emptyForm('component', FOLDERS), name: 'ProductBadge', ...patch })

describe('toPascal', () => {
  it.each([
    ['mi vista nueva', 'MiVistaNueva'],
    ['product-card', 'ProductCard'],
    ['lista de deseos', 'ListaDeDeseos'],
    ['Cárrito ñandú', 'CarritoNandu'],
    ['  ya   estaría ', 'YaEstaria'],
    ['ProductCard', 'ProductCard'],
    ['123', '123'],
    ['', ''],
    ['¡!', ''],
  ])('%s → %s', (input, out) => {
    expect(toPascal(input)).toBe(out)
  })
})

describe('formProblem', () => {
  it('pide un nombre', () => {
    expect(formProblem(form({ name: '' }))).toMatch(/nombre/i)
    expect(formProblem(form({ name: '   ' }))).toMatch(/nombre/i)
  })

  it.each(['productBadge', 'Product Badge', '1Badge', 'Product-Badge', 'Ñandú'])('rechaza «%s»', (name) => {
    expect(formProblem(form({ name }))).toMatch(/PascalCase/)
  })

  it('pide una carpeta', () => {
    expect(formProblem(form({ folder: '' }))).toMatch(/carpeta/i)
  })

  it('un formulario correcto no tiene problemas', () => {
    expect(formProblem(form())).toBeNull()
    expect(formProblem(form({ name: '  ProductBadge  ' }))).toBeNull()
  })
})

describe('defaultLocation', () => {
  it('un componente se propone en components', () => {
    expect(defaultLocation('component', FOLDERS)).toEqual({ folder: 'src/components', subfolder: '' })
  })

  it('una vista se propone en la carpeta de vistas', () => {
    expect(defaultLocation('view', FOLDERS)).toEqual({ folder: 'src/views', subfolder: '' })
    expect(defaultLocation('view', ['src', 'src/pages'])).toEqual({ folder: 'src/pages', subfolder: '' })
  })

  it('sin carpeta de vistas, propone crear `views` dentro de la carpeta más alta', () => {
    expect(defaultLocation('view', ['src/components', 'src'])).toEqual({ folder: 'src', subfolder: 'views' })
  })

  it('sin carpeta components, un componente usa la primera que no sea de vistas', () => {
    expect(defaultLocation('component', ['src/views', 'src/shared'])).toEqual({ folder: 'src/shared', subfolder: '' })
  })

  it('con carpetas de vistas propias (opción `views`), también las respeta', () => {
    expect(defaultLocation('view', ['src', 'src/screens'], ['screens'])).toEqual({ folder: 'src/screens', subfolder: '' })
  })

  it('sin ninguna carpeta editable, no inventa una', () => {
    expect(defaultLocation('component', [])).toEqual({ folder: '', subfolder: '' })
  })
})

describe('emptyForm', () => {
  it('un componente empieza con un <div>, una vista con un <section>', () => {
    expect(emptyForm('component', FOLDERS).tag).toBe('div')
    expect(emptyForm('view', FOLDERS).tag).toBe('section')
  })
})

describe('buildSpec', () => {
  it('limpia el nombre y junta carpeta y subcarpeta', () => {
    const spec = buildSpec(form({ name: '  ProductBadge ', subfolder: ' /shop/ ' }))
    expect(spec.name).toBe('ProductBadge')
    expect(spec.dir).toBe('src/components/shop')
  })

  it('sin subcarpeta, la carpeta tal cual', () => {
    expect(buildSpec(form()).dir).toBe('src/components')
  })

  it('separa las clases por espacios, sin vacíos', () => {
    expect(buildSpec(form({ classes: '  flex   gap-4\nrounded-md ' })).classes).toEqual(['flex', 'gap-4', 'rounded-md'])
    expect(buildSpec(form({ classes: '' })).classes).toEqual([])
  })

  it('pasa cada tipo de prop a lo que espera el generador', () => {
    const spec = buildSpec(
      form({
        props: [
          { name: 'intent', kind: 'enum', options: 'primary, secondary ,, danger', default: 'secondary' },
          { name: 'label', kind: 'string', options: 'ignorado', default: 'Hola' },
          { name: 'block', kind: 'boolean', options: '', default: 'true' },
        ],
      }),
    )
    expect(spec.props).toEqual([
      { name: 'intent', kind: 'enum', options: ['primary', 'secondary', 'danger'], default: 'secondary' },
      { name: 'label', kind: 'string', default: 'Hola' },
      { name: 'block', kind: 'boolean', default: null },
    ])
  })

  it('una fila de prop sin nombre se ignora', () => {
    expect(buildSpec(form({ props: [emptyProp(), { ...emptyProp(), name: 'label' }] })).props.map((p) => p.name)).toEqual(['label'])
  })

  it('el valor por defecto vacío es null: el generador decide (la primera opción)', () => {
    const [p] = buildSpec(form({ props: [{ name: 'tone', kind: 'enum', options: 'a, b', default: '' }] })).props
    expect(p.default).toBeNull()
  })
})

describe('lo que construye el formulario lo acepta el generador de verdad', () => {
  it('un componente con variantes, texto, booleano y slot se genera, y sus props se leen de vuelta', () => {
    const spec = buildSpec(
      form({
        tag: 'span',
        slot: true,
        classes: 'inline-flex rounded-full bg-primary text-primary-fg px-2 text-xs',
        props: [
          { name: 'tone', kind: 'enum', options: 'primary, danger', default: '' },
          { name: 'label', kind: 'string', options: '', default: '' },
          { name: 'pill', kind: 'boolean', options: '', default: '' },
        ],
      }),
    )
    const r = createComponent(spec, tokens)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.file).toBe('src/components/ProductBadge.vue')
    expect(r.code).toContain('<slot') // con una prop de texto, el slot lleva ese texto como contenido por defecto
    // Lo que el formulario declara es lo que el workbench lee después para pintar los controles
    expect(extractProps(r.code).map((p) => [p.name, p.kind])).toEqual([['tone', 'enum'], ['label', 'string'], ['pill', 'boolean']])
  })

  it('una vista en una subcarpeta nueva se genera en esa ruta', () => {
    const r = createComponent(buildSpec(form({ ...emptyForm('view', FOLDERS), name: 'Wishlist', subfolder: 'shop' })), tokens)
    expect(r.ok && r.file).toBe('src/views/shop/Wishlist.vue')
  })

  it('una clase que no es un token se rechaza con un motivo que se puede enseñar', () => {
    const r = createComponent(buildSpec(form({ classes: 'bg-red-500' })), tokens)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toMatch(/token/)
  })

  it('un nombre reservado de Vue se rechaza', () => {
    const r = createComponent(buildSpec(form({ name: 'Transition' })), tokens)
    expect(r.ok).toBe(false)
  })
})

describe('viewInstruction', () => {
  const text = viewInstruction('src/views/Wishlist.vue', 'Wishlist')

  it('nombra el fichero y el componente', () => {
    expect(text).toContain('src/views/Wishlist.vue')
    expect(text).toContain('Wishlist')
  })

  it('no da por hecha ninguna tecnología: cubre router de Vue y rutas de backend', () => {
    expect(text).toMatch(/router de Vue/)
    expect(text).toMatch(/backend/)
  })

  it('pide no tocar el contenido de la vista', () => {
    expect(text).toMatch(/No cambies el contenido/)
  })
})
