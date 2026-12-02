<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { api, type SourceInfo } from './api'
import { sel, select, reacquire } from './selection'
import { createCodeEditor, mapLineAfterEdit, markedLines, type CodeEditor } from './codeEditor'
import { clampGeometry, initialGeometry, parseGeometry, parseTheme, type Geometry, type WindowTheme } from './codeWindow'
import { createClassSource } from './tailwindComplete'
import { loadBuilt, twState } from './tailwindIndex'

/**
 * Código del archivo .vue del elemento seleccionado, en una ventana flotante en el centro (con aspecto de
 * editor o terminal, que se arrastra por su barra y se redimensiona). Enseña su rango de líneas
 * resaltado y, tras cada escritura del panel, la línea que ha cambiado. Con «Editar» se puede escribir
 * a mano y guardar (⌘S): el servidor comprueba que el archivo no ha cambiado por otro lado y que sigue
 * siendo legible, Vite recarga la página y la selección se recoloca. El código lo pinta CodeMirror
 * (ver codeEditor.ts).
 */

type TabId = 'element' | 'instance'
const which = ref<TabId>('element')
const source = ref<SourceInfo | null>(null)
const error = ref<string | null>(null)
const editorHost = ref<HTMLElement | null>(null)
const toggleEdit = ref<HTMLElement | null>(null)

// ---------- La ventana: flotante, arrastrable, redimensionable ----------

const STORE = 'dsb-code-window'
const win = ref<HTMLElement | null>(null)

function savedGeometry(): Geometry | null {
  try {
    return parseGeometry(localStorage.getItem(STORE))
  } catch {
    return null // sin almacenamiento (ventana privada…): se centra como la primera vez
  }
}
function saveGeometry() {
  try {
    localStorage.setItem(STORE, JSON.stringify(geo.value))
  } catch {
    /* no pasa nada: la próxima vez aparecerá centrada */
  }
}

const fit = (g: Geometry) => clampGeometry(g, window.innerWidth, window.innerHeight)
const geo = ref<Geometry>(fit(savedGeometry() ?? initialGeometry(window.innerWidth, window.innerHeight)))

/**
 * La geometría se aplica al elemento a mano, solo cuando cambia, y no con un `:style` de la plantilla: Vue
 * vuelve a poner todo el `style` en cada repintado del componente, y pisaría el tamaño que el tirador de
 * redimensionar acaba de poner (CSS `resize` escribe `width` y `height` directamente en el elemento).
 */
watch(
  [geo, win],
  () => {
    const el = win.value
    if (!el) return
    const g = geo.value
    el.style.left = `${g.left}px`
    el.style.top = `${g.top}px`
    el.style.width = `${g.width}px`
    el.style.height = `${g.height}px`
  },
  { flush: 'post', immediate: true },
)

/** Se coge la ventana por la barra de título (no por sus botones): se mueve sin salirse de la pantalla */
function startDrag(e: PointerEvent) {
  if (e.button !== 0 || (e.target as HTMLElement).closest('button, [role="tab"], input, select')) return
  const from = { x: e.clientX, y: e.clientY, g: { ...geo.value } }
  try {
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId) // sigue al puntero aunque salga de la barra
  } catch {
    /* el seguimiento por window de abajo basta */
  }
  const move = (ev: PointerEvent) => {
    geo.value = fit({ ...from.g, left: from.g.left + ev.clientX - from.x, top: from.g.top + ev.clientY - from.y })
  }
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', up)
    saveGeometry()
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', up)
}

/** Doble clic en la barra: vuelve al centro y al tamaño de siempre */
function recenter(e: MouseEvent) {
  if ((e.target as HTMLElement).closest('button, [role="tab"]')) return
  geo.value = fit(initialGeometry(window.innerWidth, window.innerHeight))
  saveGeometry()
}

