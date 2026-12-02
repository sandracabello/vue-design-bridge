import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { parse, compileTemplate } from '@vue/compiler-sfc'
import { insertElement, insertInstance, setTag, type ElementSpec } from '../design-bridge/server/writer'
import { findNodeAt } from '../design-bridge/server/sfc'
import { readTokens } from '../design-bridge/server/theme'
import { INSERTABLE_TAGS } from '../design-bridge/shared/tags'

const tokens = readTokens(fs.readFileSync('src/style.css', 'utf8'))

function posOf(source: string, needle: string) {
  const idx = source.indexOf(needle)
  const before = source.slice(0, idx)
  return { line: before.split('\n').length, column: idx - before.lastIndexOf('\n') }
}

const tpl = (body: string) => `<template>\n${body}</template>\n`

function put(source: string, needle: string, spec: ElementSpec) {
  const { line, column } = posOf(source, needle)
  return insertElement(source, line, column, spec, tokens)
}
function ok(source: string, needle: string, spec: ElementSpec) {
  const r = put(source, needle, spec)
  if (!r.ok) throw new Error(r.reason)
  return r.code
}
function refused(source: string, needle: string, spec: ElementSpec) {
  const r = put(source, needle, spec)
  expect(r.ok).toBe(false)
  return r.ok ? '' : r.reason
}

function retag(source: string, needle: string, tag: string) {
  const { line, column } = posOf(source, needle)
  return setTag(source, line, column, tag)
}

/** La plantilla sigue compilando: el cambio no ha dejado el .vue roto */
function compiles(source: string) {
  const { descriptor } = parse(source)
  const out = compileTemplate({ source: descriptor.template!.content, id: 'x', filename: 'x.vue' })
  expect(out.errors).toEqual([])
}

const list = tpl('  <ul class="flex">\n    <li>Uno</li>\n    <li>Dos</li>\n  </ul>\n')

describe('insertar antes y después', () => {
  it('antes: va en su propia línea, con la sangría del elemento', () => {
    const code = ok(list, '<li>Dos', { tag: 'li', text: 'Nuevo', position: 'before' })
    expect(code).toBe(tpl('  <ul class="flex">\n    <li>Uno</li>\n    <li>Nuevo</li>\n    <li>Dos</li>\n  </ul>\n'))
    compiles(code)
  })

  it('después: va en su propia línea, con la sangría del elemento', () => {
    const code = ok(list, '<li>Uno', { tag: 'li', text: 'Nuevo', position: 'after' })
    expect(code).toBe(tpl('  <ul class="flex">\n    <li>Uno</li>\n    <li>Nuevo</li>\n    <li>Dos</li>\n  </ul>\n'))
    compiles(code)
  })

  it('funciona con un elemento de varias líneas: lo pone antes de la apertura o después del cierre', () => {
    const src = tpl('  <div>\n    <section class="p-4">\n      <p>Dentro</p>\n    </section>\n  </div>\n')
    expect(ok(src, '<section', { tag: 'p', text: 'X', position: 'after' })).toContain('    </section>\n    <p>X</p>\n  </div>')
    expect(ok(src, '<section', { tag: 'p', text: 'X', position: 'before' })).toContain('<div>\n    <p>X</p>\n    <section')
  })

  it('respeta la sangría con tabuladores', () => {
    const src = '<template>\n\t<div>\n\t\t<p>A</p>\n\t</div>\n</template>\n'
    expect(ok(src, '<p>', { tag: 'span', position: 'after' })).toContain('\t\t<p>A</p>\n\t\t<span></span>\n\t</div>')
  })

  it('no admite el elemento raíz: quedarían varias raíces', () => {
    expect(refused(list, '<ul', { tag: 'li', position: 'after' })).toMatch(/raíz/)
    expect(refused(list, '<ul', { tag: 'li', position: 'before' })).toMatch(/raíz/)
  })

  it('con el elemento raíz sí vale "dentro"', () => {
    expect(ok(list, '<ul', { tag: 'li', text: 'Tres', position: 'inside' })).toContain('<li>Dos</li>\n    <li>Tres</li>\n  </ul>')
  })

  it('sin posición, el comportamiento de siempre: dentro, como último hijo', () => {
    expect(ok(list, '<ul', { tag: 'li', text: 'Tres' })).toBe(ok(list, '<ul', { tag: 'li', text: 'Tres', position: 'inside' }))
  })

  it('no admite un elemento que comparte línea con otro contenido', () => {
    const src = tpl('  <div>\n    <b>A</b><i>B</i>\n  </div>\n')
    expect(refused(src, '<b>', { tag: 'span', position: 'after' })).toMatch(/comparte línea/)
    expect(refused(src, '<i>', { tag: 'span', position: 'before' })).toMatch(/comparte línea/)
  })

  it('no admite un hijo de un v-for: lo nuevo se repetiría', () => {
    const src = tpl('  <ul>\n    <li v-for="i in 3" :key="i">\n      <span>{{ i }}</span>\n    </li>\n  </ul>\n')
    expect(refused(src, '<span', { tag: 'p', position: 'after' })).toMatch(/v-for/)
  })

  it('un elemento CON v-for sí admite lo nuevo a su lado: queda fuera del bucle', () => {
    const src = tpl('  <ul>\n    <li v-for="i in 3" :key="i">{{ i }}</li>\n  </ul>\n')
    const code = ok(src, '<li', { tag: 'li', text: 'Fijo', position: 'after' })
    expect(code).toContain('{{ i }}</li>\n    <li>Fijo</li>')
    compiles(code)
  })

  it('no parte una cadena v-if / v-else', () => {
    const src = tpl('  <div>\n    <p v-if="a">A</p>\n    <p v-else>B</p>\n  </div>\n')
    expect(refused(src, '<p v-if', { tag: 'span', position: 'after' })).toMatch(/v-else/)
    expect(refused(src, '<p v-else', { tag: 'span', position: 'before' })).toMatch(/v-else/)
  })

  it('con v-if sin v-else a continuación, sí se puede poner después; y antes de un v-if también', () => {
    const src = tpl('  <div>\n    <p v-if="a">A</p>\n    <p>B</p>\n  </div>\n')
    compiles(ok(src, '<p v-if', { tag: 'span', position: 'after' }))
    compiles(ok(src, '<p v-if', { tag: 'span', position: 'before' }))
  })

  it('comprueba lo mismo que antes: clases fuera de los tokens, etiquetas y texto', () => {
    expect(refused(list, '<li>Uno', { tag: 'li', position: 'after', classes: ['bg-red-500'] })).toMatch(/no es un token/)
    expect(refused(list, '<li>Uno', { tag: 'script', position: 'after' })).toMatch(/no permitida/)
    expect(refused(list, '<li>Uno', { tag: 'li', position: 'after', text: '{{ x }}' })).toMatch(/llaves/)
    expect(refused(list, '<li>Uno', { tag: 'li', position: 'encima' as any })).toMatch(/Posición/)
  })

  it('una posición con un elemento que no existe no escribe nada', () => {
    const r = insertElement(list, 99, 1, { tag: 'p', position: 'after' }, tokens)
    expect(r.ok).toBe(false)
  })
})

