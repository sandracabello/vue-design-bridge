import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { parse } from '@vue/compiler-sfc'
import { insertInstance } from '../design-bridge/server/writer'
import { annotate } from '../design-bridge/server/sfc'

const spec = { name: 'AppBadge', importPath: './AppBadge.vue' }

/** Línea y columna (1-based) de la primera aparición de `needle` */
function posOf(source: string, needle: string) {
  const idx = source.indexOf(needle)
  const before = source.slice(0, idx)
  return { line: before.split('\n').length, column: idx - before.lastIndexOf('\n') }
}

function insert(source: string, needle: string, s = spec) {
  const { line, column } = posOf(source, needle)
  return insertInstance(source, line, column, s)
}

function ok(source: string, needle: string, s = spec) {
  const r = insert(source, needle, s)
  if (!r.ok) throw new Error(r.reason)
  return r.code
}

function refusal(source: string, needle: string, s = spec) {
  const r = insert(source, needle, s)
  expect(r.ok).toBe(false)
  return r.ok ? { reason: '', needsAgent: false } : r
}

const withScript = (template: string, script = "import AppButton from './AppButton.vue'") =>
  `<script setup lang="ts">\n${script}\n</script>\n\n<template>\n${template}</template>\n`

describe('insertar instancia: contenedor con hijos', () => {
  it('añade el import tras el último import y la instancia al final, con la misma sangría', () => {
    const src = withScript('  <div class="p-4">\n    <AppButton />\n  </div>\n')
    expect(ok(src, '<div')).toBe(
      withScript(
        '  <div class="p-4">\n    <AppButton />\n    <AppBadge />\n  </div>\n',
        "import AppButton from './AppButton.vue'\nimport AppBadge from './AppBadge.vue'",
      ),
    )
  })

  it('solo añade dos líneas: el import y la instancia', () => {
    const src = withScript('  <div>\n    <AppButton />\n  </div>\n')
    const code = ok(src, '<div')
    const added = code.split('\n').filter((l) => !src.split('\n').includes(l))
    expect(code.split('\n').length - src.split('\n').length).toBe(2)
    expect(added).toEqual(["import AppBadge from './AppBadge.vue'", '    <AppBadge />'])
  })

  it('con texto como último contenido, copia la sangría de ese texto', () => {
    const src = withScript('  <p>\n    Hola\n  </p>\n')
    expect(ok(src, '<p')).toContain('    Hola\n    <AppBadge />\n  </p>')
  })

  it('si el contenido empieza en la línea de apertura, usa un nivel más que la etiqueta', () => {
    const src = withScript('  <p class="a">Hola\n  </p>\n')
    expect(ok(src, '<p')).toContain('Hola\n    <AppBadge />\n  </p>')
  })

  it('respeta la sangría con tabuladores', () => {
    const src = withScript('\t<div>\n\t\t<AppButton />\n\t</div>\n')
    expect(ok(src, '<div')).toContain('\t\t<AppButton />\n\t\t<AppBadge />\n\t</div>')
  })

  it('inserta en un componente (contenido del slot)', () => {
    const src = withScript('  <AppButton>\n    Entrar\n  </AppButton>\n')
    expect(ok(src, '<AppButton>')).toContain('    Entrar\n    <AppBadge />\n  </AppButton>')
  })
})

describe('insertar instancia: elemento vacío', () => {
  it('expande <div></div> en varias líneas', () => {
    const src = withScript('  <div class="x"></div>\n')
    expect(ok(src, '<div')).toContain('  <div class="x">\n    <AppBadge />\n  </div>\n')
  })

  it('expande <div> con salto de línea y sin contenido', () => {
    const src = withScript('  <div>\n  </div>\n')
    expect(ok(src, '<div')).toContain('  <div>\n    <AppBadge />\n  </div>')
  })

  it('un elemento con atributos multilínea (como los que genera creator) también vale', () => {
    const src = withScript('  <span\n    class="a b"\n    :class="[x]"\n  ></span>\n')
    expect(ok(src, '<span')).toContain('  ></span>'.replace('></span>', '>') + '\n    <AppBadge />\n  </span>')
  })
})

