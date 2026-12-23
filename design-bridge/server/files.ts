import path from 'node:path'
import { extractProps, type PropDef } from './props'
import type { TypeResolver } from './types'

export type FileKind = 'component' | 'view'

export interface FileInfo {
  /** Ruta relativa a la raíz del proyecto: `src/components/AppButton.vue` */
  file: string
  /** Nombre sin extensión: `AppButton` */
  name: string
  /** Carpeta que lo contiene: `src/components` */
  folder: string
  kind: FileKind
  /** Variantes y props declaradas con `defineProps<{…}>()` */
  props: PropDef[]
  /** Solo si el archivo no se ha podido analizar: el motivo. El listado no se interrumpe por esto. */
  error?: string
}

/** Un fichero tal como lo ve el workbench: además lleva la URL con la que Vite lo sirve */
export interface WorkbenchFile extends FileInfo {
  url: string
}

/** Carpetas cuyo contenido se considera una vista completa y no un componente suelto */
export const DEFAULT_VIEW_DIRS = ['views', 'pages']

/** Es una vista si alguna de sus carpetas se llama como una de `viewDirs` (sin distinguir mayúsculas) */
export function classifyFile(file: string, viewDirs: string[] = DEFAULT_VIEW_DIRS): FileKind {
  const folders = file.split('/').slice(0, -1).map((d) => d.toLowerCase())
  const views = viewDirs.map((d) => d.toLowerCase().replace(/^\/+|\/+$/g, ''))
  return views.some((v) => folders.includes(v)) ? 'view' : 'component'
}

/** Describe una lista de .vue (ruta + contenido): tipo, nombre y props. Ordenada por carpeta y nombre. */
export function describeFiles(
  files: { file: string; source: string }[],
  viewDirs: string[] = DEFAULT_VIEW_DIRS,
  /** Para leer los tipos de las props que están en otros ficheros: la raíz del proyecto y cómo seguir los imports */
  types?: { root: string; resolver: TypeResolver },
): FileInfo[] {
  return files
    .map(({ file, source }): FileInfo => {
      const slash = file.lastIndexOf('/')
      let props: PropDef[] = []
      let error: string | undefined
      try {
        props = extractProps(source, types && { file: path.resolve(types.root, file), resolver: types.resolver })
      } catch (e) {
        error = (e as Error).message
      }
      return {
        file,
        name: file.slice(slash + 1).replace(/\.vue$/, ''),
        folder: slash < 0 ? '' : file.slice(0, slash),
        kind: classifyFile(file, viewDirs),
        props,
        ...(error ? { error } : {}),
      }
    })
    .sort((a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name))
}
