import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import designBridge from '../design-bridge/server/plugin'

/**
 * El plugin se instala como paquete (desde npm, desde GitHub o desde una carpeta). Estas pruebas
 * guardan lo que hace que funcione fuera de este repo: el hook de configuración y que el
 * `package.json` declare todo lo que el código importa.
 */

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))

describe('config del plugin', () => {
  const run = (config: any) => (designBridge({ include: ['src/'] }) as any).config(config)

  it('resuelve `vue` siempre desde el proyecto: dos copias romperían Pinia y el router', () => {
    expect(run({ root: '/tmp/proyecto' }).resolve.dedupe).toEqual(['vue'])
  })

  it('permite servir la carpeta del propio paquete (si está enlazado vive fuera del proyecto)', () => {
    const allow: string[] = run({ root: '/tmp/proyecto' }).server.fs.allow
    expect(allow.some((p) => path.resolve(p) === process.cwd())).toBe(true)
  })

  it('no pierde la detección de la raíz que Vite hace por defecto', () => {
    const allow: string[] = run({ root: process.cwd() }).server.fs.allow
    expect(allow.length).toBeGreaterThanOrEqual(2)
  })

  it('respeta lo que el proyecto ya permitiera', () => {
    const allow: string[] = run({ root: '/tmp/proyecto', server: { fs: { allow: ['/opt/compartido'] } } }).server.fs.allow
    expect(allow).toContain('/opt/compartido')
  })
})

describe('package.json', () => {
  it('se puede publicar y tiene nombre y versión', () => {
    expect(pkg.private).not.toBe(true)
    expect(pkg.name).toBe('vue-design-bridge')
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+/)
  })

  it('el punto de entrada y los tipos están dentro de los ficheros que se publican', () => {
    const files: string[] = pkg.files
    const inside = (p: string) => files.some((f) => path.normalize(p).startsWith(path.normalize(f.replace(/^\.\//, ''))))
    expect(inside(pkg.exports['.'].import)).toBe(true)
    expect(inside(pkg.exports['.'].types)).toBe(true)
    expect(inside(pkg.main)).toBe(true)
  })

  it('lleva el cliente del workbench y la plantilla del skill, que el plugin sirve', () => {
    expect(pkg.files).toEqual(expect.arrayContaining(['design-bridge/client', 'design-bridge/skill']))
    expect(fs.existsSync('design-bridge/skill/SKILL.md')).toBe(true)
  })

  it('compila el plugin al instalarlo desde GitHub (prepare)', () => {
    expect(pkg.scripts.prepare).toBeTruthy()
    expect(pkg.scripts['build:plugin']).toContain('scripts/build.mjs')
  })

  it('todo lo que importa el plugin y su cliente está declarado como dependencia o peerDependency', () => {
    const declared = new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.peerDependencies ?? {})])
    const dirs = ['design-bridge/server', 'design-bridge/client', 'design-bridge/shared']
    const sources: string[] = []
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name)
        if (e.isDirectory()) walk(p)
        else if (/\.(ts|vue)$/.test(e.name)) sources.push(p)
      }
    }
    dirs.forEach(walk)

    const missing = new Set<string>()
    for (const file of sources) {
      // Sin comentarios: un `import X from '…'` escrito en un comentario no es un import
      const text = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
      for (const m of text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
        const spec = m[1]
        if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('node:')) continue
        const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]
        if (!declared.has(name)) missing.add(`${name} (en ${file})`)
      }
    }
    expect([...missing]).toEqual([])
  })
})
