import { describe, it, expect } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { PlaceholderIcon, revive } from '../design-bridge/client/placeholder'
import { COMPONENT_PLACEHOLDER, isComponentPlaceholder } from '../design-bridge/shared/placeholder'

/** El icono de ejemplo que ocupa el sitio de una prop de tipo componente, y cómo se cambia la marca por él */

describe('isComponentPlaceholder', () => {
  it('reconoce la marca y nada más', () => {
    expect(isComponentPlaceholder(COMPONENT_PLACEHOLDER)).toBe(true)
    expect(isComponentPlaceholder({ __dsb: 'otra' })).toBe(false)
    expect(isComponentPlaceholder({})).toBe(false)
    expect(isComponentPlaceholder(null)).toBe(false)
    expect(isComponentPlaceholder('component')).toBe(false)
    expect(isComponentPlaceholder([COMPONENT_PLACEHOLDER])).toBe(false)
  })
})

describe('revive', () => {
  it('cambia la marca por el componente de ejemplo', () => {
    expect(revive({ icon: { ...COMPONENT_PLACEHOLDER }, title: 'x' })).toEqual({ icon: PlaceholderIcon, title: 'x' })
  })

  it('también dentro de objetos y listas', () => {
    const r: any = revive({ tile: { title: 't', icon: { ...COMPONENT_PLACEHOLDER } }, tiles: [{ icon: { ...COMPONENT_PLACEHOLDER } }] })
    expect(r.tile.icon).toBe(PlaceholderIcon)
    expect(r.tiles[0].icon).toBe(PlaceholderIcon)
  })

  it('deja el resto de valores como estaban', () => {
    const v = { a: 'x', b: 1, c: true, d: null, e: [1, 'z'], f: { g: 2 } }
    expect(revive(v)).toEqual(v)
  })

  it('no modifica lo que recibe', () => {
    const v = { icon: { ...COMPONENT_PLACEHOLDER } }
    revive(v)
    expect(v).toEqual({ icon: { __dsb: 'component' } })
  })
})

describe('PlaceholderIcon', () => {
  const html = (attrs: Record<string, unknown> = {}) => renderToString(createSSRApp({ render: () => h(PlaceholderIcon, attrs) }))

  it('se pinta como un svg que crece con el texto', async () => {
    const out = await html()
    expect(out).toContain('<svg')
    expect(out).toContain('width="1em"')
    expect(out).toContain('data-dsb-placeholder')
  })

  it('acepta `size` en píxeles, como los iconos de una librería', async () => {
    const out = await html({ size: 20 })
    expect(out).toContain('width="20"')
    expect(out).toContain('height="20"')
  })

  it('pasa la clase y el resto de atributos al svg', async () => {
    const out = await html({ class: 'size-5 text-accent', 'aria-hidden': 'true' })
    expect(out).toContain('class="size-5 text-accent"')
    expect(out).toContain('aria-hidden="true"')
  })

  it('funciona con `<component :is>`, que es como lo usan los componentes', async () => {
    const out = await renderToString(createSSRApp({ render: () => h('div', [h(revive({ i: { ...COMPONENT_PLACEHOLDER } }).i as any)]) }))
    expect(out).toContain('<svg')
  })
})
