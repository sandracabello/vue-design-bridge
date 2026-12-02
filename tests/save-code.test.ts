import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import designBridge from '../design-bridge/server/plugin'
import { createHash } from 'node:crypto'
import { validateSfc } from '../design-bridge/server/sfc'

/** Guardar código editado a mano: la validación y el endpoint, de punta a punta sobre una carpeta temporal */

const HOST = `<template>
  <main class="p-4">
    <h2>Título</h2>
    <p>Texto</p>
  </main>
</template>
`

let root: string
let call: (method: 'GET' | 'POST', url: string, body?: unknown) => Promise<{ status: number; json: any }>

const file = (rel: string) => path.join(root, rel)
const read = (rel: string) => fs.readFileSync(file(rel), 'utf8')
const exists = (rel: string) => fs.existsSync(file(rel))

function loc(rel: string, needle: string) {
  const src = read(rel)
  const idx = src.indexOf(needle)
  const before = src.slice(0, idx)
  return `${rel}:${before.split('\n').length}:${idx - before.lastIndexOf('\n')}`
}

function setup(publicDir: string | undefined) {
  const plugin = designBridge({ include: ['src/'], themeFile: 'src/style.css' }) as any
  plugin.configResolved({ root, command: 'serve', publicDir })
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
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-ins-'))
  fs.mkdirSync(file('src'), { recursive: true })
  fs.copyFileSync('src/style.css', file('src/style.css'))
  fs.writeFileSync(file('src/Host.vue'), HOST)
  setup(path.join(root, 'public'))
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))


const sha1 = (s: string) => createHash('sha1').update(s).digest('hex')
const save = (file: string, code: string, base: string) => call('POST', '/__dsb/save', { file, code, base })
const undo = () => call('POST', '/__dsb/undo')
const history = async () => (await call('GET', '/__dsb/history')).json

const OK = '<script setup lang="ts">\nconst a: number = 1\n</script>\n\n<template>\n  <div>{{ a }}</div>\n</template>\n'

describe('validateSfc', () => {
  it('un archivo correcto no tiene problemas', () => {
    expect(validateSfc(OK, 'x.vue')).toBeNull()
    expect(validateSfc(HOST, 'x.vue')).toBeNull()
  })

  it('un elemento sin cerrar: dice la línea', () => {
    expect(validateSfc('<template>\n  <div>\n    <p>x\n  </div>\n</template>\n')).toBe('línea 3: Element is missing end tag.')
  })

  it('una plantilla sin cerrar', () => {
    expect(validateSfc('<template>\n  <div></div>\n')).toMatch(/^línea 1: .*missing end tag/)
  })

  it('un error de sintaxis en el script, con la línea del archivo (no la del script)', () => {
    expect(validateSfc('<script setup lang="ts">\nconst a = \nconst b = 2\n</script>\n\n<template>\n  <div />\n</template>\n')).toBe('línea 3: Unexpected token')
  })

  it('directivas mal escritas y expresiones rotas en la plantilla', () => {
    expect(validateSfc('<template>\n  <div>\n    <p v-for="in items">x</p>\n  </div>\n</template>\n')).toMatch(/^línea 3: v-for/)
    expect(validateSfc('<template>\n  <div>\n    <p v-if>x</p>\n  </div>\n</template>\n')).toMatch(/^línea 3: v-if/)
    expect(validateSfc('<template>\n  <div>{{ a + }}</div>\n</template>\n')).toMatch(/^línea 2: .*expression/)
  })

  it('un archivo sin plantilla ni script no es un componente', () => {
    expect(validateSfc('')).toMatch(/template|script/)
  })

  it('un lenguaje que no sabe leer (pug, coffee) no se da por roto', () => {
    expect(validateSfc('<template lang="pug">\ndiv(\n</template>\n')).toBeNull()
    expect(validateSfc('<script lang="coffee">\n= = =\n</script>\n<template><div/></template>')).toBeNull()
  })

  it('TypeScript con genéricos y tipos es válido', () => {
    expect(validateSfc('<script setup lang="ts">\nconst f = <T,>(x: T): T => x\ndefineProps<{ a?: \'x\' | \'y\' }>()\n</script>\n<template><div /></template>\n')).toBeNull()
  })
})

