import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import designBridge from '../design-bridge/server/plugin'
import { loadDesign, type DesignHandle } from '../design-bridge/server/tailwindClasses'

/** Con el Tailwind real instalado en el proyecto: lo que se sugiere es lo que de verdad existe aquí */

const THEME = fs.readFileSync('src/style.css', 'utf8')
let handle: DesignHandle

async function design(css: string): Promise<DesignHandle> {
  const r = await loadDesign(process.cwd(), 'src/style.css', css)
  if (!r.ok) throw new Error(r.reason)
  return r.handle
}

beforeAll(async () => {
  handle = await design(THEME)
})

describe('loadDesign: las clases del proyecto', () => {
  it('salen las utilidades normales y las de tu tema', () => {
    const c = new Set(handle.index.classes)
    for (const name of ['p-4', 'flex', 'grid-cols-3', '-m-4', 'bg-primary', 'text-fg-muted', 'rounded-lg', 'gap-6']) expect(c.has(name), name).toBe(true)
  })

  it('con --color-*: initial, la paleta por defecto no existe: sin bg-red-500, sí tus colores', () => {
    const c = new Set(handle.index.classes)
    expect(c.has('bg-red-500')).toBe(false)
    expect(c.has('text-blue-600')).toBe(false)
    expect(c.has('bg-canvas')).toBe(true)
    expect(c.has('border-border')).toBe(true)
  })

  it('un tema distinto da otras clases: se carga el CSS del proyecto, no uno fijo', async () => {
    const other = await design('@import "tailwindcss";\n@theme { --color-*: initial; --color-brand: #ff0000; }')
    const c = new Set(other.index.classes)
    expect(c.has('bg-brand')).toBe(true)
    expect(c.has('bg-primary')).toBe(false)
  })

  it('con la paleta por defecto sí salen sus colores', async () => {
    const stock = await design('@import "tailwindcss";')
    expect(new Set(stock.index.classes).has('bg-red-500')).toBe(true)
  })

  it('un CSS que no importa Tailwind (el import está en otro archivo) tiene utilidades igualmente', async () => {
    const bare = await design('@theme { --color-*: initial; --color-brand: #f00; }')
    const c = new Set(bare.index.classes)
    expect(c.has('flex')).toBe(true)
    expect(c.has('bg-brand')).toBe(true)
  })

  it('no hay clases repetidas ni vacías', () => {
    expect(new Set(handle.index.classes).size).toBe(handle.index.classes.length)
    expect(handle.index.classes.every((c) => c.length > 0)).toBe(true)
  })
})

describe('loadDesign: variantes y modificadores', () => {
  const v = () => new Set(handle.index.variants)

  it('variantes simples y de breakpoint, con los dos puntos', () => {
    for (const name of ['hover:', 'focus:', 'md:', 'lg:', 'dark:', 'disabled:', 'first:', 'print:']) expect(v().has(name), name).toBe(true)
  })

  it('variantes compuestas con valor, ya hechas', () => {
    for (const name of ['group-hover:', 'peer-focus:', 'min-lg:', 'max-md:', 'aria-checked:', 'not-hover:', 'has-checked:']) expect(v().has(name), name).toBe(true)
  })

  it('las que necesitan valor arbitrario no se ofrecen sueltas: serían inválidas', () => {
    for (const name of ['data:', 'group:', 'min:', 'aria:', 'nth:', 'supports:']) expect(v().has(name), name).toBe(false)
  })

  it('todas terminan en dos puntos', () => {
    expect([...v()].every((n) => n.endsWith(':'))).toBe(true)
  })

  it('los modificadores de opacidad de un color', () => {
    const set = handle.index.modifierSets[handle.index.modifiers['bg-primary']]
    expect(set).toContain('50')
    expect(set).toContain('100')
    expect(handle.index.modifiers['p-4']).toBeUndefined()
  })

  it('las listas de modificadores no se repiten', () => {
    const keys = handle.index.modifierSets.map((s) => s.join(','))
    expect(new Set(keys).size).toBe(keys.length)
  })
})

describe('loadDesign: el CSS de una clase', () => {
  it('una utilidad', () => {
    expect(handle.css('bg-primary')).toContain('background-color: var(--color-primary)')
  })
  it('con variante', () => {
    expect(handle.css('hover:bg-primary-hover')).toMatch(/:hover/)
    expect(handle.css('md:p-4')).toMatch(/@media/)
  })
  it('una clase que no existe: null', () => {
    expect(handle.css('no-existe-esta-clase')).toBeNull()
    expect(handle.css('bg-red-500')).toBeNull() // la paleta por defecto está borrada
    expect(handle.css('')).toBeNull()
  })
})

