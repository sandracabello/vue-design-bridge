// Compila el plugin a JavaScript en `design-bridge/dist/`, para poder instalarlo como paquete.
// Vite no compila TypeScript que venga de node_modules, así que el servidor tiene que ir ya en JS.
// El cliente del workbench (.vue y .ts) no se compila aquí: lo sirve y compila Vite con rutas /@fs/.
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const dist = `${root}design-bridge/dist`

rmSync(dist, { recursive: true, force: true })

// `design-bridge/dist/index.js` vive al mismo nivel que `server/`, así que las rutas relativas del
// plugin (`../client/…`, `../skill/SKILL.md`) apuntan al mismo sitio que en el código fuente.
await build({
  entryPoints: [`${root}design-bridge/server/plugin.ts`],
  outfile: `${dist}/index.js`,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  external: ['vite', 'vue', 'vue/compiler-sfc', 'magic-string'],
  logLevel: 'warning',
})

// Tipos: se generan del propio código para que no se desincronicen de las opciones del plugin.
execFileSync(
  process.execPath,
  [
    `${root}node_modules/typescript/bin/tsc`,
    `${root}design-bridge/server/plugin.ts`,
    '--declaration', '--emitDeclarationOnly', '--outDir', `${dist}/types`,
    '--target', 'es2022', '--module', 'esnext', '--moduleResolution', 'bundler',
    '--skipLibCheck', '--types', 'node',
  ],
  { stdio: 'inherit', cwd: root },
)
writeFileSync(`${dist}/index.d.ts`, "export { default } from './types/server/plugin'\nexport type { DesignBridgeOptions } from './types/server/plugin'\n")

console.log('Plugin compilado en design-bridge/dist')