/** El tirador de la esquina redimensiona por su cuenta (CSS `resize`): se recoge el tamaño nuevo para recordarlo */
let sizeObserver: ResizeObserver | null = null
watch(
  win,
  (el) => {
    sizeObserver?.disconnect()
    sizeObserver = null
    if (!el) return
    sizeObserver = new ResizeObserver(() => {
      const r = el.getBoundingClientRect()
      if (Math.abs(r.width - geo.value.width) < 1 && Math.abs(r.height - geo.value.height) < 1) return
      geo.value = fit({ ...geo.value, width: Math.round(r.width), height: Math.round(r.height) })
      saveGeometry()
    })
    sizeObserver.observe(el)
  },
  { flush: 'post' },
)

/** Si la ventana del navegador se encoge, la del código no se queda fuera */
const onResize = () => (geo.value = fit(geo.value))

// ---------- Tema: oscuro o claro ----------

const THEME_STORE = 'dsb-code-theme'
const theme = ref<WindowTheme>(
  (() => {
    try {
      return parseTheme(localStorage.getItem(THEME_STORE))
    } catch {
      return 'dark' // sin almacenamiento: el de siempre
    }
  })(),
)

/** Cambia el tema de la ventana y del editor sin recrearlo (no se pierde lo escrito) y lo recuerda */
function setTheme(next: WindowTheme) {
  if (next === theme.value) return
  theme.value = next
  editor?.setTheme(next)
  try {
    localStorage.setItem(THEME_STORE, next)
  } catch {
    /* no pasa nada: la próxima vez aparecerá el oscuro */
  }
}

// ---------- Edición ----------

const editing = ref(false)
/** Lo escrito en el editor es distinto de lo que hay en disco */
const dirty = ref(false)
const saving = ref(false)
/** Por qué no se ha guardado. Con `conflict`, el archivo cambió en disco y se puede elegir qué versión se queda. */
const problem = ref<{ text: string; conflict: boolean; hash?: string } | null>(null)
const notice = ref<string | null>(null)
/** El texto con el que se sincronizó el editor por última vez: lo que había en disco */
let loaded = ''

/** Con cambios sin guardar el editor es de quien escribe: ni una selección nueva ni una recarga lo pisan */
const pinned = computed(() => editing.value && dirty.value)

const shortFile = (loc: string | null) => (loc?.split(':')[0] ?? '').split('/').pop() ?? ''

/** Una instancia tiene dos sitios donde mirar: el componente (clases) y el padre (props) */
const tabs = computed(() => {
  const out: { id: TabId; role: string; file: string; loc: string }[] = []
  if (sel.loc) out.push({ id: 'element', role: sel.instanceLoc ? 'Componente' : 'Elemento', file: shortFile(sel.loc), loc: sel.loc })
  if (sel.instanceLoc) out.push({ id: 'instance', role: 'Instancia', file: shortFile(sel.instanceLoc), loc: sel.instanceLoc })
  return out
})
const current = computed(() => tabs.value.find((t) => t.id === which.value) ?? tabs.value[0] ?? null)

// ---------- Carga ----------

let token = 0
async function load() {
  if (pinned.value) return // hay cambios sin guardar: no se cambia de archivo ni se recarga
  const tab = current.value
  if (!sel.code || !tab) {
    source.value = null
    error.value = null
    return
  }
  const mine = ++token
  try {
    const r = await api.source(tab.loc)
    if (mine !== token) return // llegó tarde: ya hay una petición más reciente
    source.value = r
    error.value = null
  } catch (e) {
    if (mine !== token) return
    source.value = null
    error.value = (e as Error).message
  }
}

// Nueva selección: se empieza por el componente
watch(() => [sel.loc, sel.instanceLoc], () => (which.value = 'element'))
watch(() => [current.value?.loc, sel.code, sel.revision], load, { immediate: true })

/**
 * Mientras se escribe, el archivo puede cambiar por otro lado (tu IDE, un `git checkout`). Lo escrito no se
 * toca, pero se avisa en el momento y no al guardar: se mira cuando Vite recarga algo y cuando se vuelve
 * a esta ventana, que es lo que pasa justo después de editar en otro sitio.
 */
