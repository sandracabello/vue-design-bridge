import { describe, it, expect } from 'vitest'
import path from 'node:path'
import {
  BASE, parseTokens, setToken, createToken, deleteToken, clearTokenMode,
  addMode, renameMode, deleteMode, findClassUsages, aliasOf,
} from '../design-bridge/server/tokensFile'
import { parseTailwindTheme, readTailwindTheme } from '../design-bridge/server/tailwindTheme'

const CSS = `@import "tailwindcss";

/* Tokens del sistema */
@theme {
  --color-white: #ffffff;

  --color-surface: var(--color-white);
  --color-fg: #18181f;
  --color-primary: var(--color-blue-500);

  --radius-md: 0.625rem;
}

body {
  @apply bg-surface;
}
`

const KNOWN = new Set(['color-blue-500', 'color-blue-400', 'color-zinc-900'])
const ok = (r: ReturnType<typeof setToken>) => {
  expect(r.ok).toBe(true)
  return (r as Extract<typeof r, { ok: true }>).code
}
const reason = (r: ReturnType<typeof setToken>) => {
  expect(r.ok).toBe(false)
  return (r as Extract<typeof r, { ok: false }>).reason
}

describe('parseTokens', () => {
  it('lee los tokens del @theme con su valor en el modo base', () => {
    const m = parseTokens(CSS)
    expect(m.modes).toEqual([BASE])
    expect(m.tokens.find((t) => t.name === 'color-fg')?.values).toEqual({ base: '#18181f' })
    expect(m.tokens.map((t) => t.name)).toContain('radius-md')
  })

  it('ignora los comentarios y las declaraciones comentadas', () => {
    const m = parseTokens('@theme {\n  /* --color-viejo: red; */\n  --color-a: blue;\n}')
    expect(m.tokens.map((t) => t.name)).toEqual(['color-a'])
  })

  it('no trata `--color-*: initial` como un token', () => {
    const m = parseTokens('@theme {\n  --color-*: initial;\n  --color-a: blue;\n}')
    expect(m.tokens.map((t) => t.name)).toEqual(['color-a'])
  })

  it('lee los modos de [data-theme] y los valores por modo', () => {
    const css = `${CSS}\n[data-theme="dark"] {\n  --color-surface: var(--color-zinc-900);\n}\n`
    const m = parseTokens(css)
    expect(m.modes).toEqual([BASE, 'dark'])
    expect(m.tokens.find((t) => t.name === 'color-surface')?.values).toEqual({ base: 'var(--color-white)', dark: 'var(--color-zinc-900)' })
  })

  it('reconoce alias', () => {
    expect(aliasOf('var(--color-blue-500)')).toBe('color-blue-500')
    expect(aliasOf('#fff')).toBeNull()
    expect(aliasOf('var(--a, red)')).toBeNull()
  })
})

describe('createToken', () => {
  it('añade el token junto a los de su espacio de nombres, con la misma sangría', () => {
    const code = ok(createToken(CSS, 'color-danger', 'var(--color-blue-500)', KNOWN))
    const lines = code.split('\n')
    const i = lines.findIndex((l) => l.includes('--color-danger'))
    expect(lines[i]).toBe('  --color-danger: var(--color-blue-500);')
    expect(lines[i - 1]).toContain('--color-primary')
    expect(code.replace(lines[i] + '\n', '')).toBe(CSS) // solo ha cambiado esa línea
  })

  it('añade al final del bloque si no hay hermanos', () => {
    const code = ok(createToken(CSS, 'shadow-card', '0 1px 2px rgb(0 0 0 / 0.1)'))
    expect(code).toContain('  --radius-md: 0.625rem;\n  --shadow-card: 0 1px 2px rgb(0 0 0 / 0.1);\n}')
  })

  it('se niega a duplicar un token', () => {
    expect(reason(createToken(CSS, 'color-fg', '#000'))).toContain('Ya existe')
  })

  it('rechaza nombres inválidos o fuera de los espacios de nombres de Tailwind', () => {
    expect(reason(createToken(CSS, 'Color Rojo', '#f00'))).toContain('no es un nombre válido')
    expect(reason(createToken(CSS, 'primary', '#f00'))).toContain('espacio de nombres')
  })

  it('rechaza valores vacíos o que romperían el CSS', () => {
    expect(reason(createToken(CSS, 'color-a', '  '))).toContain('vacío')
    expect(reason(createToken(CSS, 'color-a', 'red; } body { display:none'))).toContain('no puede contener')
  })

  it('rechaza un alias a algo que no existe', () => {
    expect(reason(createToken(CSS, 'color-a', 'var(--color-nope-500)', KNOWN))).toContain('no existe')
  })

  it('acepta un alias a una primitiva de Tailwind', () => {
    ok(createToken(CSS, 'color-a', 'var(--color-zinc-900)', KNOWN))
  })

  it('falla si no hay bloque @theme', () => {
    expect(reason(createToken('body {}', 'color-a', '#fff'))).toContain('@theme')
  })
})

