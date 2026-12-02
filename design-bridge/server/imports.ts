import path from 'node:path'

/**
 * Resolver el `import X from '…/X.vue'` de una instancia, para leer las props del componente.
 * Los proyectos por features usan casi siempre alias (`@/features/cart/…`), no rutas relativas.
 */

/** La forma de los alias de Vite (`resolve.alias` ya resuelto) */
export interface Alias {
  find: string | RegExp
  replacement: string
}

/**
 * Aplica los alias de Vite a un specifier. Devuelve la ruta absoluta resultante, o null si ningún
 * alias coincide. Igual que Vite: un alias de texto vale para el nombre exacto o para lo que
 * cuelga de él (`@` → `@/x`, pero no `@otra`), y uno con expresión regular se aplica con `replace`.
 */
export function applyAlias(spec: string, aliases: Alias[], baseDir: string): string | null {
  for (const { find, replacement } of aliases) {
    let out: string | null = null
    if (typeof find === 'string') {
      if (spec === find || spec.startsWith(find.endsWith('/') ? find : `${find}/`)) out = replacement + spec.slice(find.length)
    } else if (find.test(spec)) {
      out = spec.replace(find, replacement)
    }
    if (out !== null) return path.resolve(baseDir, out)
  }
  return null
}