let liveNotice = false
async function checkDisk() {
  const s = source.value
  if (!pinned.value || saving.value || !s) return
  try {
    const r = await api.fileHash(s.file)
    // Mientras tanto pudo guardarse, descartarse o cambiar de archivo: entonces ya no toca avisar
    if (!pinned.value || saving.value || source.value !== s) return
    if (!r.ok) {
      problem.value = { text: `${r.reason} Lo que has escrito sigue en el editor: no hay dónde guardarlo.`, conflict: false }
      liveNotice = true
    } else if (r.hash !== s.hash) {
      if (!problem.value || liveNotice) {
        problem.value = {
          text: `${s.file} ha cambiado en el disco mientras lo editabas (otro editor, un git checkout…). Lo que has escrito no se ha tocado: recarga para ver lo nuevo (perderías lo escrito) o guarda de todos modos para quedarte con tu versión.`,
          conflict: true,
          hash: r.hash,
        }
        liveNotice = true
      }
    } else if (liveNotice) {
      problem.value = null // el archivo volvió a ser el mismo que abriste: el aviso ya no vale
      liveNotice = false
    }
  } catch {
    /* sin servidor o fuera de las carpetas editables: nada que avisar */
  }
}

/** Los que esperan a que Vite aplique un cambio en caliente (ver `afterHmr`) */
let hmrWaiters: (() => void)[] = []
function onHot() {
  void load()
  void checkDisk()
  setTimeout(() => hmrWaiters.splice(0).forEach((f) => f()), 30)
}
const onFocus = () => void checkDisk()
/** Una promesa que se cumple cuando Vite ha aplicado el cambio, o al cabo de 1 s si no llega */
function afterHmr() {
  return new Promise<void>((resolve) => {
    hmrWaiters.push(resolve)
    setTimeout(resolve, 1000)
  })
}

onMounted(() => {
  import.meta.hot?.on('vite:afterUpdate', onHot)
  window.addEventListener('focus', onFocus)
  window.addEventListener('resize', onResize)
})
onBeforeUnmount(() => {
  import.meta.hot?.off('vite:afterUpdate', onHot)
  window.removeEventListener('focus', onFocus)
  window.removeEventListener('resize', onResize)
  sizeObserver?.disconnect()
})

// ---------- Editor (CodeMirror) ----------

const changedLine = computed(() => (sel.change && source.value && sel.change.file === source.value.file ? sel.change.line : undefined))
const hasDiff = computed(() => !!sel.change && sel.change.before !== undefined && sel.change.before !== sel.change.after)

let editor: CodeEditor | null = null

function paint() {
  const s = source.value
  if (!editor || !s) return
  if (pinned.value) {
    // Las marcas son de la versión de disco: con el texto cambiado a mano señalarían líneas que ya no son esas
    editor.mark({ selection: null, changed: null })
    return
  }
  loaded = s.code
  editor.show(s.code, markedLines(s, changedLine.value, s.code.split('\n').length))
  dirty.value = false
}

// El contenedor solo existe cuando hay código que enseñar: se crea y se destruye con él
watch(
  editorHost,
  (el) => {
    editor?.destroy()
    editor = el
      ? createCodeEditor(el, {
          onChange: () => (dirty.value = !!editor && editor.getCode() !== loaded),
          onSave: () => void save(),
          onLeave: () => toggleEdit.value?.focus(),
          completion: createClassSource(loadBuilt),
        }, theme.value)
      : null
    editor?.setEditable(editing.value)
    paint()
  },
  { flush: 'post' },
)
watch([source, changedLine], paint, { flush: 'post' })
onBeforeUnmount(() => editor?.destroy())

function toggle() {
  if (dirty.value) return
  editing.value = !editing.value
  liveNotice = false
  problem.value = null
  notice.value = null
  editor?.setEditable(editing.value)
  if (editing.value) {
    void loadBuilt() // las sugerencias de clases se piden ya, para que la primera sea inmediata
    editor?.focus()
  }
}