describe('setToken', () => {
  it('cambia solo el valor del modo base', () => {
    const code = ok(setToken(CSS, 'color-fg', BASE, '#000000'))
    expect(code).toBe(CSS.replace('#18181f', '#000000'))
  })

  it('cambia un alias por otro', () => {
    const code = ok(setToken(CSS, 'color-primary', BASE, 'var(--color-blue-400)', KNOWN))
    expect(code).toContain('--color-primary: var(--color-blue-400);')
  })

  it('rechaza un ciclo de alias', () => {
    expect(reason(setToken(CSS, 'color-surface', BASE, 'var(--color-surface)'))).toContain('ciclo')
    const css = CSS.replace('--color-white: #ffffff;', '--color-white: var(--color-surface);')
    expect(reason(setToken(css, 'color-surface', BASE, 'var(--color-white)'))).toContain('ciclo')
  })

  it('no hace nada si el valor es el mismo', () => {
    expect(reason(setToken(CSS, 'color-fg', BASE, '#18181f'))).toContain('nada que cambiar')
  })

  it('no inventa tokens: hay que crearlos antes', () => {
    expect(reason(setToken(CSS, 'color-nuevo', BASE, '#fff'))).toContain('no existe')
  })

  it('el modo no base exige un modo existente y un valor base', () => {
    expect(reason(setToken(CSS, 'color-fg', 'dark', '#fff'))).toContain('no existe')
    const withDark = ok(addMode(CSS, 'dark'))
    ok(setToken(withDark, 'color-fg', 'dark', '#fff'))
  })

  it('no escribe en un modo un token que no tiene valor base', () => {
    const css = `${CSS}\n[data-theme="dark"] {\n  --color-huerfano: #000;\n}\n`
    expect(reason(setToken(css, 'color-huerfano', 'dark', '#111'))).toContain('modo base')
    // y definirle el valor base sí está permitido: es la forma de arreglarlo
    const fixed = ok(setToken(css, 'color-huerfano', BASE, '#111'))
    expect(parseTokens(fixed).tokens.find((t) => t.name === 'color-huerfano')?.values).toEqual({ base: '#111', dark: '#000' })
  })

  it('añade el valor de un modo en su bloque y lo edita después', () => {
    let css = ok(addMode(CSS, 'dark'))
    css = ok(setToken(css, 'color-surface', 'dark', 'var(--color-zinc-900)', KNOWN))
    expect(css).toContain('[data-theme="dark"] {\n  --color-surface: var(--color-zinc-900);\n}')
    css = ok(setToken(css, 'color-surface', 'dark', 'var(--color-blue-400)', KNOWN))
    expect(parseTokens(css).tokens.find((t) => t.name === 'color-surface')?.values.dark).toBe('var(--color-blue-400)')
    expect(css).not.toContain('zinc-900')
  })

  it('no toca el @theme al escribir en un modo', () => {
    let css = ok(addMode(CSS, 'dark'))
    css = ok(setToken(css, 'color-fg', 'dark', '#ffffff'))
    expect(css.startsWith(CSS.slice(0, CSS.indexOf('body {')))).toBe(true)
    expect(parseTokens(css).tokens.find((t) => t.name === 'color-fg')?.values.base).toBe('#18181f')
  })
})

describe('deleteToken / clearTokenMode', () => {
  it('borra la línea entera del token', () => {
    const code = ok(deleteToken(CSS, 'color-fg'))
    expect(code).toBe(CSS.replace('  --color-fg: #18181f;\n', ''))
  })

  it('se niega si otro token lo usa como alias', () => {
    const r = reason(deleteToken(CSS, 'color-white'))
    expect(r).toContain('--color-surface')
    expect(r).toContain('Cámbialos antes')
  })

  it('se niega también si el alias está en otro modo', () => {
    let css = ok(addMode(CSS, 'dark'))
    css = ok(setToken(css, 'color-fg', 'dark', 'var(--color-white)'))
    expect(reason(deleteToken(css, 'color-white'))).toContain('--color-fg')
  })

  it('borra el token también de los modos', () => {
    let css = ok(addMode(CSS, 'dark'))
    css = ok(setToken(css, 'color-fg', 'dark', '#ffffff'))
    css = ok(deleteToken(css, 'color-fg'))
    expect(parseTokens(css).tokens.some((t) => t.name === 'color-fg')).toBe(false)
    expect(css).not.toContain('--color-fg')
  })

  it('un token que no existe da error', () => {
    expect(reason(deleteToken(CSS, 'color-nope'))).toContain('no existe')
  })

  it('clearTokenMode devuelve el modo al valor heredado', () => {
    let css = ok(addMode(CSS, 'dark'))
    css = ok(setToken(css, 'color-fg', 'dark', '#ffffff'))
    css = ok(clearTokenMode(css, 'color-fg', 'dark'))
    expect(parseTokens(css).tokens.find((t) => t.name === 'color-fg')?.values).toEqual({ base: '#18181f' })
    expect(reason(clearTokenMode(css, 'color-fg', BASE))).toContain('base')
  })
})

