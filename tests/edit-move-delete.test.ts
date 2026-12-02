import { describe, it, expect } from 'vitest'
import { parse, compileTemplate } from '@vue/compiler-sfc'
import { deleteElement, moveElement, moveStep, setText, setAttr, readText, readAttrs, type WriteResult } from '../design-bridge/server/writer'
import { findNodeAt } from '../design-bridge/server/sfc'

/** Línea y columna (1-based) de la primera aparición de `needle` */
function pos(source: string, needle: string) {
  const idx = source.indexOf(needle)
  if (idx < 0) throw new Error(`no encuentro ${needle}`)
  const before = source.slice(0, idx)
  return { line: before.split('\n').length, column: idx - before.lastIndexOf('\n') }
}

const tpl = (body: string) => `<template>\n${body}</template>\n`

/** La plantilla sigue compilando: la operación no ha dejado el .vue roto */
function compiles(source: string) {
  const { descriptor } = parse(source)
  const out = compileTemplate({ source: descriptor.template!.content, id: 'x', filename: 'x.vue' })
  expect(out.errors).toEqual([])
}

function code(r: WriteResult) {
  if (!r.ok) throw new Error(r.reason)
  compiles(r.code)
  return r.code
}
function reason(r: WriteResult) {
  expect(r.ok).toBe(false)
  return r.ok ? '' : r.reason
}

const del = (src: string, needle: string) => deleteElement(src, pos(src, needle).line, pos(src, needle).column)
const step = (src: string, needle: string, dir: 'up' | 'down') => moveStep(src, pos(src, needle).line, pos(src, needle).column, dir)
const move = (src: string, needle: string, to: string, position: 'inside' | 'before' | 'after') =>
  moveElement(src, pos(src, needle).line, pos(src, needle).column, pos(src, to), position)
const text = (src: string, needle: string, value: string) => setText(src, pos(src, needle).line, pos(src, needle).column, value)
const attr = (src: string, needle: string, name: string, value: string | null) =>
  setAttr(src, pos(src, needle).line, pos(src, needle).column, name, value)

const list = tpl('  <ul class="flex">\n    <li>Uno</li>\n    <li>Dos</li>\n    <li>Tres</li>\n  </ul>\n')

describe('borrar un elemento', () => {
  it('quita sus líneas y nada más', () => {
    expect(code(del(list, '<li>Dos'))).toBe(tpl('  <ul class="flex">\n    <li>Uno</li>\n    <li>Tres</li>\n  </ul>\n'))
  })

  it('un elemento de varias líneas, con todo lo que lleva dentro', () => {
    const src = tpl('  <div>\n    <section class="p-4">\n      <p>A</p>\n      <p>B</p>\n    </section>\n    <p>Fin</p>\n  </div>\n')
    expect(code(del(src, '<section'))).toBe(tpl('  <div>\n    <p>Fin</p>\n  </div>\n'))
  })

  it('una instancia de componente', () => {
    const src = tpl('  <div>\n    <AppButton intent="danger" />\n    <p>x</p>\n  </div>\n')
    expect(code(del(src, '<AppButton'))).toBe(tpl('  <div>\n    <p>x</p>\n  </div>\n'))
  })

  it('el único hijo: el contenedor se queda vacío pero válido', () => {
    const src = tpl('  <div>\n    <p>x</p>\n  </div>\n')
    expect(code(del(src, '<p>'))).toBe(tpl('  <div>\n  </div>\n'))
  })

  it('enseña la línea que ha quitado', () => {
    const r = del(list, '<li>Dos')
    expect(r.ok && r.before).toBe('<li>Dos</li>')
    expect(r.ok && r.after).toBe('')
  })

  it('el elemento raíz no se borra', () => {
    expect(reason(del(list, '<ul'))).toMatch(/raíz/)
  })

  it('un elemento con v-for sí: se borra el bucle entero', () => {
    const src = tpl('  <ul>\n    <li v-for="i in 3" :key="i">{{ i }}</li>\n    <li>Fijo</li>\n  </ul>\n')
    expect(code(del(src, '<li v-for'))).toBe(tpl('  <ul>\n    <li>Fijo</li>\n  </ul>\n'))
  })

  it('no deja un v-else huérfano', () => {
    const src = tpl('  <div>\n    <p v-if="a">A</p>\n    <p v-else>B</p>\n  </div>\n')
    expect(reason(del(src, '<p v-if'))).toMatch(/v-else/)
  })

  it('el v-else sí se puede borrar, y un v-if sin v-else también', () => {
    const chain = tpl('  <div>\n    <p v-if="a">A</p>\n    <p v-else>B</p>\n  </div>\n')
    expect(code(del(chain, '<p v-else'))).toBe(tpl('  <div>\n    <p v-if="a">A</p>\n  </div>\n'))
    const alone = tpl('  <div>\n    <p v-if="a">A</p>\n    <p>B</p>\n  </div>\n')
    expect(code(del(alone, '<p v-if'))).toBe(tpl('  <div>\n    <p>B</p>\n  </div>\n'))
  })

  it('se niega si comparte línea con otro contenido', () => {
    const src = tpl('  <div>\n    <b>A</b><i>B</i>\n  </div>\n')
    expect(reason(del(src, '<b>'))).toMatch(/comparte línea/)
    expect(reason(del(src, '<i>'))).toMatch(/comparte línea/)
  })

  it('un elemento que no existe no escribe nada', () => {
    expect(deleteElement(list, 99, 1).ok).toBe(false)
  })
})