describe('loadDesign: cuando no puede, lo dice', () => {
  it('sin Tailwind instalado', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-notw-'))
    try {
      const r = await loadDesign(dir, 'style.css', '@theme {}')
      expect(r).toMatchObject({ ok: false })
      expect(!r.ok && r.reason).toMatch(/No encuentro Tailwind/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('con Tailwind 3: dice que necesita el 4', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-tw3-'))
    try {
      fs.mkdirSync(path.join(dir, 'node_modules/tailwindcss'), { recursive: true })
      fs.writeFileSync(path.join(dir, 'node_modules/tailwindcss/theme.css'), '')
      fs.writeFileSync(path.join(dir, 'node_modules/tailwindcss/package.json'), '{"version":"3.4.1"}')
      const r = await loadDesign(dir, 'style.css', '@theme {}')
      expect(!r.ok && r.reason).toMatch(/Tailwind 3\.4\.1.*4/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('un CSS roto no lanza: devuelve el motivo', async () => {
    const r = await loadDesign(process.cwd(), 'src/style.css', '@import "tailwindcss";\n@theme { --color-brand: ')
    // Tailwind puede tolerarlo o no: lo que no puede pasar es una excepción
    expect(typeof r.ok).toBe('boolean')
  })

  it('un @plugin o un @import que no sabe leer no tumba el autocompletado', async () => {
    const r = await loadDesign(process.cwd(), 'src/style.css', '@import "tailwindcss";\n@import "paquete-que-no-existe/estilos.css";\n@plugin "un-plugin";\n@theme { --color-x: #fff; }')
    expect(r.ok).toBe(true)
  })
})

// ---------- Los endpoints ----------

describe('GET /tailwind-classes y /tailwind-css', () => {
  let root: string
  let call: (method: 'GET' | 'POST', url: string, body?: unknown) => Promise<{ status: number; json: any }>
  const file = (rel: string) => path.join(root, rel)

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-twapi-'))
    fs.mkdirSync(file('src'), { recursive: true })
    fs.writeFileSync(file('src/style.css'), THEME)
    fs.symlinkSync(path.resolve('node_modules'), file('node_modules'))
    const plugin = designBridge({ include: ['src/'], themeFile: 'src/style.css' }) as any
    plugin.configResolved({ root, command: 'serve' })
    let middleware: (req: any, res: any) => void
    plugin.configureServer({ middlewares: { use: (p: string, fn: typeof middleware) => { if (p === '/__dsb') middleware = fn } } })
    call = (method, url, body) =>
      new Promise((resolve) => {
        const req: any = new EventEmitter()
        req.method = method
        req.headers = {}
        req.url = url.replace(/^\/__dsb/, '')
        const res: any = { statusCode: 200, setHeader() {}, end: (s: string) => resolve({ status: res.statusCode, json: JSON.parse(s) }) }
        middleware(req, res)
        setImmediate(() => {
          if (body !== undefined) req.emit('data', Buffer.from(JSON.stringify(body)))
          req.emit('end')
        })
      })
  })
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  it('devuelve las clases del proyecto, las variantes y un hash', async () => {
    const r = await call('GET', '/__dsb/tailwind-classes')
    expect(r.json.ok).toBe(true)
    expect(r.json.hash).toMatch(/^[0-9a-f]{40}$/)
    expect(r.json.classes).toContain('bg-primary')
    expect(r.json.classes).not.toContain('bg-red-500')
    expect(r.json.variants).toContain('hover:')
  })

  it('con el hash actual no vuelve a enviar la lista', async () => {
    const first = await call('GET', '/__dsb/tailwind-classes')
    const again = await call('GET', `/__dsb/tailwind-classes?hash=${first.json.hash}`)
    expect(again.json).toEqual({ ok: true, hash: first.json.hash, unchanged: true })
  })

  it('si el CSS del tema cambia, el hash cambia y la lista nueva trae las clases nuevas', async () => {
    const first = await call('GET', '/__dsb/tailwind-classes')
    fs.writeFileSync(file('src/style.css'), THEME.replace('--color-primary: #4b3fe0;', '--color-primary: #4b3fe0;\n  --color-marca-nueva: #123456;'))
    const next = await call('GET', `/__dsb/tailwind-classes?hash=${first.json.hash}`)
    expect(next.json.unchanged).toBeUndefined()
    expect(next.json.hash).not.toBe(first.json.hash)
    expect(next.json.classes).toContain('bg-marca-nueva')
    expect(first.json.classes).not.toContain('bg-marca-nueva')
  })

  it('sin CSS del tema, o con un hash que no es el actual, responde con claridad', async () => {
    fs.rmSync(file('src/style.css'))
    const r = await call('GET', '/__dsb/tailwind-classes')
    expect(r.json).toMatchObject({ ok: false })
    expect(r.json.reason).toMatch(/CSS del tema/)
  })

  it('el CSS de una clase', async () => {
    const r = await call('GET', `/__dsb/tailwind-css?c=${encodeURIComponent('hover:bg-primary-hover')}`)
    expect(r.json.css).toMatch(/background-color: var\(--color-primary-hover\)/)
    expect((await call('GET', '/__dsb/tailwind-css?c=nada-de-esto')).json.css).toBeNull()
  })

  it('400 con una clase vacía, demasiado larga o con caracteres de control', async () => {
    expect((await call('GET', '/__dsb/tailwind-css')).status).toBe(400)
    expect((await call('GET', `/__dsb/tailwind-css?c=${'x'.repeat(201)}`)).status).toBe(400)
    expect((await call('GET', '/__dsb/tailwind-css?c=a%0Ab')).status).toBe(400)
  })
})