describe('modos', () => {
  it('añade un bloque vacío después del @theme, sin tocar el resto', () => {
    const code = ok(addMode(CSS, 'dark'))
    expect(code).toContain('}\n\n[data-theme="dark"] {\n}\n')
    expect(parseTokens(code).modes).toEqual([BASE, 'dark'])
    expect(code.replace('\n[data-theme="dark"] {\n}\n', '')).toBe(CSS)
  })

  it('un segundo modo va detrás del primero', () => {
    let css = ok(addMode(CSS, 'dark'))
    css = ok(addMode(css, 'contrast'))
    expect(parseTokens(css).modes).toEqual([BASE, 'dark', 'contrast'])
    expect(css.indexOf('"dark"')).toBeLessThan(css.indexOf('"contrast"'))
  })

  it('rechaza nombres repetidos, inválidos o el reservado "base"', () => {
    const css = ok(addMode(CSS, 'dark'))
    expect(reason(addMode(css, 'dark'))).toContain('ya existe')
    expect(reason(addMode(css, 'Modo Oscuro'))).toContain('no es un nombre')
    expect(reason(addMode(css, BASE))).toContain('no es un nombre')
  })

  it('renombra el modo', () => {
    let css = ok(addMode(CSS, 'dark'))
    css = ok(setToken(css, 'color-fg', 'dark', '#fff'))
    css = ok(renameMode(css, 'dark', 'night'))
    const m = parseTokens(css)
    expect(m.modes).toEqual([BASE, 'night'])
    expect(m.tokens.find((t) => t.name === 'color-fg')?.values.night).toBe('#fff')
    expect(reason(renameMode(css, 'night', BASE))).toContain('no es un nombre')
    expect(reason(renameMode(css, BASE, 'x'))).toContain('base')
  })

  it('borra el modo con sus valores y vuelve al CSS original', () => {
    let css = ok(addMode(CSS, 'dark'))
    css = ok(setToken(css, 'color-fg', 'dark', '#fff'))
    css = ok(deleteMode(css, 'dark'))
    expect(css).toBe(CSS)
    expect(reason(deleteMode(css, BASE))).toContain('base')
    expect(reason(deleteMode(css, 'dark'))).toContain('no existe')
  })
})

describe('findClassUsages', () => {
  const files = [
    { file: 'src/A.vue', source: '<div class="bg-primary p-4 hover:text-primary/50">\n<p class="text-fg">' },
    { file: 'src/B.vue', source: '<div class="bg-primary-hover rounded-md">' },
  ]
  it('encuentra las clases que usan el token, con variantes y opacidad', () => {
    const u = findClassUsages('color-primary', files)
    expect(u.map((x) => `${x.file}:${x.line}`)).toEqual(['src/A.vue:1'])
  })
  it('no confunde un token con otro que empieza igual', () => {
    expect(findClassUsages('color-primary-hover', files).map((x) => x.file)).toEqual(['src/B.vue'])
  })
})

describe('tema de Tailwind', () => {
  it('parsea un @theme con valores en varias líneas y llaves anidadas', () => {
    const css = `@theme default {
      --font-sans:
        ui-sans-serif, system-ui,
        sans-serif;
      --color-red-500: oklch(63.7% 0.237 25.331);
      --animate-spin: spin 1s linear infinite;
      @keyframes spin { to { transform: rotate(360deg); } }
      --color-blue-500: oklch(62.3% 0.214 259.815);
    }`
    expect(parseTailwindTheme(css)).toEqual([
      { name: 'font-sans', value: 'ui-sans-serif, system-ui, sans-serif' },
      { name: 'color-red-500', value: 'oklch(63.7% 0.237 25.331)' },
      { name: 'animate-spin', value: 'spin 1s linear infinite' },
      { name: 'color-blue-500', value: 'oklch(62.3% 0.214 259.815)' },
    ])
  })

  it('lee el tema real de la versión instalada', () => {
    const t = readTailwindTheme(path.resolve(__dirname, '..'))
    expect(t.version).toMatch(/^\d+\.\d+\.\d+/)
    expect(t.primitives.find((p) => p.name === 'color-red-500')?.value).toMatch(/^oklch\(/)
    expect(t.primitives.length).toBeGreaterThan(200)
  })

  it('si Tailwind no está instalado devuelve una lista vacía en lugar de fallar', () => {
    expect(readTailwindTheme('/')).toEqual({ version: 'no instalado', primitives: [] })
  })
})