describe('mover un elemento', () => {
  it('subir un elemento: pasa antes de su hermano anterior', () => {
    expect(code(step(list, '<li>Dos', 'up'))).toBe(tpl('  <ul class="flex">\n    <li>Dos</li>\n    <li>Uno</li>\n    <li>Tres</li>\n  </ul>\n'))
  })

  it('bajar un elemento: pasa después de su hermano siguiente', () => {
    expect(code(step(list, '<li>Dos', 'down'))).toBe(tpl('  <ul class="flex">\n    <li>Uno</li>\n    <li>Tres</li>\n    <li>Dos</li>\n  </ul>\n'))
  })

  it('el primero no sube y el último no baja', () => {
    expect(reason(step(list, '<li>Uno', 'up'))).toMatch(/primero/)
    expect(reason(step(list, '<li>Tres', 'down'))).toMatch(/último/)
  })

  it('devuelve dónde ha quedado: esa ubicación apunta al elemento movido', () => {
    const r = step(list, '<li>Dos', 'down')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const found = findNodeAt(r.code, r.at!.line, r.at!.column)!
    expect(found.node.loc.source).toBe('<li>Dos</li>')
    const up = step(list, '<li>Dos', 'up')
    if (!up.ok) throw new Error('x')
    expect(findNodeAt(up.code, up.at!.line, up.at!.column)!.node.loc.source).toBe('<li>Dos</li>')
  })

  it('subir y bajar son inversos: el fichero vuelve a ser exactamente el mismo', () => {
    const down = step(list, '<li>Uno', 'down')
    if (!down.ok) throw new Error('x')
    const back = moveStep(down.code, down.at!.line, down.at!.column, 'up')
    expect(back.ok && back.code).toBe(list)
  })

  const nested = tpl(
    '  <div>\n    <section class="p-4">\n      <h2>Título</h2>\n      <p>Texto</p>\n    </section>\n    <div class="box">\n      <span>x</span>\n    </div>\n  </div>\n',
  )

  it('a otro contenedor, dentro: va el último y con la sangría de sus nuevos hermanos', () => {
    expect(code(move(nested, '<p>Texto', '<div class="box"', 'inside'))).toBe(
      tpl('  <div>\n    <section class="p-4">\n      <h2>Título</h2>\n    </section>\n    <div class="box">\n      <span>x</span>\n      <p>Texto</p>\n    </div>\n  </div>\n'),
    )
  })

  it('un elemento de varias líneas a un nivel más hondo: vuelve a sangrar todas las líneas', () => {
    const src = tpl('  <div>\n    <section class="p-4">\n      <h2>Título</h2>\n      <p>Texto</p>\n    </section>\n    <div class="box">\n      <span>x</span>\n    </div>\n  </div>\n')
    expect(code(move(src, '<section', '<span', 'after'))).toBe(
      tpl('  <div>\n    <div class="box">\n      <span>x</span>\n      <section class="p-4">\n        <h2>Título</h2>\n        <p>Texto</p>\n      </section>\n    </div>\n  </div>\n'),
    )
  })

  it('un elemento de varias líneas un nivel más arriba', () => {
    const src = tpl('  <div>\n    <div class="box">\n      <section>\n        <p>A</p>\n      </section>\n    </div>\n    <p>Fin</p>\n  </div>\n')
    expect(code(move(src, '<section', '<p>Fin', 'before'))).toBe(
      tpl('  <div>\n    <div class="box">\n    </div>\n    <section>\n      <p>A</p>\n    </section>\n    <p>Fin</p>\n  </div>\n'),
    )
  })

  it('dentro de un contenedor vacío en una sola línea', () => {
    const src = tpl('  <div>\n    <p>A</p>\n    <div class="box"></div>\n  </div>\n')
    expect(code(move(src, '<p>A', '<div class="box"', 'inside'))).toBe(tpl('  <div>\n    <div class="box">\n      <p>A</p>\n    </div>\n  </div>\n'))
  })

  it('una instancia de componente', () => {
    const src = tpl('  <div>\n    <AppButton />\n    <p>x</p>\n  </div>\n')
    expect(code(step(src, '<AppButton', 'down'))).toBe(tpl('  <div>\n    <p>x</p>\n    <AppButton />\n  </div>\n'))
  })

  it('con tabuladores', () => {
    const src = '<template>\n\t<div>\n\t\t<p>A</p>\n\t\t<p>B</p>\n\t</div>\n</template>\n'
    expect(code(step(src, '<p>A', 'down'))).toBe('<template>\n\t<div>\n\t\t<p>B</p>\n\t\t<p>A</p>\n\t</div>\n</template>\n')
  })

  it('no se puede mover un elemento dentro de sí mismo ni de uno de sus hijos', () => {
    expect(reason(move(nested, '<section', '<section', 'inside'))).toMatch(/sí mismo/)
    expect(reason(move(nested, '<section', '<h2', 'after'))).toMatch(/sí mismo/)
  })

  it('el elemento raíz no se mueve', () => {
    expect(reason(move(list, '<ul', '<li>Uno', 'after'))).toMatch(/raíz/)
    expect(reason(step(list, '<ul', 'down'))).toMatch(/raíz/)
  })

  it('moverlo donde ya está no cambia nada', () => {
    expect(reason(move(list, '<li>Uno', '<li>Dos', 'before'))).toMatch(/nada que cambiar/)
    expect(reason(move(list, '<li>Dos', '<li>Uno', 'after'))).toMatch(/nada que cambiar/)
  })

  it('no admite el destino "dentro" de una etiqueta void ni autocerrada', () => {
    const src = tpl('  <div>\n    <p>A</p>\n    <img src="/a.png" alt="" />\n    <div class="x" />\n  </div>\n')
    expect(reason(move(src, '<p>A', '<img', 'inside'))).toMatch(/no puede tener hijos/)
    expect(reason(move(src, '<p>A', '<div class="x"', 'inside'))).toMatch(/autocerrada/)
  })

  it('no parte una cadena v-if / v-else', () => {
    const src = tpl('  <div>\n    <p v-if="a">A</p>\n    <p v-else>B</p>\n    <p>C</p>\n  </div>\n')
    expect(reason(step(src, '<p v-if', 'down'))).toBeTruthy()
    expect(reason(step(src, '<p v-else', 'up'))).toMatch(/v-else/)
    expect(reason(move(src, '<p>C', '<p v-else', 'before'))).toMatch(/v-else/)
    expect(reason(move(src, '<p>C', '<p v-if', 'after'))).toMatch(/v-else/)
  })

  it('un hermano que no es parte de la cadena se mueve con normalidad', () => {
    const src = tpl('  <div>\n    <p>C</p>\n    <p v-if="a">A</p>\n    <p v-else>B</p>\n  </div>\n')
    expect(reason(step(src, '<p>C', 'down'))).toBeTruthy() // bajaría en medio de la cadena
    const ok = tpl('  <div>\n    <p>C</p>\n    <p>D</p>\n    <p v-if="a">A</p>\n  </div>\n')
    compiles(code(step(ok, '<p>D', 'up')))
  })

  it('dentro de un v-for se puede mover entre los hijos del mismo bucle', () => {
    const src = tpl('  <ul>\n    <li v-for="i in 3" :key="i">\n      <b>{{ i }}</b>\n      <i>{{ i }}</i>\n    </li>\n  </ul>\n')
    expect(code(step(src, '<b>', 'down'))).toBe(tpl('  <ul>\n    <li v-for="i in 3" :key="i">\n      <i>{{ i }}</i>\n      <b>{{ i }}</b>\n    </li>\n  </ul>\n'))
  })

  it('no se saca un elemento de su v-for ni se mete en otro: perdería la variable del bucle', () => {
    const src = tpl('  <div>\n    <ul>\n      <li v-for="i in 3" :key="i">\n        <b>{{ i }}</b>\n      </li>\n    </ul>\n    <p>Fuera</p>\n  </div>\n')
    expect(reason(move(src, '<b>', '<p>Fuera', 'after'))).toMatch(/v-for|slot/)
    expect(reason(move(src, '<p>Fuera', '<li v-for', 'inside'))).toMatch(/v-for|slot/)
    expect(reason(move(src, '<p>Fuera', '<b>', 'after'))).toMatch(/v-for|slot/)
  })

  it('no cambia un elemento de un slot con alcance a otro sitio', () => {
    const src = tpl('  <Table>\n    <template #row="{ item }">\n      <b>{{ item }}</b>\n    </template>\n    <p>Fuera</p>\n  </Table>\n')
    expect(reason(move(src, '<b>', '<p>Fuera', 'after'))).toMatch(/v-for|slot/)
  })

  it('un elemento con v-for puede moverse: lleva su bucle consigo', () => {
    const src = tpl('  <div>\n    <p>Antes</p>\n    <li v-for="i in 3" :key="i">{{ i }}</li>\n  </div>\n')
    compiles(code(step(src, '<li v-for', 'up')))
  })

  it('no mueve algo que comparte línea, ni a un destino que la comparte', () => {
    const src = tpl('  <div>\n    <b>A</b><i>B</i>\n    <p>C</p>\n  </div>\n')
    expect(reason(move(src, '<b>', '<p>C', 'after'))).toMatch(/comparte línea/)
    expect(reason(move(src, '<p>C', '<i>', 'before'))).toMatch(/comparte línea/)
  })

  it('un elemento con <pre> o <textarea> dentro no se recoloca: se deformaría su texto', () => {
    const src = tpl('  <div>\n    <section>\n      <pre>a\n   b</pre>\n    </section>\n    <div class="box">\n      <span>x</span>\n    </div>\n  </div>\n')
    expect(reason(move(src, '<section', '<span', 'after'))).toMatch(/pre/)
  })

  it('una sangría irregular se niega en vez de deformarse', () => {
    const src = '<template>\n  <div>\n    <section>\n  <p>mal sangrado</p>\n    </section>\n    <div class="box">\n      <span>x</span>\n    </div>\n  </div>\n</template>\n'
    expect(reason(move(src, '<section', '<span', 'after'))).toMatch(/sangría/)
  })

  it('rechaza una posición inválida, una dirección inválida y ubicaciones que no existen', () => {
    expect(reason(move(list, '<li>Uno', '<li>Dos', 'encima' as any))).toMatch(/Posición/)
    expect(reason(step(list, '<li>Uno', 'left' as any))).toMatch(/Dirección/)
    expect(moveElement(list, 99, 1, pos(list, '<li>Dos'), 'after').ok).toBe(false)
    expect(moveElement(list, pos(list, '<li>Dos').line, pos(list, '<li>Dos').column, { line: 99, column: 1 }, 'after').ok).toBe(false)
  })

  it('mover entre hermanos conserva todo lo demás del archivo', () => {
    const full = `<script setup lang="ts">\nconst a = 1\n</script>\n\n${list}\n<style scoped>\n.flex { color: red; }\n</style>\n`
    const r = step(full, '<li>Dos', 'up')
    expect(r.ok && r.code).toBe(full.replace('<li>Uno</li>\n    <li>Dos</li>', '<li>Dos</li>\n    <li>Uno</li>'))
  })
})