describe('insertar instancia: el import', () => {
  it('respeta comillas dobles y punto y coma', () => {
    const src = withScript('  <div>\n    <AppButton />\n  </div>\n', 'import AppButton from "./AppButton.vue";')
    expect(ok(src, '<div')).toContain('import AppButton from "./AppButton.vue";\nimport AppBadge from "./AppBadge.vue";\n')
  })

  it('si no hay imports, lo pone arriba y deja una línea en blanco antes del código', () => {
    const src = withScript('  <div></div>\n', 'const open = true')
    expect(ok(src, '<div')).toContain('<script setup lang="ts">\nimport AppBadge from \'./AppBadge.vue\'\n\nconst open = true\n</script>')
  })

  it('si el script está vacío, no deja líneas en blanco de más', () => {
    const src = '<script setup lang="ts">\n</script>\n\n<template>\n  <div></div>\n</template>\n'
    expect(ok(src, '<div')).toContain('<script setup lang="ts">\nimport AppBadge from \'./AppBadge.vue\'\n</script>')
  })

  it('no duplica el import si ya está', () => {
    const src = withScript('  <div>\n    <AppBadge />\n  </div>\n', "import AppBadge from './AppBadge.vue'")
    const code = ok(src, '<div')
    expect(code.match(/import AppBadge/g)).toHaveLength(1)
    expect(code.match(/<AppBadge \/>/g)).toHaveLength(2)
  })

  it('se niega si el nombre ya viene de otro archivo', () => {
    const src = withScript('  <div></div>\n', "import AppBadge from '../otro/AppBadge.vue'")
    expect(refusal(src, '<div').reason).toMatch(/ya existe.*importado desde \.\.\/otro/)
  })

  it('se niega si el nombre ya es una variable o función del script', () => {
    expect(refusal(withScript('  <div></div>\n', 'const AppBadge = 1'), '<div').reason).toMatch(/variable/)
    expect(refusal(withScript('  <div></div>\n', 'function AppBadge() {}'), '<div').reason).toMatch(/script/)
  })

  it('se niega si no hay <script setup>', () => {
    const r = refusal('<template>\n  <div></div>\n</template>\n', '<div')
    expect(r.reason).toMatch(/no tiene <script setup>/)
    expect(r.needsAgent).toBe(true)
  })
})

describe('insertar instancia: se niega cuando tendría que adivinar', () => {
  it('etiqueta autocerrada', () => {
    const r = refusal(withScript('  <div class="x" />\n'), '<div')
    expect(r.reason).toMatch(/autocerrada/)
    expect(r.needsAgent).toBe(true)
  })

  it('etiquetas void (no pueden tener hijos)', () => {
    const r = refusal(withScript('  <div>\n    <input class="x">\n  </div>\n'), '<input')
    expect(r.reason).toMatch(/no puede tener hijos/)
    expect(r.needsAgent).toBe(false)
  })

  it('dentro de un v-for, tanto en el propio elemento como en un ancestro', () => {
    expect(refusal(withScript('  <li v-for="i in 3" :key="i">x</li>\n'), '<li').reason).toMatch(/v-for/)
    const nested = withScript('  <ul>\n    <li v-for="i in 3" :key="i">\n      <span>x</span>\n    </li>\n  </ul>\n')
    expect(refusal(nested, '<span').reason).toMatch(/v-for/)
  })

  it('contenido y cierre en la misma línea (cambiaría los espacios del texto)', () => {
    const r = refusal(withScript('  <p>Hola</p>\n'), '<p')
    expect(r.reason).toMatch(/misma línea/)
    expect(r.needsAgent).toBe(true)
  })

  it('un elemento que no existe en esa posición', () => {
    const r = insertInstance(withScript('  <div></div>\n'), 99, 1, spec)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.needsAgent).toBe(false)
  })

  it('no escribe nada cuando se niega: devuelve error, no código', () => {
    const r = insert(withScript('  <p>Hola</p>\n'), '<p')
    expect('code' in r).toBe(false)
  })
})

describe('insertar instancia: resultado', () => {
  it('el resultado sigue siendo un SFC válido y la instancia queda anotada para el editor', () => {
    const code = ok(withScript('  <div>\n    <AppButton />\n  </div>\n'), '<div')
    expect(parse(code, { filename: 'X.vue' }).errors).toHaveLength(0)
    expect(annotate(code, 'src/X.vue')!.code).toMatch(/<AppBadge data-dsb-c="src\/X\.vue:\d+:\d+" \/>/)
  })

  it('devuelve la línea insertada para enseñarla en el panel', () => {
    const r = insert(withScript('  <div>\n    <AppButton />\n  </div>\n'), '<div')
    expect(r.ok && r.after).toBe('<AppBadge />')
  })

  it('funciona sobre un archivo real del proyecto: solo añade el import y la instancia', () => {
    const login = fs.readFileSync('src/components/LoginForm.vue', 'utf8')
    const code = ok(login, '<form')
    expect(code.split('\n').length - login.split('\n').length).toBe(2)
    expect(code).toContain("import AppBadge from './AppBadge.vue'")
    expect(code).toContain('<AppBadge />')
    expect(parse(code, { filename: 'LoginForm.vue' }).errors).toHaveLength(0)
  })
})
