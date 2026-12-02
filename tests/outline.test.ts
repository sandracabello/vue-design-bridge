import { describe, it, expect } from 'vitest'
import { buildOutline, flattenOutline, isOpen, pathTo, branchPaths, instanceLocs, propChips } from '../design-bridge/client/outline'

/**
 * DOM de mentira: lo mínimo que usa buildOutline (tagName, dataset, children, childNodes).
 * Evita depender de jsdom para probar lógica que no necesita un navegador.
 */
interface Spec {
  tag: string
  dsb?: string
  dsbC?: string
  text?: string
  kids?: Spec[]
}

function el(s: Spec): any {
  const children = (s.kids ?? []).map(el)
  return {
    tagName: s.tag.toUpperCase(),
    dataset: { ...(s.dsb && { dsb: s.dsb }), ...(s.dsbC && { dsbC: s.dsbC }) },
    children,
    childNodes: [...(s.text ? [{ nodeType: 3, textContent: s.text }] : []), ...children.map((c) => ({ nodeType: 1, ...c }))],
  }
}

const APP = 'src/App.vue'
const LOGIN = 'src/components/LoginForm.vue'
const BTN = 'src/components/AppButton.vue'

/** body > (panel) + main > div > LoginForm(form > h2 + AppButton(button)) */
const page = () =>
  el({
    tag: 'body',
    kids: [
      { tag: 'div', dsb: 'host' }, // el panel
      {
        tag: 'main',
        dsb: `${APP}:6:3`,
        kids: [
          {
            tag: 'div',
            dsb: `${APP}:7:5`,
            kids: [
              {
                tag: 'form',
                dsb: `${LOGIN}:5:3`,
                dsbC: `${APP}:8:7`,
                kids: [
                  { tag: 'h2', dsb: `${LOGIN}:6:5`, text: '  Iniciar   sesión ' },
                  { tag: 'button', dsb: `${BTN}:28:3`, dsbC: `${LOGIN}:9:5`, text: 'Entrar' },
                ],
              },
            ],
          },
        ],
      },
    ],
  })

describe('buildOutline', () => {
  it('construye el árbol de elementos anotados con su archivo y su texto', () => {
    const body = page()
    const tree = buildOutline(body, body.children[0])
    expect(tree).toHaveLength(1) // el panel no sale
    const main = tree[0]
    expect([main.tag, main.file, main.path]).toEqual(['main', APP, '0'])
    const form = main.children[0].children[0]
    expect([form.tag, form.file, form.instanceLoc]).toEqual(['form', LOGIN, `${APP}:8:7`])
    expect(form.children.map((c) => c.tag)).toEqual(['h2', 'button'])
    expect(form.children[0].text).toBe('Iniciar sesión') // espacios normalizados
    expect(form.children[1]).toMatchObject({ file: BTN, instanceLoc: `${LOGIN}:9:5`, path: '0.0.0.1' })
  })

  it('un elemento sin anotar no sale, pero sus hijos cuelgan del anotado más cercano', () => {
    const body = el({
      tag: 'body',
      kids: [{ tag: 'div', dsb: 'a.vue:1:1', kids: [{ tag: 'section', kids: [{ tag: 'p', dsb: 'a.vue:2:1' }, { tag: 'p', dsb: 'a.vue:3:1' }] }] }],
    })
    const [div] = buildOutline(body)
    expect(div.children.map((c) => c.tag)).toEqual(['p', 'p'])
    expect(div.children.map((c) => c.path)).toEqual(['0.0', '0.1']) // sin colisiones de ruta
  })

  it('el mismo elemento repetido (v-for) tiene rutas distintas', () => {
    const li = { tag: 'li', dsb: 'a.vue:3:5', text: 'x' }
    const body = el({ tag: 'body', kids: [{ tag: 'ul', dsb: 'a.vue:2:3', kids: [li, li, li] }] })
    const [ul] = buildOutline(body)
    expect(ul.children.map((c) => c.path)).toEqual(['0.0', '0.1', '0.2'])
  })

  it('texto largo recortado y página sin anotar', () => {
    const body = el({ tag: 'body', kids: [{ tag: 'p', dsb: 'a.vue:1:1', text: 'x'.repeat(60) }] })
    expect(buildOutline(body)[0].text).toBe(`${'x'.repeat(27)}…`)
    expect(buildOutline(el({ tag: 'body', kids: [{ tag: 'div' }] }))).toEqual([])
  })
})

