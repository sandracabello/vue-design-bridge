import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createServer, type ViteDevServer } from 'vite'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { describeFiles } from '../design-bridge/server/files'
import { sampleProps } from '../design-bridge/client/workbench/samples'

/**
 * Punta a punta con el proyecto de ejemplo, sin navegador: se arranca Vite con la config real
 * (plugin incluido), se carga cada .vue por su URL y se renderiza como lo hace la página de
 * render del workbench: con el `design-bridge.setup.ts` del proyecto (Pinia + router) y con
 * los valores de ejemplo de sus props.
 */

let vite: ViteDevServer

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.vue') ? [path.join(dir, e.name)] : []))

/** El proyecto de ejemplo es su propio proyecto de Vite: sus ficheros se piden relativos a `demo/` */
const DEMO = path.resolve('demo')
const sources = walk(path.join(DEMO, 'src')).map((f) => ({ file: path.relative(DEMO, f).split(path.sep).join('/'), source: fs.readFileSync(f, 'utf8') }))
const described = describeFiles(sources)

/** Renderiza un fichero como lo haría el lienzo: con el setup del proyecto y valores de ejemplo */
async function renderFile(file: string, props = {}, slot = 'Contenido') {
  const setup = (await vite.ssrLoadModule('/design-bridge.setup.ts')).default
  const mod = await vite.ssrLoadModule(`/${file}`)
  const app = createSSRApp({ render: () => h(mod.default, props, { default: () => slot }) })
  await setup(app)
  return renderToString(app)
}

beforeAll(async () => {
  vite = await createServer({ root: DEMO, configFile: path.join(DEMO, 'vite.config.ts'), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
}, 60_000)

afterAll(() => vite?.close())

describe('el proyecto de ejemplo en el workbench', () => {
  it('tiene vistas y componentes, y los clasifica', () => {
    const views = described.filter((f) => f.kind === 'view').map((f) => f.name)
    expect(views).toEqual(expect.arrayContaining(['Home', 'Cart', 'Login']))
    expect(described.filter((f) => f.kind === 'component').map((f) => f.name)).toEqual(expect.arrayContaining(['AppButton', 'ProductCard', 'App']))
  })

  it('ProductCard expone sus variantes como props editables', () => {
    const card = described.find((f) => f.name === 'ProductCard')!
    expect(card.props.map((p) => p.name)).toEqual(['name', 'price', 'badge', 'soldOut'])
    expect(card.props.find((p) => p.name === 'price')).toMatchObject({ kind: 'number', optional: false })
    expect(card.props.find((p) => p.name === 'badge')).toMatchObject({ kind: 'enum', options: ['new', 'sale'], optional: true })
  })

  // Cada fichero del proyecto se tiene que poder abrir suelto en el lienzo
  it.each(described.map((f) => [f.file, f] as const))('%s se renderiza solo, con los valores de ejemplo', async (file, info) => {
    const html = await renderFile(file, sampleProps(info.props))
    expect(html.length).toBeGreaterThan(0)
    expect(html).not.toContain('undefined')
    expect(html).not.toContain('[object Object]')
    expect(html).not.toContain('NaN') // una prop numérica sin valor de ejemplo acababa pintando NaN
  }, 30_000)

  it('el HTML renderizado lleva las anotaciones data-dsb que usa el panel', async () => {
    expect(await renderFile('src/components/AppButton.vue')).toMatch(/data-dsb="src\/components\/AppButton\.vue:\d+:\d+"/)
  })

  it('una vista que usa Pinia se ve con los datos del setup', async () => {
    const html = await renderFile('src/views/Cart.vue')
    expect(html).toContain('Zapatillas Aire')
    expect(html).toContain('Mochila Urbana')
    expect(html).toContain('2 productos')
  })

  it('una vista con datos del catálogo se renderiza entera', async () => {
    const html = await renderFile('src/views/Home.vue')
    expect(html).toContain('Chaqueta Ligera')
    expect(html).toContain('Oferta')
    expect(html).toContain('Agotado')
  })

  it('App usa el router en memoria del setup (los enlaces de la cabecera salen)', async () => {
    const html = await renderFile('src/App.vue')
    expect(html).toContain('href="/carrito"')
    expect(html).toContain('Carrito (2)')
  })

  it('las props de previsualización llegan al componente', async () => {
    const html = await renderFile('src/components/AppButton.vue', { intent: 'danger', size: 'lg' }, 'Borrar')
    expect(html).toContain('bg-danger')
    expect(html).toContain('h-12')
    expect(html).toContain('Borrar')
  })

  it('un estado guardado (props + slot) se reproduce igual', async () => {
    const html = await renderFile('src/components/AppButton.vue', { loading: true }, 'Entrar')
    expect(html).toContain('disabled')
    expect(html).toContain('opacity-60')
    expect(html).toContain('Entrar')
  })

  it('ProductCard con una prop opcional distinta cambia lo que pinta', async () => {
    const sale = await renderFile('src/components/ProductCard.vue', { name: 'Gorra', price: 10, badge: 'sale' })
    const plain = await renderFile('src/components/ProductCard.vue', { name: 'Gorra', price: 10 })
    expect(sale).toContain('Oferta')
    expect(plain).not.toContain('Oferta')
  })
})
