/**
 * Dónde está una línea de un archivo después de cambiarlo. Se compara solo el principio y el final: lo que
 * queda antes de la primera línea distinta no se mueve, y lo que queda después de la última se desplaza lo
 * que haya cambiado el número de líneas. Lo que cae en medio (lo editado) solo se puede seguir si el cambio
 * no alteró el número de líneas: entonces cada línea sigue en su sitio, aunque su contenido sea otro (quien
 * llama comprueba que el elemento sigue ahí). Si lo editado ganó o perdió líneas, no se puede seguir sin adivinar.
 *
 * Es un dato pequeño (cuatro números), así que el servidor lo puede mandar en lugar de los dos textos.
 */
export interface LineDiff {
  /** Líneas iguales al principio */
  prefix: number
  /** Líneas iguales al final */
  suffix: number
  oldCount: number
  newCount: number
}

export function diffLines(before: string, after: string): LineDiff {
  const a = before.split('\n')
  const b = after.split('\n')
  const max = Math.min(a.length, b.length)
  let prefix = 0
  while (prefix < max && a[prefix] === b[prefix]) prefix++
  let suffix = 0
  while (suffix < max - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++
  return { prefix, suffix, oldCount: a.length, newCount: b.length }
}

/** La línea (1-based) del archivo nuevo que era `line` en el viejo, o null si no se puede saber */
export function mapLine(d: LineDiff, line: number): number | null {
  if (line <= d.prefix) return line
  if (line > d.oldCount - d.suffix) return line + (d.newCount - d.oldCount)
  return d.oldCount === d.newCount ? line : null
}