/** Cerrar el panel de código con cambios sin guardar los perdería: se vuelve a abrir y se avisa */
watch(
  () => sel.code,
  (open) => {
    if (!open && dirty.value) {
      sel.code = true
      notice.value = 'Hay cambios sin guardar: guárdalos (⌘S) o descártalos antes de cerrar el código.'
    }
  },
)

// ---------- Guardar ----------

/**
 * Tras editar, las ubicaciones de la selección (`archivo:línea:columna`) pueden haberse movido. Se
 * recolocan; si la edición tocó sus líneas no se pueden seguir sin adivinar, y se deselecciona.
 */
function remapSelection(file: string, before: string, after: string) {
  let lost = false
  for (const key of ['loc', 'instanceLoc'] as const) {
    const m = /^(.*):(\d+):(\d+)$/.exec(sel[key] ?? '')
    if (!m || m[1] !== file) continue
    const line = mapLineAfterEdit(before, after, Number(m[2]))
    if (line === null) lost = true
    else sel[key] = `${file}:${line}:${m[3]}`
  }
  if (lost) {
    select(null)
    notice.value = 'Guardado. El cambio ha tocado las líneas del elemento seleccionado, así que se ha deseleccionado: vuelve a elegirlo.'
  }
}

async function save(baseHash?: string) {
  const s = source.value
  if (!editor || !s || !editing.value || saving.value || !dirty.value) return
  const code = editor.getCode()
  saving.value = true
  problem.value = null
  liveNotice = false
  notice.value = null
  const hmr = afterHmr() // antes de escribir, para no perder el aviso de Vite si llega enseguida
  try {
    const r = await api.save(s.file, code, baseHash ?? s.hash)
    if (!r.ok) {
      problem.value = { text: r.reason, conflict: !!r.conflict, hash: r.hash }
      return
    }
    sel.change = { file: s.file, label: 'Código editado', line: r.line, before: r.before, after: r.after }
    remapSelection(s.file, loaded, code)
    loaded = code
    dirty.value = false // ya no hay cambios sin guardar: la recarga de abajo puede actualizar el editor
    sel.revision++
    await hmr
    reacquire() // la página se ha recargado: el elemento seleccionado puede ser otro nodo del DOM
    // Si tras recargar ya no hay un elemento en la ubicación recolocada, la selección apuntaría a nada
    if (sel.loc && sel.el?.dataset.dsb !== sel.loc) {
      select(null)
      notice.value = 'Guardado. El elemento seleccionado ya no está donde estaba, así que se ha deseleccionado: vuelve a elegirlo.'
    }
  } catch (e) {
    problem.value = { text: (e as Error).message, conflict: false }
  } finally {
    saving.value = false
  }
}

/** Con un conflicto, quedarse con la versión propia: se guarda tomando como base lo que hay ahora en disco */
const forceSave = () => save(problem.value?.hash)

/** Tirar lo escrito y volver a lo que hay en disco */
async function discard() {
  dirty.value = false
  liveNotice = false
  problem.value = null
  notice.value = null
  await load()
  paint()
}
</script>