describe('editar el texto', () => {
  it('cambia el texto y deja todo lo demás', () => {
    expect(code(text(tpl('  <p class="x">Hola</p>\n'), '<p', 'Adiós'))).toBe(tpl('  <p class="x">Adiós</p>\n'))
  })

  it('conserva los saltos de línea y la sangría de un texto en varias líneas', () => {
    const src = tpl('  <p>\n    Hola\n    mundo\n  </p>\n')
    expect(code(text(src, '<p', 'Nuevo'))).toBe(tpl('  <p>\n    Nuevo\n  </p>\n'))
  })

  it('escapa <, > y &, y las entidades se leen decodificadas', () => {
    expect(code(text(tpl('  <p>x</p>\n'), '<p', 'a < b & c > d'))).toBe(tpl('  <p>a &lt; b &amp; c &gt; d</p>\n'))
    const node = findNodeAt(tpl('  <p>Hola &amp; adiós &copy;</p>\n'), 2, 3)!.node
    expect(readText(node)).toBe('Hola & adiós ©')
  })

  it('un elemento vacío recibe el texto, esté como esté escrito', () => {
    expect(code(text(tpl('  <p></p>\n'), '<p', 'Hola'))).toBe(tpl('  <p>Hola</p>\n'))
    expect(code(text(tpl('  <div>\n  </div>\n'), '<div', 'Hola'))).toBe(tpl('  <div>Hola</div>\n'))
  })

  it('el texto de la instancia de un componente (su slot)', () => {
    expect(code(text(tpl('  <AppButton intent="danger">Ok</AppButton>\n'), '<AppButton', 'Aceptar'))).toBe(
      tpl('  <AppButton intent="danger">Aceptar</AppButton>\n'),
    )
  })

  it('texto vacío: deja el elemento vacío', () => {
    expect(code(text(tpl('  <p>Hola</p>\n'), '<p', ''))).toBe(tpl('  <p></p>\n'))
  })

  it('lo que no es un texto fijo se niega: interpolación, hijos, v-html, comentarios', () => {
    for (const body of [
      '  <p>Hola {{ nombre }}</p>\n',
      '  <p>Hola <b>mundo</b></p>\n',
      '  <p v-html="x"></p>\n',
      '  <p v-text="x"></p>\n',
      '  <p>a<!-- c -->b</p>\n',
    ]) {
      expect(reason(text(tpl(body), '<p', 'Nuevo')), body).toMatch(/no es un texto fijo/)
    }
  })

  it('no hay texto en una etiqueta void, autocerrada, <pre> ni <textarea>', () => {
    for (const body of ['  <img src="/a.png" alt="" />\n', '  <div />\n', '  <pre>x</pre>\n', '  <textarea>x</textarea>\n']) {
      expect(text(tpl(body), '<', 'Nuevo').ok, body).toBe(false)
    }
  })

  it('valida el texto: saltos de línea, llaves dobles, longitud', () => {
    const src = tpl('  <p>x</p>\n')
    expect(reason(text(src, '<p', 'a\nb'))).toMatch(/saltos/)
    expect(reason(text(src, '<p', '{{ x }}'))).toMatch(/llaves/)
    expect(reason(text(src, '<p', 'x'.repeat(201)))).toMatch(/largo/)
  })

  it('el mismo texto no es un cambio', () => {
    expect(text(tpl('  <p>Hola</p>\n'), '<p', 'Hola')).toMatchObject({ ok: false, needsAgent: false })
  })

  it('readText: vacío, texto, y null cuando no es editable', () => {
    const at = (body: string) => findNodeAt(tpl(body), 2, 3)!.node
    expect(readText(at('  <p></p>\n'))).toBe('')
    expect(readText(at('  <p>  Hola  </p>\n'))).toBe('Hola')
    expect(readText(at('  <p>{{ x }}</p>\n'))).toBeNull()
    expect(readText(at('  <img src="/a.png" alt="" />\n'))).toBeNull()
  })
})

