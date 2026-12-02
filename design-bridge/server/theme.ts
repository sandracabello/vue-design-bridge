import type { Tokens } from '../shared/classes'

const DEFAULT_WEIGHTS = ['light', 'normal', 'medium', 'semibold', 'bold']
const DEFAULT_SPACING = ['0', '0.5', '1', '1.5', '2', '3', '4', '5', '6', '8', '10', '12', '16']

/** Lee los tokens del bloque @theme del CSS de Tailwind v4 */
export function readTokens(css: string, spacing: string[] = DEFAULT_SPACING): Tokens & { colorValues: Record<string, string> } {
  const themeBlocks = [...css.matchAll(/@theme[^{]*\{([\s\S]*?)\n\}/g)].map((m) => m[1]).join('\n')
  const vars = [...themeBlocks.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)].map((m) => ({ name: m[1], value: m[2].trim() }))

  const pick = (prefix: string) =>
    vars
      .filter((v) => v.name.startsWith(prefix) && !v.name.includes('--') && v.value !== 'initial')
      .map((v) => ({ key: v.name.slice(prefix.length), value: v.value }))
      .filter((v) => v.key && !v.key.includes('*'))

  const colors = pick('color-')
  const weights = pick('font-weight-').map((v) => v.key)

  return {
    colors: colors.map((c) => c.key),
    colorValues: Object.fromEntries(colors.map((c) => [c.key, c.value])),
    radius: pick('radius-').map((v) => v.key),
    textSizes: pick('text-').map((v) => v.key),
    fontWeights: weights.length ? weights : DEFAULT_WEIGHTS,
    spacing,
  }
}
