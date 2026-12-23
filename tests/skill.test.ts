import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { EventEmitter } from 'node:events'
import designBridge, { SKILL_DEV_URL } from '../design-bridge/server/plugin'

/**
 * El skill para el agente: la plantilla del repo y el endpoint con el que el workbench la ofrece
 * para descargar. Se monta el plugin como lo haría Vite y se le hacen peticiones simuladas.
 */

const TEMPLATE = fs.readFileSync('design-bridge/skill/SKILL.md', 'utf8')

function setup(opts: Parameters<typeof designBridge>[0] = {}) {
  const plugin = designBridge({ include: ['src/'], ...opts }) as any
  plugin.configResolved({ root: process.cwd(), command: 'serve' })
  let middleware: (req: any, res: any) => void
  plugin.configureServer({ middlewares: { use: (p: string, fn: typeof middleware) => { if (p === '/__dsb') middleware = fn } } })
  return (method: string, url: string, headers: Record<string, string> = {}) =>
    new Promise<{ status: number; headers: Record<string, string>; text: string }>((resolve) => {
      const req: any = new EventEmitter()
      Object.assign(req, { method, url, headers: { host: 'localhost:5173', ...headers } })
      const out: Record<string, string> = {}
      const res: any = {
        statusCode: 200,
        setHeader: (k: string, v: string) => (out[k.toLowerCase()] = v),
        end: (s?: string) => resolve({ status: res.statusCode, headers: out, text: s ?? '' }),
      }
      middleware(req, res)
      setImmediate(() => req.emit('end'))
    })
}

describe('la plantilla del skill', () => {
  it('es un skill de Claude Code: nombre y descripción en la cabecera', () => {
    const head = /^---\n([\s\S]*?)\n---\n/.exec(TEMPLATE)?.[1] ?? ''
    expect(head).toMatch(/^name: design-bridge-sync$/m)
    expect(head).toMatch(/^description: .{40,}/m)
  })

  it('lleva la dirección del servidor como marcador, para que el endpoint la escriba', () => {
    expect(TEMPLATE).toContain(SKILL_DEV_URL)
  })

  it('dice que solo informa: no escribe en Figma ni cambia el código', () => {
    expect(TEMPLATE).toMatch(/No escribas en Figma/)
    expect(TEMPLATE).toMatch(/No cambies el código/)
  })

  it('tiene la sección de configuración para rellenar y el formato del informe', () => {
    expect(TEMPLATE).toContain('## Configuración del proyecto')
    expect(TEMPLATE).toContain('## Formato del informe')
  })
})

describe('GET /__dsb/skill', () => {
  it('se sirve como un fichero para descargar', async () => {
    const r = await setup()('GET', '/skill')
    expect(r.status).toBe(200)
    expect(r.headers['content-type']).toContain('text/markdown')
    expect(r.headers['content-disposition']).toBe('attachment; filename="SKILL.md"')
    expect(r.text.startsWith('---\nname: design-bridge-sync')).toBe(true)
  })

  it('escribe la dirección del servidor que lo sirve', async () => {
    const r = await setup()('GET', '/skill', { host: 'localhost:5199' })
    expect(r.text).toContain('http://localhost:5199/__dsb/files')
    expect(r.text).not.toContain(SKILL_DEV_URL)
  })

  it('un origen ajeno no puede descargarlo', async () => {
    const r = await setup()('GET', '/skill', { origin: 'http://evil.example' })
    expect(r.status).toBe(403)
  })
})
