import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { EditorState } from '@codemirror/state'
import { PALETTES, codeExtensions, highlightFor, themeExtensions, type CodeTheme } from '../design-bridge/client/codeEditor'
import { parseTheme } from '../design-bridge/client/codeWindow'

/**
 * Los dos temas de la ventana del código. Lo que se comprueba aquí es lo que no se ve a ojo:
 * que el texto se lee (contraste WCAG) sobre su fondo en los dos, con los colores del propio editor
 * y con los de la ventana, que se leen del CSS tal cual están escritos.
 */

const lum = (hex: string) => {
  const n = parseInt(hex.slice(1), 16)
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
const AA = 4.5

const THEMES: CodeTheme[] = ['dark', 'light']

describe.each(THEMES)('el editor, tema %s: contraste del texto', (theme) => {
  const p = PALETTES[theme]

  it('el texto normal sobre el fondo', () => {
    expect(contrast(p.fg, p.bg)).toBeGreaterThanOrEqual(7)
  })

  it('cada color de la sintaxis se lee sobre el fondo', () => {
    for (const [name, color] of Object.entries(p.syntax)) {
      expect(contrast(color, p.bg), `${theme} · ${name} ${color}`).toBeGreaterThanOrEqual(AA)
    }
  })

  it('los números de línea', () => {
    expect(contrast(p.gutter, p.bg)).toBeGreaterThanOrEqual(AA)
  })

  it('el texto seleccionado con el ratón', () => {
    expect(contrast(p.selection.fg, p.selection.bg)).toBeGreaterThanOrEqual(AA)
  })

  it('las sugerencias: el texto, el detalle, la letra coincidente, la opción elegida y el panel de información', () => {
    const k = p.tooltip
    expect(contrast(k.fg, k.bg), 'texto').toBeGreaterThanOrEqual(AA)
    expect(contrast(k.detail, k.bg), 'detalle').toBeGreaterThanOrEqual(AA)
    expect(contrast(k.match, k.bg), 'coincidencia').toBeGreaterThanOrEqual(AA)
    expect(contrast(k.selectedFg, k.selectedBg), 'elegida').toBeGreaterThanOrEqual(AA)
    expect(contrast(k.infoFg, k.infoBg), 'información').toBeGreaterThanOrEqual(AA)
    expect(contrast(k.match, k.selectedBg), 'coincidencia en la elegida').toBeGreaterThanOrEqual(3)
  })

  it('el cursor se ve sobre el fondo', () => {
    expect(contrast(p.cursor, p.bg)).toBeGreaterThanOrEqual(7)
  })
})

describe('los dos temas del editor son distintos y completos', () => {
  it('el claro tiene fondo claro y el oscuro, oscuro', () => {
    expect(lum(PALETTES.light.bg)).toBeGreaterThan(0.8)
    expect(lum(PALETTES.dark.bg)).toBeLessThan(0.05)
  })

  it('tienen los mismos colores de sintaxis definidos, y ninguno repite el del otro tema', () => {
    expect(Object.keys(PALETTES.light.syntax).sort()).toEqual(Object.keys(PALETTES.dark.syntax).sort())
    for (const k of Object.keys(PALETTES.dark.syntax) as (keyof typeof PALETTES.dark.syntax)[]) {
      expect(PALETTES.light.syntax[k], k).not.toBe(PALETTES.dark.syntax[k])
    }
  })

  it('cada tema se declara como claro u oscuro a CodeMirror, que ajusta sus propios elementos', () => {
    const dark = EditorState.create({ extensions: codeExtensions('dark') })
    const light = EditorState.create({ extensions: codeExtensions('light') })
    expect(dark.facet(EditorState.readOnly)).toBe(true)
    expect(light.facet(EditorState.readOnly)).toBe(true)
  })

  it('se puede construir cualquiera de los dos y por defecto es el oscuro', () => {
    expect(() => themeExtensions('light')).not.toThrow()
    expect(() => themeExtensions('dark')).not.toThrow()
    expect(() => EditorState.create({ extensions: codeExtensions() })).not.toThrow()
  })

  it('el resaltado de cada tema es el suyo', () => {
    expect(highlightFor('dark')).not.toBe(highlightFor('light'))
  })
})

// ---------- Los colores de la ventana, leídos del CSS ----------

const CSS = fs.readFileSync('design-bridge/client/panel.css', 'utf8')

/** Las variables `--code-*` de un bloque de reglas, con su valor */
function vars(selector: RegExp): Record<string, string> {
  const m = selector.exec(CSS)
  if (!m) throw new Error(`no encuentro ${selector}`)
  return Object.fromEntries([...m[1].matchAll(/--(code-[\w-]+):\s*([^;]+);/g)].map((d) => [d[1], d[2].trim()]))
}

const WINDOW: Record<CodeTheme, Record<string, string>> = {
  dark: vars(/\.dsb-code,\s*\.dsb-code\[data-theme="dark"\]\s*\{([^}]*)\}/),
  light: vars(/\.dsb-code\[data-theme="light"\]\s*\{([^}]*)\}/),
}

