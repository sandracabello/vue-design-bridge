import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
// Vue se carga aquí, antes de sustituir `document`: al arrancar necesita un documento real o ninguno
import { toRaw } from 'vue'

/**
 * Selección sobre el documento de la app, que puede ser el de la propia página o el de un
 * iframe. No hay DOM en los tests: se usan documentos y elementos falsos que guardan sus
 * escuchas y permiten dispararlas.
 */

type Fn = (e: any) => void

function fakeDoc(name: string) {
  const listeners = new Map<string, Set<Fn>>()
  const found: Record<string, any> = {}
  const doc: any = {
    name,
    documentElement: { setAttribute: vi.fn(), removeAttribute: vi.fn() },
    addEventListener: (type: string, fn: Fn) => {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(fn)
    },
    removeEventListener: (type: string, fn: Fn) => listeners.get(type)?.delete(fn),
    fire: (type: string, e: any) => [...(listeners.get(type) ?? [])].forEach((fn) => fn(e)),
    count: (type: string) => listeners.get(type)?.size ?? 0,
    /** Hace que `querySelector` devuelva este elemento para la ubicación dada */
    expose: (loc: string, el: any) => (found[loc] = el),
    querySelector: (q: string) => found[q.match(/"(.*)"/)?.[1] ?? ''] ?? null,
  }
  return doc
}

/** Elemento falso con `data-dsb`, el rectángulo indicado y un padre opcional */
function fakeEl(doc: any, loc: string, rect = { top: 10, left: 20, width: 30, height: 40 }, parent: any = null) {
  return {
    dataset: { dsb: loc },
    parentElement: parent,
    tagName: 'DIV',
    isConnected: true,
    ownerDocument: doc,
    getBoundingClientRect: () => rect,
  } as any
}

const event = (target: any, inHost = false) => ({
  target,
  composedPath: () => (inHost ? [HOST] : []),
  preventDefault: vi.fn(),
  stopPropagation: vi.fn(),
})

let page: any
let frameDoc: any
let mod: typeof import('../design-bridge/client/selection')
const HOST = { id: 'dsb-host' } as any
const onKey = vi.fn()

beforeEach(async () => {
  vi.resetModules()
  page = fakeDoc('page')
  frameDoc = fakeDoc('frame')
  vi.stubGlobal('document', page)
  vi.stubGlobal('requestAnimationFrame', () => 0)
  vi.stubGlobal('CSS', { escape: (s: string) => s })
  onKey.mockClear()
  mod = await import('../design-bridge/client/selection')
})

afterEach(() => vi.unstubAllGlobals())

describe('mapRect', () => {
  it('sin marco, no cambia nada', () => {
    expect(mod.mapRect({ top: 10, left: 20, width: 30, height: 40 }, { top: 0, left: 0, scale: 1 })).toEqual({ top: 10, left: 20, width: 30, height: 40 })
  })

  it('suma la esquina del marco', () => {
    expect(mod.mapRect({ top: 10, left: 20, width: 30, height: 40 }, { top: 100, left: 50, scale: 1 })).toEqual({ top: 110, left: 70, width: 30, height: 40 })
  })

  it('aplica la escala antes de sumar la esquina', () => {
    expect(mod.mapRect({ top: 10, left: 20, width: 30, height: 40 }, { top: 100, left: 50, scale: 0.5 })).toEqual({ top: 105, left: 60, width: 15, height: 20 })
  })
})

describe('por defecto, la app es la propia página', () => {
  it('targetDocument es el documento global', () => {
    expect(mod.targetDocument()).toBe(page)
  })

  it('el modo selección funciona como siempre, sin transformar coordenadas', () => {
    mod.initSelection(HOST, onKey)
    mod.sel.picking = true
    const el = fakeEl(page, 'src/A.vue:1:1')
    const click = event(el)
    page.fire('click', click)
    expect(mod.sel.loc).toBe('src/A.vue:1:1')
    expect(mod.sel.rect).toEqual({ top: 10, left: 20, width: 30, height: 40 })
    expect(mod.sel.picking).toBe(false)
    expect(click.preventDefault).toHaveBeenCalled()
  })

  it('el teclado se escucha una sola vez', () => {
    mod.initSelection(HOST, onKey)
    expect(page.count('keydown')).toBe(1)
  })
})