<template>
  <!-- Un contenedor que no maqueta nada: el panel lo oculta con v-show, y eso exige una raíz que siempre sea un elemento -->
  <div class="dsb-code-host">
  <section
    v-if="sel.code"
    ref="win"
    class="dsb-code"
    :data-theme="theme"
    role="dialog"
    aria-label="Código"
    aria-modal="false"
  >
    <header class="dsb-code-bar" @pointerdown="startDrag" @dblclick="recenter">
      <span class="dsb-code-dots" aria-hidden="true"><i /><i /><i /></span>
      <span class="dsb-code-title" title="Arrastra para mover la ventana · doble clic para centrarla">
        {{ source?.file ?? 'Código' }}<span v-if="source" class="dsb-code-line">:{{ source.line }}</span>
      </span>

      <div v-if="tabs.length > 1" class="dsb-code-tabs" role="tablist" aria-label="Archivo a mostrar">
        <button
          v-for="t in tabs"
          :key="t.id"
          class="dsb-code-tab"
          role="tab"
          :aria-selected="current?.id === t.id"
          :disabled="pinned && current?.id !== t.id"
          :title="`${t.role} · ${t.loc}`"
          @click="which = t.id"
        >
          <span class="dsb-muted">{{ t.role }}</span> {{ t.file }}
        </button>
      </div>

      <div v-if="source" class="dsb-code-actions">
        <span v-if="dirty" class="dsb-code-dirty" role="status">● sin guardar</span>
        <template v-if="editing">
          <button class="dsb-code-btn" :disabled="!dirty || saving" title="Descartar lo escrito y volver a lo que hay en disco" @click="discard">Descartar</button>
          <button class="dsb-code-btn dsb-code-btn--primary" :disabled="!dirty || saving" title="Guardar en el archivo (⌘S)" @click="save()">
            {{ saving ? 'Guardando…' : 'Guardar ⌘S' }}
          </button>
        </template>
        <button
          ref="toggleEdit"
          class="dsb-code-btn"
          :aria-pressed="editing"
          :disabled="dirty"
          :title="dirty ? 'Guarda o descarta primero' : editing ? 'Volver al visor de solo lectura' : 'Editar el código a mano'"
          @click="toggle"
        >{{ editing ? 'Dejar de editar' : '✎ Editar' }}</button>
      </div>

      <div class="dsb-code-theme" role="group" aria-label="Tema de la ventana">
        <button :aria-pressed="theme === 'light'" aria-label="Tema claro" title="Tema claro" @click="setTheme('light')">☀</button>
        <button :aria-pressed="theme === 'dark'" aria-label="Tema oscuro" title="Tema oscuro" @click="setTheme('dark')">☾</button>
      </div>

      <button class="dsb-code-close" aria-label="Cerrar el código" title="Cerrar (C)" @click="sel.code = false">✕</button>
    </header>

    <div id="dsb-code-body" class="dsb-code-body">
      <p v-if="notice" class="dsb-code-note" role="status">{{ notice }}</p>
      <p v-if="editing && twState.unavailable" class="dsb-code-note" role="status">Sin autocompletado de clases: {{ twState.unavailable }}</p>
      <p v-if="!current" class="dsb-code-empty">Selecciona un elemento para ver su código.</p>
      <p v-else-if="error" class="dsb-code-empty" role="alert">{{ error }}</p>

      <template v-else-if="source">
        <div v-if="problem" class="dsb-code-problem" role="alert">
          <span>{{ problem.text }}</span>
          <span v-if="problem.conflict" class="dsb-code-problem__actions">
            <button class="dsb-code-btn" @click="discard">Recargar del disco</button>
            <button class="dsb-code-btn" @click="forceSave">Guardar de todos modos</button>
          </span>
        </div>

        <!-- Mientras se edita a mano, lo último que escribió el panel sobra y le quita sitio al editor -->
        <div v-if="sel.change && !editing" class="dsb-code-change">
          <span>
            <b>Último cambio</b> · {{ sel.change.label }}
            <span class="dsb-muted"> · {{ sel.change.file }}<template v-if="sel.change.line">:{{ sel.change.line }}</template></span>
          </span>
          <pre v-if="hasDiff" class="dsb-diff"><span class="dsb-del">- {{ sel.change.before }}</span>
<span class="dsb-add">+ {{ sel.change.after }}</span></pre>
        </div>

        <p v-if="!source.found && !editing" class="dsb-code-warn">
          El archivo ha cambiado y ya no encuentro el elemento en esa posición. Vuelve a seleccionarlo.
        </p>

        <div ref="editorHost" class="dsb-code-editor" />
      </template>
    </div>
  </section>
  </div>
</template>