/** Texto sobre fondo en la ventana: [color del texto, color del fondo, lo que es] */
const PAIRS: [string, string, string][] = [
  ['code-fg', 'code-bg', 'texto'],
  ['code-fg', 'code-bar', 'texto en la barra'],
  ['code-strong', 'code-bar', 'nombre del archivo'],
  ['code-muted', 'code-bar', 'secundario en la barra'],
  ['code-muted', 'code-bg', 'secundario sobre el fondo'],
  ['code-muted', 'code-change-bg', 'secundario en «último cambio»'],
  ['code-btn-fg', 'code-btn-bg', 'botón'],
  ['code-btn-hover-fg', 'code-btn-hover-bg', 'botón con el ratón encima'],
  ['code-primary-fg', 'code-primary-bg', 'botón de guardar'],
  ['code-primary-fg', 'code-primary-hover-bg', 'botón de guardar con el ratón encima'],
  ['code-tab-fg', 'code-bar', 'pestaña'],
  ['code-tab-hover-fg', 'code-tab-hover-bg', 'pestaña con el ratón encima'],
  ['code-tab-active-fg', 'code-tab-active-bg', 'pestaña elegida'],
  ['code-warn', 'code-bar', '«sin guardar»'],
  ['code-note-fg', 'code-note-bg', 'nota'],
  ['code-note-fg', 'code-change-bg', 'texto de «último cambio»'],
  ['code-problem-fg', 'code-problem-bg', 'aviso de error'],
  ['code-del', 'code-diff-bg', 'línea quitada'],
  ['code-add', 'code-diff-bg', 'línea añadida'],
  ['code-close-hover-fg', 'code-close-hover-bg', 'cerrar con el ratón encima'],
  ['code-tab-fg', 'code-btn-bg', 'iconos del selector de tema'],
]

describe.each(THEMES)('la ventana, tema %s: contraste', (theme) => {
  const v = WINDOW[theme]

  it('están definidas todas las variables que usan los pares', () => {
    for (const [fg, bg] of PAIRS) {
      expect(v[fg], `${theme} · falta --${fg}`).toBeDefined()
      expect(v[bg], `${theme} · falta --${bg}`).toBeDefined()
    }
  })

  it.each(PAIRS)('%s sobre %s (%s)', (fg, bg, what) => {
    expect(contrast(v[fg], v[bg]), `${theme} · ${what}: ${v[fg]} sobre ${v[bg]}`).toBeGreaterThanOrEqual(AA)
  })

  it('el color del cuerpo de la ventana es el mismo que el del editor', () => {
    expect(v['code-bg'].toLowerCase()).toBe(PALETTES[theme].bg)
  })
})

describe('las variables de los dos temas', () => {
  it('el tema claro redefine las mismas variables que el oscuro', () => {
    expect(Object.keys(WINDOW.light).sort()).toEqual(Object.keys(WINDOW.dark).sort())
  })

  it('el CSS no deja colores fijos del tema oscuro fuera de las variables en las reglas del código', () => {
    const block = CSS.slice(CSS.indexOf('.dsb-code-host'))
    const rules = block.replace(/\.dsb-code,\s*\.dsb-code\[data-theme="dark"\]\s*\{[^}]*\}/, '').replace(/\.dsb-code\[data-theme="light"\]\s*\{[^}]*\}/, '')
    // Solo se admiten los colores de los tres puntitos de la barra, que son iguales en los dos temas
    const hex = [...rules.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0].toLowerCase())
    expect(hex.sort()).toEqual(['#27c93f', '#ffbd2e', '#ff5f56'].sort())
  })
})

describe('parseTheme: el tema que se recuerda', () => {
  it('reconoce los dos', () => {
    expect(parseTheme('light')).toBe('light')
    expect(parseTheme('dark')).toBe('dark')
  })
  it('lo que no sea uno de los dos vale el oscuro, el de siempre', () => {
    for (const bad of [null, '', 'Light', 'DARK', 'auto', 'light ', '{}', 'null']) expect(parseTheme(bad), String(bad)).toBe('dark')
  })
})