describe('setTarget: la app vive en un iframe', () => {
  it('quita las escuchas del documento anterior y las pone en el nuevo', () => {
    mod.initSelection(HOST, onKey)
    expect(page.count('click')).toBe(1)
    mod.setTarget({ document: frameDoc })
    expect(page.count('click')).toBe(0)
    expect(page.count('mousemove')).toBe(0)
    expect(frameDoc.count('click')).toBe(1)
    expect(frameDoc.count('mousemove')).toBe(1)
    expect(mod.targetDocument()).toBe(frameDoc)
  })

  it('las escuchas viejas ya no reaccionan', () => {
    mod.initSelection(HOST, onKey)
    mod.setTarget({ document: frameDoc })
    mod.sel.picking = true
    page.fire('click', event(fakeEl(page, 'src/A.vue:1:1')))
    expect(mod.sel.loc).toBeNull()
    expect(mod.sel.picking).toBe(true)
  })

  it('los atajos funcionan con el foco dentro del lienzo y también fuera', () => {
    mod.initSelection(HOST, onKey)
    mod.setTarget({ document: frameDoc })
    const key = { key: 'd' }
    frameDoc.fire('keydown', key)
    page.fire('keydown', key)
    expect(onKey).toHaveBeenCalledTimes(2)
  })

  it('al volver a la página, las escuchas del iframe se quitan', () => {
    mod.initSelection(HOST, onKey)
    mod.setTarget({ document: frameDoc })
    mod.setTarget(null)
    expect(frameDoc.count('click')).toBe(0)
    expect(frameDoc.count('keydown')).toBe(0)
    expect(page.count('click')).toBe(1)
    expect(page.count('keydown')).toBe(1)
  })

  it('cambiar de documento varias veces no acumula escuchas', () => {
    mod.initSelection(HOST, onKey)
    const other = fakeDoc('otro')
    mod.setTarget({ document: frameDoc })
    mod.setTarget({ document: other })
    mod.setTarget({ document: frameDoc })
    expect(frameDoc.count('click')).toBe(1)
    expect(other.count('click')).toBe(0)
  })

  it('cada cambio sube docRevision, para que el esquema se vuelva a enganchar', () => {
    mod.initSelection(HOST, onKey)
    const before = mod.sel.docRevision
    mod.setTarget({ document: frameDoc })
    mod.setTarget({ document: frameDoc })
    expect(mod.sel.docRevision).toBe(before + 2)
  })

  it('los recuadros salen en coordenadas de la ventana del panel, con la esquina y la escala del iframe', () => {
    mod.initSelection(HOST, onKey)
    mod.setTarget({ document: frameDoc, frame: () => ({ top: 100, left: 300, scale: 0.5 }) })
    mod.sel.picking = true
    const el = fakeEl(frameDoc, 'src/A.vue:2:3', { top: 40, left: 20, width: 100, height: 60 })

    frameDoc.fire('mousemove', event(el))
    expect(mod.sel.hover).toEqual({ top: 120, left: 310, width: 50, height: 30 })
    expect(mod.sel.hoverLabel).toContain('A.vue')

    frameDoc.fire('click', event(el))
    expect(mod.sel.loc).toBe('src/A.vue:2:3')
    expect(mod.sel.rect).toEqual({ top: 120, left: 310, width: 50, height: 30 })
    expect(mod.sel.hover).toBeNull()
  })

  it('sube por los padres hasta un elemento anotado', () => {
    mod.initSelection(HOST, onKey)
    mod.setTarget({ document: frameDoc })
    mod.sel.picking = true
    const parent = fakeEl(frameDoc, 'src/A.vue:1:1')
    const child = { dataset: {}, parentElement: parent } as any
    frameDoc.fire('click', event(child))
    expect(mod.sel.loc).toBe('src/A.vue:1:1')
  })

  it('fuera del modo selección, el clic no se intercepta', () => {
    mod.initSelection(HOST, onKey)
    mod.setTarget({ document: frameDoc })
    const click = event(fakeEl(frameDoc, 'src/A.vue:1:1'))
    frameDoc.fire('click', click)
    expect(click.preventDefault).not.toHaveBeenCalled()
    expect(mod.sel.loc).toBeNull()
  })

  it('un clic dentro del propio panel no se intercepta', () => {
    mod.initSelection(HOST, onKey)
    mod.setTarget({ document: frameDoc })
    mod.sel.picking = true
    const click = event(fakeEl(frameDoc, 'src/A.vue:1:1'), true)
    frameDoc.fire('click', click)
    expect(click.preventDefault).not.toHaveBeenCalled()
    expect(mod.sel.picking).toBe(true)
  })

  it('puede llamarse antes de initSelection y se aplica al arrancar', () => {
    mod.setTarget({ document: frameDoc })
    expect(frameDoc.count('click')).toBe(0)
    mod.initSelection(HOST, onKey)
    expect(frameDoc.count('click')).toBe(1)
    expect(page.count('click')).toBe(0)
  })
})

describe('la selección al cambiar de documento', () => {
  it('se mantiene si el elemento existe también en el nuevo (el iframe recargó)', () => {
    mod.initSelection(HOST, onKey)
    mod.setTarget({ document: frameDoc })
    const first = fakeEl(frameDoc, 'src/A.vue:1:1')
    mod.select(first)

    const reloaded = fakeDoc('frame-recargado')
    const again = fakeEl(reloaded, 'src/A.vue:1:1', { top: 5, left: 6, width: 7, height: 8 })
    reloaded.expose('src/A.vue:1:1', again)
    mod.setTarget({ document: reloaded })

    expect(toRaw(mod.sel.el)).toBe(again) // `sel` es reactivo: devuelve un proxy del elemento
    expect(mod.sel.loc).toBe('src/A.vue:1:1')
    expect(mod.sel.rect).toEqual({ top: 5, left: 6, width: 7, height: 8 })
  })

  it('se limpia si ya no existe (se abrió otro componente)', () => {
    mod.initSelection(HOST, onKey)
    mod.setTarget({ document: frameDoc })
    mod.select(fakeEl(frameDoc, 'src/A.vue:1:1'))
    mod.setTarget({ document: fakeDoc('otro-componente') })
    expect(mod.sel.el).toBeNull()
    expect(mod.sel.loc).toBeNull()
    expect(mod.sel.rect).toBeNull()
  })

  it('el resalte del ratón se quita al cambiar', () => {
    mod.initSelection(HOST, onKey)
    mod.sel.hover = { top: 1, left: 1, width: 1, height: 1 }
    mod.sel.hoverLabel = 'x'
    mod.setTarget({ document: frameDoc })
    expect(mod.sel.hover).toBeNull()
    expect(mod.sel.hoverLabel).toBe('')
  })
})

describe('reacquire', () => {
  it('busca la selección en el documento activo', () => {
    mod.initSelection(HOST, onKey)
    mod.setTarget({ document: frameDoc })
    mod.sel.loc = 'src/A.vue:3:1'
    const el = fakeEl(frameDoc, 'src/A.vue:3:1')
    frameDoc.expose('src/A.vue:3:1', el)
    mod.reacquire()
    expect(toRaw(mod.sel.el)).toBe(el)
  })
})