describe('todas las etiquetas del panel se pueden insertar', () => {
  it.each(INSERTABLE_TAGS)('<%s>', (tag) => {
    const src = tpl('  <div>\n    <p>A</p>\n  </div>\n')
    const code = ok(src, '<div', { tag, text: 'x' })
    expect(code).toContain(`<${tag}>x</${tag}>`)
    compiles(code)
  })
})

describe('insertar una imagen', () => {
  const src = tpl('  <div>\n    <p>A</p>\n  </div>\n')

  it('escribe <img src alt /> con clases', () => {
    const code = ok(src, '<div', { tag: 'img', src: '/images/foto.png', alt: 'Una foto', classes: ['rounded-lg'] })
    expect(code).toContain('    <img src="/images/foto.png" alt="Una foto" class="rounded-lg" />\n  </div>')
    compiles(code)
  })

  it('escribe alt="" cuando es decorativa: el atributo no se omite nunca', () => {
    expect(ok(src, '<div', { tag: 'img', src: '/images/x.png' })).toContain('<img src="/images/x.png" alt="" />')
  })

  it('escapa las comillas del alt', () => {
    expect(ok(src, '<div', { tag: 'img', src: '/a.png', alt: 'Dijo "hola" & se fue' })).toContain('alt="Dijo &quot;hola&quot; &amp; se fue"')
  })

  it('también antes y después de un elemento', () => {
    const code = ok(src, '<p>', { tag: 'img', src: '/a.png', position: 'before' })
    expect(code).toBe(tpl('  <div>\n    <img src="/a.png" alt="" />\n    <p>A</p>\n  </div>\n'))
  })

  it('acepta una URL absoluta y rechaza rutas peligrosas o sin ruta', () => {
    expect(ok(src, '<div', { tag: 'img', src: 'https://cdn.example.com/a.png' })).toContain('src="https://cdn.example.com/a.png"')
    for (const bad of ['a.png', 'javascript:alert(1)', '/a b.png', '/a".png', "/a'.png", '/a<.png', '//x', '']) {
      expect(refused(src, '<div', { tag: 'img', src: bad }), bad).toBeTruthy()
    }
    expect(refused(src, '<div', { tag: 'img' })).toMatch(/ruta/)
  })

  it('no acepta texto, ni src en otra etiqueta, ni un alt con saltos de línea o llaves', () => {
    expect(refused(src, '<div', { tag: 'img', src: '/a.png', text: 'x' })).toMatch(/alt/)
    expect(refused(src, '<div', { tag: 'p', src: '/a.png' })).toMatch(/solo valen para una imagen/)
    expect(refused(src, '<div', { tag: 'img', src: '/a.png', alt: 'a\nb' })).toMatch(/alternativo/)
    expect(refused(src, '<div', { tag: 'img', src: '/a.png', alt: '{{ x }}' })).toMatch(/llaves/)
  })

  it('no se puede insertar DENTRO de una imagen (es una etiqueta void), pero sí a su lado', () => {
    const withImg = tpl('  <div>\n    <img src="/a.png" alt="" />\n  </div>\n')
    expect(refused(withImg, '<img', { tag: 'p' })).toBeTruthy()
    compiles(ok(withImg, '<img', { tag: 'p', position: 'after' }))
  })
})