describe('editar atributos', () => {
  const img = tpl('  <div>\n    <img src="/a.png" alt="Antes" class="w-fit" />\n  </div>\n')

  it('cambia un atributo fijo', () => {
    expect(code(attr(img, '<img', 'alt', 'Ahora'))).toContain('<img src="/a.png" alt="Ahora" class="w-fit" />')
    expect(code(attr(img, '<img', 'src', '/images/b.png'))).toContain('<img src="/images/b.png" alt="Antes" class="w-fit" />')
  })

  it('añade el atributo si no estaba', () => {
    expect(code(attr(tpl('  <a>Ir</a>\n'), '<a', 'href', '/inicio'))).toBe(tpl('  <a href="/inicio">Ir</a>\n'))
    expect(code(attr(tpl('  <p>x</p>\n'), '<p', 'title', 'Ayuda'))).toBe(tpl('  <p title="Ayuda">x</p>\n'))
    expect(code(attr(tpl('  <input type="text" />\n'), '<input', 'placeholder', 'Tu nombre'))).toBe(tpl('  <input type="text" placeholder="Tu nombre" />\n'))
  })

  it('quita el atributo con vacío o null, salvo el alt, que queda como alt=""', () => {
    expect(code(attr(tpl('  <p title="x" class="a">y</p>\n'), '<p', 'title', null))).toBe(tpl('  <p class="a">y</p>\n'))
    expect(code(attr(tpl('  <p title="x">y</p>\n'), '<p', 'title', ''))).toBe(tpl('  <p>y</p>\n'))
    expect(code(attr(img, '<img', 'alt', null))).toContain('alt="" class="w-fit"')
    expect(code(attr(img, '<img', 'alt', ''))).toContain('alt=""')
  })

  it('escapa las comillas del valor', () => {
    expect(code(attr(img, '<img', 'alt', 'Dijo "hola" & se fue'))).toContain('alt="Dijo &quot;hola&quot; &amp; se fue"')
  })

  it('el enlace y la imagen solo admiten rutas seguras', () => {
    for (const href of ['javascript:alert(1)', '//otro.com', 'a b', 'ftp://x', 'x"y']) {
      expect(attr(tpl('  <a>Ir</a>\n'), '<a', 'href', href).ok, href).toBe(false)
    }
    for (const href of ['/x', '#sec', 'https://a.com/b', 'mailto:a@b.c', 'tel:+34600']) {
      expect(attr(tpl('  <a>Ir</a>\n'), '<a', 'href', href).ok, href).toBe(true)
    }
    expect(attr(img, '<img', 'src', 'javascript:x').ok).toBe(false)
    expect(attr(img, '<img', 'src', '//cdn.com/a.png').ok).toBe(false)
    expect(reason(attr(img, '<img', 'src', ''))).toMatch(/vacío/)
  })

  it('un atributo enlazado a una expresión no se sobrescribe', () => {
    expect(reason(attr(tpl('  <img :src="foto" alt="" />\n'), '<img', 'src', '/a.png'))).toMatch(/expresión/)
    expect(reason(attr(tpl('  <p :title="t">x</p>\n'), '<p', 'title', 'Fijo'))).toMatch(/expresión/)
  })

  it('se niega en la etiqueta equivocada, en un componente y con atributos que no conoce', () => {
    expect(reason(attr(tpl('  <p>x</p>\n'), '<p', 'href', '/x'))).toMatch(/no se usa/)
    expect(reason(attr(tpl('  <AppButton />\n'), '<AppButton', 'title', 'x'))).toMatch(/props/)
    expect(reason(attr(tpl('  <p>x</p>\n'), '<p', 'onclick', 'x()'))).toMatch(/no editable/)
    expect(reason(attr(tpl('  <p>x</p>\n'), '<p', 'class', 'x'))).toMatch(/no editable/)
  })

  it('valida el valor: saltos de línea, llaves, longitud', () => {
    expect(reason(attr(img, '<img', 'alt', 'a\nb'))).toMatch(/saltos/)
    expect(reason(attr(img, '<img', 'alt', '{{ x }}'))).toMatch(/llaves/)
    expect(reason(attr(img, '<img', 'alt', 'x'.repeat(301)))).toMatch(/largo/)
  })

  it('readAttrs: valor, y si viene de una expresión; solo los de esa etiqueta', () => {
    const node = findNodeAt(tpl('  <img :src="foto" alt="Hola" />\n'), 2, 3)!.node
    expect(readAttrs(node)).toEqual([
      { name: 'alt', value: 'Hola', dynamic: false },
      { name: 'src', value: '', dynamic: true },
      { name: 'title', value: '', dynamic: false },
      { name: 'aria-label', value: '', dynamic: false },
    ])
    expect(readAttrs(findNodeAt(tpl('  <AppButton />\n'), 2, 3)!.node)).toEqual([])
  })
})
