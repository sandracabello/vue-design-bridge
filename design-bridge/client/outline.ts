/**
 * Lógica del esquema de estructura. Sin Vue y sin acceso a `document`: recibe el
 * elemento raíz y devuelve datos, para poder probarla con un DOM de mentira.
 *
 * El árbol sale del DOM renderizado, a partir de los atributos que añade el plugin:
 *   data-dsb   → el elemento, con su ubicación en su propio .vue
 *   data-dsb-c → la raíz de una instancia de componente, con la ubicación de
 *                `<Componente>` en el .vue del padre
 * Los elementos sin ninguno de los dos (Teleport, librerías…) no salen en el esquema,
 * pero sus hijos sí, colgando del nodo anotado más cercano.
 */

export interface OutlineNode {
  /** Posición en el árbol (`0.2.1`): única aunque el mismo elemento se repita en un v-for */
  path: string
  el: HTMLElement
  tag: string
  /** Ubicación del elemento en su propio .vue */
  loc: string | null
  /** Solo si es la raíz de una instancia: ubicación de `<Componente>` en el padre */
  instanceLoc: string | null
  /** Archivo donde está escrito el elemento */
  file: string | null
  /** Texto propio del elemento, recortado */
  text: string
  children: OutlineNode[]
}

export interface OutlineRow {
  node: OutlineNode
  depth: number
  hasChildren: boolean
  /** Desplegado: solo tiene sentido si tiene hijos */
  open: boolean
}

const LOC = /^(.*):\d+:\d+$/
export const fileOf = (loc: string | null) => (loc ? (LOC.exec(loc)?.[1] ?? null) : null)

function ownText(el: Element): string {
  let text = ''
  for (const n of Array.from(el.childNodes)) if (n.nodeType === 3) text += n.textContent ?? ''
  text = text.replace(/\s+/g, ' ').trim()
  return text.length > 28 ? `${text.slice(0, 27).trimEnd()}…` : text
}

/** Construye el árbol de elementos anotados bajo `root`. `skip` es el panel, que no debe aparecer. */
export function buildOutline(root: Element, skip: Element | null = null): OutlineNode[] {
  const collect = (parent: Element, parentPath: string, out: OutlineNode[]) => {
    for (const child of Array.from(parent.children) as HTMLElement[]) {
      if (child === skip) continue
      const loc = child.dataset?.dsb ?? null
      const instanceLoc = child.dataset?.dsbC ?? null

      // Sin anotar: no sale, pero lo que cuelga de él sí
      if (!loc && !instanceLoc) {
        collect(child, parentPath, out)
        continue
      }

      const path = parentPath ? `${parentPath}.${out.length}` : String(out.length)
      const node: OutlineNode = {
        path,
        el: child,
        tag: child.tagName.toLowerCase(),
        loc,
        instanceLoc,
        file: fileOf(loc ?? instanceLoc),
        text: ownText(child),
        children: [],
      }
      collect(child, path, node.children)
      out.push(node)
    }
  }
  const tree: OutlineNode[] = []
  collect(root, '', tree)
  return tree
}

/**
 * Por defecto todo está desplegado salvo el interior de las instancias de componente
 * (como en Figma): se ve la estructura de la página y no la de cada componente.
 */
export const defaultOpen = (node: OutlineNode) => !node.instanceLoc

/** `overrides` guarda lo que la persona ha plegado (false) o desplegado (true) a mano */
export const isOpen = (node: OutlineNode, overrides: ReadonlyMap<string, boolean>) =>
  overrides.get(node.path) ?? defaultOpen(node)

/** Filas visibles en orden, saltándose lo que cuelga de un nodo plegado */
export function flattenOutline(tree: OutlineNode[], overrides: ReadonlyMap<string, boolean>): OutlineRow[] {
  const rows: OutlineRow[] = []
  const visit = (nodes: OutlineNode[], depth: number) => {
    for (const node of nodes) {
      const hasChildren = node.children.length > 0
      const open = hasChildren && isOpen(node, overrides)
      rows.push({ node, depth, hasChildren, open })
      if (open) visit(node.children, depth + 1)
    }
  }
  visit(tree, 0)
  return rows
}

/** Cadena de nodos desde la raíz hasta el que corresponde a `el`, o null si no está en el árbol */
export function pathTo(tree: OutlineNode[], el: Element | null): OutlineNode[] | null {
  if (!el) return null
  for (const node of tree) {
    if (node.el === el) return [node]
    const inner = pathTo(node.children, el)
    if (inner) return [node, ...inner]
  }
  return null
}

/** Rutas de todos los nodos que tienen hijos (para plegar todo de una vez) */
export function branchPaths(tree: OutlineNode[]): string[] {
  return tree.flatMap((n) => (n.children.length ? [n.path, ...branchPaths(n.children)] : []))
}

/** Ubicaciones de instancia distintas del árbol, para pedirle al servidor sus props */
export function instanceLocs(tree: OutlineNode[]): string[] {
  const out = new Set<string>()
  const visit = (nodes: OutlineNode[]) => {
    for (const n of nodes) {
      if (n.instanceLoc) out.add(n.instanceLoc)
      visit(n.children)
    }
  }
  visit(tree)
  return [...out]
}

export interface Chip {
  text: string
  /** Enlazada a una expresión (`:size="…"`) en lugar de un valor fijo */
  dynamic: boolean
}

const cut = (v: string, max: number) => (v.length > max ? `${v.slice(0, max - 1).trimEnd()}…` : v)

/** Las props escritas en la instancia, como etiquetas cortas. Los valores por defecto no se muestran. */
export function propChips(
  values: Record<string, string | boolean>,
  dynamic: Record<string, string>,
  max = 4,
): { chips: Chip[]; more: number } {
  const all: Chip[] = [
    ...Object.entries(values).map(([k, v]): Chip => ({
      text: v === true ? k : v === false ? `${k}=false` : `${k}="${cut(v, 14)}"`,
      dynamic: false,
    })),
    ...Object.entries(dynamic).map(([k, expr]): Chip => ({ text: `:${k}="${cut(expr, 16)}"`, dynamic: true })),
  ]
  return { chips: all.slice(0, max), more: Math.max(0, all.length - max) }
}