describe('flattenOutline', () => {
  const tree = () => {
    const body = page()
    return buildOutline(body, body.children[0])
  }

  it('por defecto el interior de una instancia está plegado, como en Figma', () => {
    const rows = flattenOutline(tree(), new Map())
    // form es la raíz de la instancia <LoginForm>: se ve, pero no su h2 ni su botón
    expect(rows.map((r) => `${r.depth}:${r.node.tag}`)).toEqual(['0:main', '1:div', '2:form'])
    expect(rows.at(-1)).toMatchObject({ hasChildren: true, open: false })
  })

  it('al desplegar a mano una instancia salen sus hijos', () => {
    const rows = flattenOutline(tree(), new Map([['0.0.0', true]]))
    expect(rows.map((r) => `${r.depth}:${r.node.tag}`)).toEqual(['0:main', '1:div', '2:form', '3:h2', '3:button'])
    expect(rows.find((r) => r.node.tag === 'form')).toMatchObject({ open: true })
    expect(rows.find((r) => r.node.tag === 'button')).toMatchObject({ hasChildren: false, open: false })
  })

  it('al plegar a mano un elemento normal se salta todo lo que cuelga de él', () => {
    const rows = flattenOutline(tree(), new Map([['0', false]]))
    expect(rows.map((r) => r.node.tag)).toEqual(['main'])
    expect(rows[0]).toMatchObject({ hasChildren: true, open: false })
  })

  it('isOpen: lo manual manda sobre el valor por defecto', () => {
    const [main] = tree()
    const form = main.children[0].children[0]
    expect(isOpen(main, new Map())).toBe(true)
    expect(isOpen(form, new Map())).toBe(false)
    expect(isOpen(main, new Map([['0', false]]))).toBe(false)
    expect(isOpen(form, new Map([['0.0.0', true]]))).toBe(true)
  })
})

describe('utilidades del árbol', () => {
  const body = page()
  const tree = buildOutline(body, body.children[0])

  it('pathTo devuelve la cadena desde la raíz hasta el elemento', () => {
    const button = tree[0].children[0].children[0].children[1]
    expect(pathTo(tree, button.el)?.map((n) => n.tag)).toEqual(['main', 'div', 'form', 'button'])
    expect(pathTo(tree, {} as any)).toBeNull()
    expect(pathTo(tree, null)).toBeNull()
  })

  it('branchPaths lista los nodos con hijos', () => {
    expect(branchPaths(tree)).toEqual(['0', '0.0', '0.0.0'])
  })

  it('instanceLocs recoge las instancias sin repetir', () => {
    expect(instanceLocs(tree).sort()).toEqual([`${APP}:8:7`, `${LOGIN}:9:5`].sort())
    const li = { tag: 'li', dsb: 'a.vue:3:5', dsbC: 'a.vue:3:5' }
    expect(instanceLocs(buildOutline(el({ tag: 'body', kids: [li, li] })))).toEqual(['a.vue:3:5'])
  })
})

describe('propChips', () => {
  it('muestra valores fijos, booleanas y expresiones', () => {
    const { chips, more } = propChips({ intent: 'danger', block: true, loading: false }, { size: "compact ? 'sm' : 'md'" })
    expect(chips.map((c) => c.text)).toEqual(['intent="danger"', 'block', 'loading=false', ':size="compact ? \'sm\'…"'])
    expect(chips.map((c) => c.dynamic)).toEqual([false, false, false, true])
    expect(more).toBe(0)
  })

  it('limita el número de etiquetas e indica cuántas faltan', () => {
    const { chips, more } = propChips({ a: '1', b: '2', c: '3', d: '4', e: '5', f: '6' }, {}, 4)
    expect(chips).toHaveLength(4)
    expect(more).toBe(2)
  })

  it('recorta los valores largos y no muestra nada si no hay props', () => {
    expect(propChips({ label: 'x'.repeat(30) }, {}).chips[0].text).toBe(`label="${'x'.repeat(13)}…"`)
    expect(propChips({}, {})).toEqual({ chips: [], more: 0 })
  })
})
