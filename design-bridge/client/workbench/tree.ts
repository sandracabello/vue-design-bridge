import type { FileKind, WorkbenchFile } from '../../server/files'

export interface FolderGroup {
  /** Carpeta completa */
  folder: string
  /** Lo que se enseña: la carpeta sin el tramo que comparten todos los ficheros */
  label: string
  files: WorkbenchFile[]
}

export interface Section {
  kind: FileKind
  title: string
  groups: FolderGroup[]
  count: number
}

const TITLES: Record<FileKind, string> = { view: 'Vistas', component: 'Componentes' }

/** Tramo de carpetas que comparten todos los ficheros: `src` en un proyecto típico */
export function commonFolder(files: { folder: string }[]): string {
  if (files.length === 0) return ''
  const split = files.map((f) => (f.folder ? f.folder.split('/') : []))
  const first = split[0]
  let n = 0
  while (n < first.length && split.every((s) => s[n] === first[n])) n++
  return first.slice(0, n).join('/')
}

/** Texto de la carpeta sin el tramo común. Si no queda nada, se enseña el último tramo del común. */
function labelFor(folder: string, common: string): string {
  const rest = common && folder.startsWith(common) ? folder.slice(common.length).replace(/^\//, '') : folder
  return rest || common.split('/').pop() || '/'
}

/**
 * Agrupa los ficheros para el árbol: primero las vistas y luego los componentes, y dentro de
 * cada una por carpeta. `query` filtra por nombre o ruta sin distinguir mayúsculas. Las
 * secciones y carpetas que se quedan vacías no aparecen. Respeta el orden recibido.
 */
export function groupFiles(files: WorkbenchFile[], query = ''): Section[] {
  const q = query.trim().toLowerCase()
  const common = commonFolder(files)
  const shown = q ? files.filter((f) => f.name.toLowerCase().includes(q) || f.file.toLowerCase().includes(q)) : files

  return (['view', 'component'] as const)
    .map((kind): Section => {
      const groups: FolderGroup[] = []
      for (const f of shown.filter((x) => x.kind === kind)) {
        let g = groups.find((x) => x.folder === f.folder)
        if (!g) groups.push((g = { folder: f.folder, label: labelFor(f.folder, common), files: [] }))
        g.files.push(f)
      }
      return { kind, title: TITLES[kind], groups, count: groups.reduce((n, g) => n + g.files.length, 0) }
    })
    .filter((s) => s.count > 0)
}