describe('cambiar la etiqueta', () => {
  it('cambia la apertura y el cierre y deja atributos y contenido intactos', () => {
    const src = tpl('  <div class="p-4" id="a">\n    <p>Hola</p>\n  </div>\n')
    const r = retag(src, '<div', 'section')
    expect(r.ok && r.code).toBe(tpl('  <section class="p-4" id="a">\n    <p>Hola</p>\n  </section>\n'))
    expect(r.ok && r.before).toBe('<div class="p-4" id="a">')
    expect(r.ok && r.after).toBe('<section class="p-4" id="a">')
  })

  it('cambia solo el elemento elegido, no los iguales que tenga dentro', () => {
    const src = tpl('  <div>\n    <div>\n      <p>A</p>\n    </div>\n  </div>\n')
    const r = retag(src, '<div>\n      <p', 'span')
    expect(r.ok && r.code).toBe(tpl('  <div>\n    <span>\n      <p>A</p>\n    </span>\n  </div>\n'))
  })

  it('de un texto a otro: h2 → h3, y p → span en una línea', () => {
    expect(retag(tpl('  <h2>Título</h2>\n'), '<h2', 'h3')).toMatchObject({ ok: true, code: tpl('  <h3>Título</h3>\n') })
    expect(retag(tpl('  <div>\n    <p class="text-sm">Hola</p>\n  </div>\n'), '<p', 'span')).toMatchObject({
      ok: true,
      code: tpl('  <div>\n    <span class="text-sm">Hola</span>\n  </div>\n'),
    })
  })

  it('el cierre con espacios y los atributos con > dentro de un valor no engañan', () => {
    const r = retag(tpl('  <div :class="a > b ? \'x\' : \'y\'">Hola</div >\n'), '<div', 'section')
    expect(r.ok && r.code).toBe(tpl('  <section :class="a > b ? \'x\' : \'y\'">Hola</section >\n'))
  })

  it('una etiqueta autocerrada solo cambia la apertura', () => {
    expect(retag(tpl('  <div>\n    <div class="x" />\n  </div>\n'), '<div class', 'section')).toMatchObject({
      ok: true,
      code: tpl('  <div>\n    <section class="x" />\n  </div>\n'),
    })
  })

  it('mantiene la posición del elemento: la selección sigue valiendo', () => {
    const src = tpl('  <div>\n    <p>A</p>\n  </div>\n')
    const r = retag(src, '<p', 'h2')
    const { line, column } = posOf(src, '<p')
    expect(r.ok && r.code.split('\n')[line - 1].slice(column - 1, column + 2)).toBe('<h2')
  })

  it('se niega con lo que no sabe cambiar: componentes, etiquetas fuera de la lista, void', () => {
    const src = tpl('  <div>\n    <AppButton>Ok</AppButton>\n    <table></table>\n    <img src="/a.png" alt="" />\n  </div>\n')
    for (const needle of ['<AppButton', '<table', '<img']) {
      const r = retag(src, needle, 'div')
      expect(r.ok, needle).toBe(false)
    }
  })

  it('rechaza una etiqueta de destino que no es de la lista, sin escribir', () => {
    const src = tpl('  <div>x</div>\n')
    for (const tag of ['script', 'img', 'AppButton', 'a b', '']) expect(retag(src, '<div', tag).ok, tag).toBe(false)
  })

  it('cambiar a la misma etiqueta no es un cambio', () => {
    expect(retag(tpl('  <div>x</div>\n'), '<div', 'div')).toMatchObject({ ok: false, needsAgent: false })
  })

  it.each(INSERTABLE_TAGS)('cualquiera de la lista se puede poner: → <%s>', (tag) => {
    const src = tpl('  <div class="a">\n    <p>x</p>\n  </div>\n')
    const r = retag(src, '<div', tag)
    if (tag === 'div') return expect(r.ok).toBe(false)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.code).toContain(`<${tag} class="a">`)
      expect(r.code).toContain(`</${tag}>`)
      compiles(r.code)
    }
  })

  it('un elemento que no existe no escribe nada', () => {
    expect(setTag(tpl('  <div>x</div>\n'), 99, 1, 'section').ok).toBe(false)
  })
})