describe('POST /save', () => {
  const NEW = HOST.replace('<p>Texto</p>', '<p>Texto cambiado a mano</p>')

  it('guarda el código, devuelve el hash nuevo y lo cuenta', async () => {
    const r = await save('src/Host.vue', NEW, sha1(HOST))
    expect(r.json).toMatchObject({ ok: true, file: 'src/Host.vue', label: 'código editado', hash: sha1(NEW), before: '<p>Texto</p>', after: '<p>Texto cambiado a mano</p>' })
    expect(read('src/Host.vue')).toBe(NEW)
  })

  it('dice la línea que ha cambiado', async () => {
    const r = await save('src/Host.vue', NEW, sha1(HOST))
    expect(r.json.line).toBe(HOST.split('\n').findIndex((l) => l.includes('<p>Texto</p>')) + 1)
  })

  it('entra en el historial: se deshace y se rehace dejando el archivo exacto', async () => {
    await save('src/Host.vue', NEW, sha1(HOST))
    expect(await history()).toEqual({ undo: 1, redo: 0 })
    expect((await undo()).json.ok).toBe(true)
    expect(read('src/Host.vue')).toBe(HOST)
    expect((await call('POST', '/__dsb/redo')).json.ok).toBe(true)
    expect(read('src/Host.vue')).toBe(NEW)
  })

  it('guardar dos veces seguidas con el hash devuelto funciona (se edita en varias tandas)', async () => {
    const first = await save('src/Host.vue', NEW, sha1(HOST))
    const NEXT = NEW.replace('<h2>Título</h2>', '<h2>Otro título</h2>')
    const second = await save('src/Host.vue', NEXT, first.json.hash)
    expect(second.json.ok).toBe(true)
    expect(read('src/Host.vue')).toBe(NEXT)
  })

  it('conserva los saltos de línea CRLF y los espacios finales tal cual', async () => {
    const crlf = HOST.replace(/\n/g, '\r\n')
    fs.writeFileSync(file('src/Crlf.vue'), crlf)
    const edited = crlf.replace('Texto', 'Texto  ')
    expect((await save('src/Crlf.vue', edited, sha1(crlf))).json.ok).toBe(true)
    expect(read('src/Crlf.vue')).toBe(edited)
  })

  describe('lo que no se guarda', () => {
    it('si el archivo cambió en el disco desde que se abrió: conflicto, no se pisa, y dice el hash actual', async () => {
      fs.writeFileSync(file('src/Host.vue'), HOST + '<!-- cambiado fuera -->\n')
      const r = await save('src/Host.vue', NEW, sha1(HOST))
      expect(r.json).toMatchObject({ ok: false, conflict: true, hash: sha1(HOST + '<!-- cambiado fuera -->\n') })
      expect(r.json.reason).toMatch(/ha cambiado en el disco/)
      expect(read('src/Host.vue')).toBe(HOST + '<!-- cambiado fuera -->\n')
      expect((await history()).undo).toBe(0)
    })

    it('tras un conflicto, guardar con el hash actual (decidiendo quedarse con la versión propia) sí funciona', async () => {
      fs.writeFileSync(file('src/Host.vue'), HOST + '<!-- fuera -->\n')
      const conflict = await save('src/Host.vue', NEW, sha1(HOST))
      const forced = await save('src/Host.vue', NEW, conflict.json.hash)
      expect(forced.json.ok).toBe(true)
      expect(read('src/Host.vue')).toBe(NEW)
    })

    it('un archivo roto no se guarda: lo explica con la línea y el disco no cambia', async () => {
      const broken = HOST.replace('<p>Texto</p>', '<p>Texto')
      const r = await save('src/Host.vue', broken, sha1(HOST))
      expect(r.json).toMatchObject({ ok: false, invalid: true })
      expect(r.json.reason).toMatch(/línea \d+: Element is missing end tag/)
      expect(read('src/Host.vue')).toBe(HOST)
      expect((await history()).undo).toBe(0)
    })

    it('un error de sintaxis en el script tampoco se guarda', async () => {
      const broken = '<script setup lang="ts">\nconst a = \nconst b = 2\n</script>\n' + HOST.slice(HOST.indexOf('<template>'))
      const r = await save('src/Host.vue', broken, sha1(HOST))
      expect(r.json).toMatchObject({ ok: false, invalid: true })
      expect(read('src/Host.vue')).toBe(HOST)
    })

    it('sin cambios no escribe ni entra en el historial', async () => {
      const r = await save('src/Host.vue', HOST, sha1(HOST))
      expect(r.json).toMatchObject({ ok: false, needsAgent: false })
      expect(r.json.reason).toMatch(/No hay cambios/)
      expect((await history()).undo).toBe(0)
    })

    it('un archivo que ya no existe', async () => {
      const r = await save('src/Nada.vue', OK, sha1(''))
      expect(r.json).toMatchObject({ ok: false })
      expect(r.json.reason).toMatch(/ya no existe/)
      expect(exists('src/Nada.vue')).toBe(false)
    })

    it('no crea archivos nuevos: solo guarda lo que ya existe', async () => {
      await save('src/Nuevo.vue', OK, sha1(''))
      expect(exists('src/Nuevo.vue')).toBe(false)
    })

    it('un archivo demasiado grande', async () => {
      const r = await save('src/Host.vue', HOST + 'x'.repeat(2_000_001), sha1(HOST))
      expect(r.json).toMatchObject({ ok: false })
      expect(r.json.reason).toMatch(/demasiado grande/)
      expect(read('src/Host.vue')).toBe(HOST)
    })

    it('403 fuera de las carpetas editables o si no es un .vue; 400 con el cuerpo mal formado', async () => {
      fs.mkdirSync(file('lib'), { recursive: true })
      fs.writeFileSync(file('lib/Other.vue'), HOST)
      expect((await save('lib/Other.vue', NEW, sha1(HOST))).status).toBe(403)
      expect((await save('../etc/passwd', NEW, sha1(HOST))).status).toBe(403)
      expect((await save('src/style.css', 'x', 'x')).status).toBe(403)
      expect((await save('src/../../fuera.vue', OK, 'x')).status).toBe(403)
      expect((await call('POST', '/__dsb/save', { file: 'src/Host.vue', code: NEW })).status).toBe(400)
      expect((await call('POST', '/__dsb/save', { file: 'src/Host.vue', code: 5, base: 'x' })).status).toBe(400)
      expect(read('src/Host.vue')).toBe(HOST)
    })
  })
})

describe('GET /file-hash', () => {
  const hash = (file: string) => call('GET', `/__dsb/file-hash?file=${encodeURIComponent(file)}`)

  it('el hash de lo que hay en disco, igual que el de /source', async () => {
    expect((await hash('src/Host.vue')).json).toEqual({ ok: true, hash: sha1(HOST) })
  })

  it('cambia cuando el archivo cambia por fuera', async () => {
    fs.writeFileSync(file('src/Host.vue'), HOST + '<!-- otro -->\n')
    expect((await hash('src/Host.vue')).json.hash).toBe(sha1(HOST + '<!-- otro -->\n'))
  })

  it('un archivo que ya no existe', async () => {
    fs.rmSync(file('src/Host.vue'))
    const r = await hash('src/Host.vue')
    expect(r.json).toMatchObject({ ok: false })
    expect(r.json.reason).toMatch(/ya no existe/)
  })

  it('403 fuera de las carpetas editables o si no es un .vue', async () => {
    expect((await hash('src/style.css')).status).toBe(403)
    expect((await hash('../fuera.vue')).status).toBe(403)
    expect((await hash('')).status).toBe(403)
  })
})