describe('anchor: dónde queda el elemento seleccionado después de escribir', () => {
  const src = tpl('  <ul class="flex">\n    <li>Uno</li>\n    <li>Dos</li>\n  </ul>\n')

  /** El anchor tiene que apuntar al MISMO elemento que se seleccionó, aunque se haya desplazado */
  function anchored(position: 'inside' | 'before' | 'after', needle: string) {
    const r = put(src, needle, { tag: 'li', text: 'Nuevo', position })
    if (!r.ok) throw new Error(r.reason)
    const found = findNodeAt(r.code, r.anchor!.line, r.anchor!.column)!
    return found.node.loc.source
  }

  it.each(['before', 'after'] as const)('insertar un elemento %s: apunta al seleccionado', (position) => {
    expect(anchored(position, '<li>Dos')).toBe('<li>Dos</li>')
  })

  it('insertar un elemento dentro: apunta al contenedor, que no se desplaza', () => {
    expect(anchored('inside', '<ul').startsWith('<ul class="flex">')).toBe(true)
  })

  it('con "antes" el seleccionado baja: sin el anchor, su ubicación vieja apuntaría a lo nuevo', () => {
    const r = put(src, '<li>Dos', { tag: 'li', text: 'Nuevo', position: 'before' })
    if (!r.ok) throw new Error('x')
    const old = posOf(src, '<li>Dos')
    expect(findNodeAt(r.code, old.line, old.column)!.node.loc.source).toBe('<li>Nuevo</li>') // la ubicación vieja ahora es lo nuevo
    expect(r.anchor).toEqual({ line: old.line + 1, column: old.column })
  })

  const withScript = `<script setup lang="ts">\nimport Other from './Other.vue'\n</script>\n\n${src}`
  const spec = { name: 'AppBadge', importPath: './AppBadge.vue' }

  it.each(['inside', 'before', 'after'] as const)('insertar una instancia %s (con el import arriba): apunta al seleccionado', (position) => {
    const needle = position === 'inside' ? '<ul' : '<li>Dos'
    const at = posOf(withScript, needle)
    const r = insertInstance(withScript, at.line, at.column, { ...spec, position })
    if (!r.ok) throw new Error(r.reason)
    expect(findNodeAt(r.code, r.anchor!.line, r.anchor!.column)!.node.loc.source.startsWith(needle)).toBe(true)
    expect(findNodeAt(r.code, r.at!.line, r.at!.column)!.node.loc.source).toBe('<AppBadge />')
  })

  it('con el <script setup> después de la plantilla, el import no desplaza nada', () => {
    const after = `${src}\n<script setup lang="ts">\nimport Other from './Other.vue'\n</script>\n`
    for (const position of ['inside', 'before', 'after'] as const) {
      const needle = position === 'inside' ? '<ul' : '<li>Dos'
      const at = posOf(after, needle)
      const r = insertInstance(after, at.line, at.column, { ...spec, position })
      if (!r.ok) throw new Error(r.reason)
      expect(findNodeAt(r.code, r.anchor!.line, r.anchor!.column)!.node.loc.source.startsWith(needle), position).toBe(true)
      expect(findNodeAt(r.code, r.at!.line, r.at!.column)!.node.loc.source, position).toBe('<AppBadge />')
    }
  })

  it('sin import nuevo (ya estaba) solo "antes" desplaza al seleccionado', () => {
    const had = `<script setup lang="ts">\nimport AppBadge from './AppBadge.vue'\n</script>\n\n${src}`
    for (const position of ['inside', 'before', 'after'] as const) {
      const needle = position === 'inside' ? '<ul' : '<li>Dos'
      const at = posOf(had, needle)
      const r = insertInstance(had, at.line, at.column, { ...spec, position })
      if (!r.ok) throw new Error(r.reason)
      expect(findNodeAt(r.code, r.anchor!.line, r.anchor!.column)!.node.loc.source.startsWith(needle), position).toBe(true)
    }
  })
})
