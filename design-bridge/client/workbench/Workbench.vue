<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { api } from '../api'
import type { WorkbenchFile } from '../../server/files'
import type { DesignState } from '../../server/states'
import type { PropDef } from '../../server/props'
import { groupFiles } from './tree'
import { INSPECTOR_INSET, INSPECTOR_WIDTH, PRESETS, RAIL_WIDTH, SIDEBAR_WIDTH, fitFrame, isPresetId, type PresetId } from './layout'
import { sampleProps, type PropValue, type PropValues } from './samples'
import { cloneSample, parseJsonProp, savableProps } from './json'
import { filesOnScreen, normalizePath, type OnScreen } from './onscreen'
import VariantGrid from './VariantGrid.vue'
import PropsMatrix from './PropsMatrix.vue'
import StateMessage from './StateMessage.vue'
import { autoVariants, stateVariants } from './variants'
import { matrixAxes, pickAxes } from './matrix'
import '@fontsource-variable/manrope'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import './workbench.css'
import { fileHash, liveHash, readHash } from './hash'
import type { Fixtures, RecordedMessage } from '../../shared/http'

// ---------- Ficheros ----------

const files = ref<WorkbenchFile[]>([])
const loading = ref(true)
const loadError = ref('')
const query = ref('')
const current = ref<WorkbenchFile | null>(null)

const sections = computed(() => groupFiles(files.value, query.value))
const shownCount = computed(() => sections.value.reduce((n, s) => n + s.count, 0))

/** El fichero abierto vive en la URL (`#file=…`): recargar la página no lo pierde y se puede compartir */
const fromHash = () => readHash(location.hash).file

/** Abre un fichero con los valores de ejemplo de sus props */
function select(f: WorkbenchFile) {
  current.value = f
  stateName.value = ''
  naming.value = false
  stateError.value = ''
  resetValues()
}

function open(f: WorkbenchFile) {
  select(f)
  writeHash()
}

// ---------- Props de previsualización y estados guardados ----------
// Son datos de prueba del lienzo: no se escriben en ningún .vue. Lo que el panel escribe en el
// código son las props de una instancia y las clases de un elemento.

const values = ref<PropValues>({})
const slotText = ref('')
const allStates = ref<Record<string, DesignState[]>>({})
const stateName = ref('')
const naming = ref(false)
const draftName = ref('')
const stateError = ref('')

/** Un objeto o una lista, tal como se enseña: JSON con sangría */
const jsonText = (v: unknown) => JSON.stringify(v, null, 2)
/** Lo que se está escribiendo en cada campo JSON (puede no ser válido todavía) y por qué no lo es */
const jsonDrafts = ref<Record<string, string>>({})
const jsonErrors = ref<Record<string, string>>({})

const controls = computed(() => (current.value?.props ?? []).filter((p) => p.kind !== 'unknown'))
const fileStates = computed(() => (current.value ? allStates.value[current.value.file] ?? [] : []))

function resetValues() {
  values.value = sampleProps(current.value?.props ?? [])
  slotText.value = ''
  clearJsonDrafts()
}

function clearJsonDrafts() {
  jsonDrafts.value = {}
  jsonErrors.value = {}
}

/** Un número escrito a medias (vacío, «-», «1e») no es un valor: la prop queda sin valor en vez de llegar como NaN */
function setNumber(name: string, input: HTMLInputElement) {
  setValue(name, input.value !== '' && Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : undefined)
}

/** Una prop sin valor (`undefined`) deja que decida el componente */
function setValue(name: string, v: PropValue | undefined) {
  const next = { ...values.value }
  if (v === undefined || v === '') delete next[name]
  else next[name] = v
  values.value = next
}

/**
 * El JSON de un objeto o una lista, mientras se escribe. Si es válido, el lienzo lo recibe al momento; si no,
 * se conserva el último valor bueno y se dice por qué.
 */
function editJson(p: PropDef, text: string) {
  jsonDrafts.value = { ...jsonDrafts.value, [p.name]: text }
  const r = parseJsonProp(text, p.kind as 'object' | 'array')
  if (!r.ok) {
    jsonErrors.value = { ...jsonErrors.value, [p.name]: r.reason }
    return
  }
  const { [p.name]: _gone, ...rest } = jsonErrors.value
  jsonErrors.value = rest
  setValue(p.name, r.value)
}

/** Vuelve al ejemplo del tipo (y, si la prop era opcional y no tenía valor, la activa con él) */
function resetJson(p: PropDef) {
  dropJsonDraft(p.name)
  setValue(p.name, cloneSample(p))
}

/** Una prop opcional vuelve a quedar sin valor: lo decide el componente */
function removeJson(p: PropDef) {
  dropJsonDraft(p.name)
  setValue(p.name, undefined)
}

function dropJsonDraft(name: string) {
  const { [name]: _d, ...drafts } = jsonDrafts.value
  const { [name]: _e, ...errors } = jsonErrors.value
  jsonDrafts.value = drafts
  jsonErrors.value = errors
}

function applyState() {
  const s = fileStates.value.find((x) => x.name === stateName.value)
  if (!s) return resetValues()
  // Un estado guarda lo que cambiaste: lo demás (los modelos sin tocar) se completa con el ejemplo del tipo
  values.value = { ...sampleProps(current.value?.props ?? []), ...s.props }
  slotText.value = s.slot ?? ''
  clearJsonDrafts()
}

function startNaming() {
  draftName.value = ''
  stateError.value = ''
  naming.value = true
}

async function saveState() {
  const f = current.value
  const name = draftName.value.trim()
  if (!f || !name) return
  const r = await api.saveState(f.file, { name, props: savableProps(values.value, current.value?.props ?? []), ...(slotText.value ? { slot: slotText.value } : {}) })
  if (!r.ok) {
    stateError.value = r.reason
    return
  }
  allStates.value = { ...allStates.value, [f.file]: r.states }
  stateName.value = name
  naming.value = false
}

async function removeState() {
  const f = current.value
  if (!f || !stateName.value) return
  const r = await api.deleteState(f.file, stateName.value)
  if (!r.ok) {
    stateError.value = r.reason
    return
  }
  allStates.value = { ...allStates.value, [f.file]: r.states }
  stateName.value = ''
  resetValues()
}

/** El iframe recibe las props y el slot cada vez que cambian, y al terminar de cargar */
function sendProps() {
  frame.value?.contentWindow?.postMessage({ type: 'dsb:props', props: { ...values.value }, slot: slotText.value }, location.origin)
}
watch([values, slotText], sendProps, { deep: true })

/** Abrir un fichero del árbol: si se estaba en vivo, se pasa al modo ficheros para verlo suelto */
function openFile(f: WorkbenchFile) {
  if (mode.value === 'live') setMode('files')
  open(f)
}

// ---------- Modo en vivo: la app real, con su sesión y sus datos ----------
// El lienzo abre la app a través del proxy del plugin (o la que sirve Vite, en una SPA). Se
// navega como un usuario; qué ficheros .vue hay en pantalla sale del propio DOM.

type Mode = 'files' | 'live'
const mode = ref<Mode>(readHash(location.hash).live !== null ? 'live' : 'files')
/** Lo que carga el iframe: solo cambia al navegar desde aquí, no cuando la app navega por dentro */
const liveSrc = ref(readHash(location.hash).live || '/')
/** Dónde está la app ahora mismo (la barra de direcciones la sigue) */
const livePath = ref(liveSrc.value)
const liveInput = ref(liveSrc.value)
const liveError = ref('')
const appUrl = ref<string | null>(null)
const onScreen = ref<OnScreen[]>([])
/** Respuestas HTTP que la app ha recibido desde que se abrió, y las que ya hay guardadas */
const recorded = shallowRef<Fixtures>({})
const recordedCount = computed(() => Object.keys(recorded.value).length)
const savedCount = ref(0)
const recordMsg = ref('')

const showFrame = computed(() => mode.value === 'live' || !!current.value)

function writeHash() {
  history.replaceState(null, '', mode.value === 'live' ? liveHash(livePath.value) : current.value ? fileHash(current.value.file) : location.pathname + location.search)
}

function setMode(m: Mode) {
  if (mode.value === m) return
  mode.value = m
  onScreen.value = []
  recordMsg.value = ''
  writeHash()
}

function go() {
  const p = normalizePath(liveInput.value, location.origin)
  if (p === null) {
    liveError.value = 'Solo se pueden abrir páginas de este mismo servidor (empieza por /).'
    return
  }
  liveError.value = ''
  liveInput.value = p
  if (p === liveSrc.value) return reload()
  liveSrc.value = p
  livePath.value = p
  writeHash()
}

const back = () => frame.value?.contentWindow?.history.back()
const forward = () => frame.value?.contentWindow?.history.forward()

/** La app puede navegar por dentro (clics, router): la barra de direcciones sigue su ruta real */
let poll: number | undefined
function syncLocation() {
  if (mode.value !== 'live') return
  try {
    const w = frame.value?.contentWindow
    if (!w || w.location.href === 'about:blank') return
    const p = w.location.pathname + w.location.search
    if (p === livePath.value) return
    livePath.value = p
    if (document.activeElement?.id !== 'dsb-live-url') liveInput.value = p
    writeHash()
  } catch {
    /* mientras el iframe cambia de documento no se puede leer: se prueba en el siguiente ciclo */
  }
}

/** Qué .vue pintan algo en la página, vigilando los cambios del DOM */
let docObserver: MutationObserver | undefined
let scanTimer: number | undefined
function scan() {
  const doc = frame.value?.contentDocument
  onScreen.value = doc ? filesOnScreen(doc) : []
}
function watchDocument(doc: Document) {
  docObserver?.disconnect()
  docObserver = new MutationObserver(() => {
    window.clearTimeout(scanTimer)
    scanTimer = window.setTimeout(scan, 300)
  })
  if (doc.body) docObserver.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-dsb'] })
  scan()
}

/** Un fichero de la lista «en pantalla» se abre suelto en el lienzo, para trabajar en él aislado */
function openFromScreen(file: string) {
  const f = files.value.find((x) => x.file === file)
  if (!f) return
  setMode('files')
  open(f)
}
const known = (file: string) => files.value.some((f) => f.file === file)

function onMessage(e: MessageEvent) {
  if (e.origin !== location.origin || e.source !== frame.value?.contentWindow) return
  const d = e.data as RecordedMessage | undefined
  if (d?.type !== 'dsb:http') return
  recorded.value = { ...recorded.value, [d.key]: d.fixture }
}

async function saveRecording() {
  const r = await api.saveFixtures(recorded.value)
  if (!r.ok) {
    recordMsg.value = r.reason
    return
  }
  savedCount.value = r.count
  recorded.value = {}
  recordMsg.value = `Guardadas. Ahora hay ${r.count} respuestas grabadas; se reproducen al abrir un componente suelto.`
}

async function discardSaved() {
  const r = await api.clearFixtures()
  if (!r.ok) {
    recordMsg.value = r.reason
    return
  }
  savedCount.value = 0
  recordMsg.value = 'Grabaciones guardadas descartadas.'
}

// ---------- Tema de la interfaz ----------
// Solo cambia la interfaz del workbench: los previews (iframes) son la app del proyecto y no se tocan.

type ThemeChoice = 'system' | 'light' | 'dark'
const THEME_ORDER: ThemeChoice[] = ['system', 'light', 'dark']
const THEME_LABELS: Record<ThemeChoice, string> = { system: 'Sistema', light: 'Claro', dark: 'Oscuro' }
const THEME_KEY = 'dsb:theme'

function readTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(THEME_KEY)
    if (v === 'system' || v === 'light' || v === 'dark') return v
  } catch {
    /* sin almacenamiento: se sigue al sistema */
  }
  return 'system'
}
const themeChoice = ref<ThemeChoice>(readTheme())
const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null
const systemDark = ref(!!media?.matches)
const onSystemTheme = (e: MediaQueryListEvent) => {
  systemDark.value = e.matches
}
media?.addEventListener('change', onSystemTheme)
const theme = computed<'light' | 'dark'>(() => (themeChoice.value === 'system' ? (systemDark.value ? 'dark' : 'light') : themeChoice.value))

function cycleTheme() {
  themeChoice.value = THEME_ORDER[(THEME_ORDER.indexOf(themeChoice.value) + 1) % THEME_ORDER.length]
  try {
    localStorage.setItem(THEME_KEY, themeChoice.value)
  } catch {
    /* no pasa nada: la elección solo dura esta sesión */
  }
}

// ---------- Skill para el agente (se ofrece para descargar) ----------

const skillOpen = ref(false)

// ---------- Ancho del lienzo ----------

const PRESET_KEY = 'dsb:preset'
function readPreset(): PresetId {
  try {
    const v = localStorage.getItem(PRESET_KEY)
    if (isPresetId(v)) return v
  } catch {
    /* sin almacenamiento: se usa el valor por defecto */
  }
  return 'fluid'
}
const presetId = ref<PresetId>(readPreset())
const preset = computed(() => PRESETS.find((p) => p.id === presetId.value)!)

function choosePreset(id: PresetId) {
  presetId.value = id
  try {
    localStorage.setItem(PRESET_KEY, id)
  } catch {
    /* no pasa nada: la elección solo dura esta sesión */
  }
}

// ---------- Disposición: un componente o todas sus variantes ----------

type Arrangement = 'single' | 'grid' | 'matrix'
const ARRANGEMENTS: { id: Arrangement; label: string }[] = [
  { id: 'single', label: 'Individual' },
  { id: 'grid', label: 'Rejilla' },
  { id: 'matrix', label: 'Matriz' },
]
const ARRANGEMENT_KEY = 'dsb:arrangement'
function readArrangement(): Arrangement {
  try {
    const v = localStorage.getItem(ARRANGEMENT_KEY)
    if (v === 'single' || v === 'grid' || v === 'matrix') return v
  } catch {
    /* sin almacenamiento: se usa el valor por defecto */
  }
  return 'single'
}
const arrangement = ref<Arrangement>(readArrangement())

function chooseArrangement(a: Arrangement) {
  arrangement.value = a
  try {
    localStorage.setItem(ARRANGEMENT_KEY, a)
  } catch {
    /* no pasa nada: la elección solo dura esta sesión */
  }
}

// Matriz de props: dos ejes (filas y columnas) elegidos entre las props con valores finitos
const axes = computed(() => matrixAxes(current.value?.props ?? []))
const rowsName = ref('')
const colsName = ref('')
const pair = computed(() => pickAxes(axes.value, { rows: rowsName.value, cols: colsName.value }))

/** Si el componente no tiene dos ejes, la matriz no existe: se ve como «Individual» */
const arrangements = computed(() => ARRANGEMENTS.filter((a) => a.id !== 'matrix' || axes.value.length >= 2))
const shownArrangement = computed<Arrangement>(() => (arrangement.value === 'matrix' && !pair.value ? 'single' : arrangement.value))

/** Cambiar de fichero o intercambiar ejes: las elecciones de otro componente no valen en este */
watch(current, () => {
  rowsName.value = ''
  colsName.value = ''
})

/** Con los dos ejes ya resueltos, intercambia filas y columnas */
function swapAxes() {
  if (!pair.value) return
  rowsName.value = pair.value.cols.name
  colsName.value = pair.value.rows.name
}

/** La rejilla y la matriz solo existen con un componente abierto en el modo ficheros */
const gridOn = computed(() => mode.value === 'files' && shownArrangement.value === 'grid' && !!current.value)
const matrixOn = computed(() => mode.value === 'files' && shownArrangement.value === 'matrix' && !!current.value)
/** Cualquier disposición que sustituye al iframe individual */
const multi = computed(() => gridOn.value || matrixOn.value)
/** Primero las automáticas (de las props) y después las manuales (los estados guardados) */
const variants = computed(() => [...autoVariants(current.value?.props ?? []), ...stateVariants(fileStates.value, current.value?.props ?? [])])
/** Sirve para volver a montar la rejilla entera al pulsar «Recargar» */
const gridKey = ref(0)

/** El inspector (props, estados, ejes, grabación) solo existe cuando hay algo que ajustar: en la rejilla no */
const inspectorOn = computed(() => mode.value === 'live' || (mode.value === 'files' && !!current.value && !gridOn.value))
/** El lienzo deja libre la barra de iconos, el árbol y, si está, el inspector */
const mainStyle = computed(() => ({
  paddingLeft: `${RAIL_WIDTH + SIDEBAR_WIDTH}px`,
  paddingRight: inspectorOn.value ? `${INSPECTOR_WIDTH + INSPECTOR_INSET * 2}px` : '0px',
}))

// ---------- Lienzo ----------

const stage = ref<HTMLElement | null>(null)
const frame = ref<HTMLIFrameElement | null>(null)
const avail = ref({ width: 0, height: 0 })
const fit = computed(() => fitFrame(avail.value, preset.value))

const src = computed(() => {
  if (mode.value === 'live') return liveSrc.value
  const f = current.value
  return f ? `/__design-bridge/render?file=${encodeURIComponent(f.file)}&module=${encodeURIComponent(f.url)}` : ''
})

/** Cada vez que el iframe carga un documento (otro fichero, o una recarga completa) se le envían las props o se vigila */
function onLoad() {
  const doc = frame.value?.contentDocument
  if (!doc) return
  if (mode.value === 'live') {
    watchDocument(doc)
    syncLocation()
  } else sendProps()
}

function reload() {
  if (multi.value) {
    gridKey.value++
    return
  }
  frame.value?.contentWindow?.location.reload()
}

let observer: ResizeObserver | undefined

/** Lee los ficheros y los estados guardados. Sirve para la carga inicial y para «Reintentar». */
async function loadAll() {
  loading.value = true
  loadError.value = ''
  try {
    const [list, saved] = await Promise.all([api.files(), api.states().catch(() => ({ states: {} }))])
    files.value = list.files
    allStates.value = saved.states
    const wanted = fromHash()
    const match = wanted && files.value.find((f) => f.file === wanted)
    if (match && !current.value) select(match)
  } catch (e) {
    loadError.value = (e as Error).message
  } finally {
    loading.value = false
  }
}

// ---------- Buscador: `/` o ⌘K lo enfocan, Esc lo limpia ----------

const searchInput = ref<HTMLInputElement | null>(null)

/** No se roba el foco ni la tecla si ya se está escribiendo en algún campo */
function typingInField(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
}
function onShortcut(e: KeyboardEvent) {
  if (e.key === 'Escape' && skillOpen.value) {
    skillOpen.value = false
    return
  }
  const cmdK = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k'
  if (!cmdK && (e.key !== '/' || typingInField(e) || e.metaKey || e.ctrlKey || e.altKey)) return
  e.preventDefault()
  searchInput.value?.focus()
  searchInput.value?.select()
}
function onSearchEscape() {
  if (query.value) query.value = ''
  else searchInput.value?.blur()
}

onMounted(async () => {
  window.addEventListener('keydown', onShortcut)

  observer = new ResizeObserver(([entry]) => {
    avail.value = { width: Math.floor(entry.contentRect.width), height: Math.floor(entry.contentRect.height) }
  })
  if (stage.value) observer.observe(stage.value)
  window.addEventListener('message', onMessage)
  poll = window.setInterval(syncLocation, 400)
  void api.config().then((c) => (appUrl.value = c.app)).catch(() => {})
  void api.fixtures().then((r) => (savedCount.value = Object.keys(r.fixtures).length)).catch(() => {})

  await loadAll()
})

onBeforeUnmount(() => {
  observer?.disconnect()
  docObserver?.disconnect()
  window.clearInterval(poll)
  window.clearTimeout(scanTimer)
  window.removeEventListener('message', onMessage)
  window.removeEventListener('keydown', onShortcut)
  media?.removeEventListener('change', onSystemTheme)
})
</script>

<template>
  <div class="wb" :data-theme="theme">
    <div class="wb-rail" role="toolbar" aria-label="Herramientas" aria-orientation="vertical">
      <div class="wb-rail__group">
        <button type="button" class="wb-rail__btn" :aria-pressed="mode === 'files'" title="Ficheros" @click="setMode('files')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
          <span class="wb-sr">Ficheros</span>
        </button>
        <button type="button" class="wb-rail__btn" :aria-pressed="mode === 'live'" title="App en vivo" @click="setMode('live')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></svg>
          <span class="wb-sr">App en vivo</span>
        </button>
      </div>
      <div class="wb-rail__group">
        <button type="button" class="wb-rail__btn" :title="`Tema: ${THEME_LABELS[themeChoice]}. Pulsa para cambiar.`" @click="cycleTheme">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 1 0 18z" class="wb-rail__fill" /></svg>
          <span class="wb-sr">Tema: {{ THEME_LABELS[themeChoice] }}. Pulsa para cambiar.</span>
        </button>
        <button type="button" class="wb-rail__btn" title="Skill para tu agente" aria-haspopup="dialog" :aria-expanded="skillOpen" aria-controls="wb-skill" @click="skillOpen = !skillOpen">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14" /></svg>
          <span class="wb-sr">Skill para tu agente</span>
        </button>
      </div>
    </div>

    <template v-if="skillOpen">
      <div class="wb-pop__scrim" aria-hidden="true" @click="skillOpen = false" />
      <section id="wb-skill" class="wb-pop" role="dialog" aria-labelledby="wb-skill-title">
        <h2 id="wb-skill-title" class="wb-pop__title">Skill para tu agente</h2>
        <p class="wb-pop__text">Instrucciones para que tu agente compare el código con tu diseño de Figma al terminar cada tarea y te diga <strong>qué falta diseñar</strong>. Solo informa: no escribe en Figma ni cambia el código.</p>
        <p class="wb-pop__text">Cópiala en tu proyecto, en <code>.claude/skills/design-bridge-sync/SKILL.md</code>, y rellena su sección «Configuración del proyecto».</p>
        <a class="wb-btn wb-btn--primary wb-pop__download" href="/__dsb/skill" download="SKILL.md" @click="skillOpen = false">Descargar SKILL.md</a>
      </section>
    </template>

    <aside class="wb-side" :style="{ left: `${RAIL_WIDTH}px`, width: `${SIDEBAR_WIDTH}px` }">
      <header class="wb-side__head">
        <h1 class="wb-side__title">Design Bridge</h1>
        <p class="wb-sub">{{ files.length }} {{ files.length === 1 ? 'fichero' : 'ficheros' }} .vue</p>
        <label class="wb-search">
          <span class="wb-sr">Buscar fichero</span>
          <svg class="wb-search__icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          <input ref="searchInput" v-model="query" type="search" placeholder="Buscar componente o vista…" autocomplete="off" @keydown.esc.prevent="onSearchEscape" />
          <kbd class="wb-search__kbd" aria-hidden="true">/</kbd>
        </label>
      </header>

      <nav class="wb-tree" aria-label="Ficheros del proyecto">
        <template v-if="mode === 'live'">
        <p class="wb-note">
          <template v-if="appUrl">La app de <code>{{ appUrl }}</code>, a través del proxy: con su sesión y sus datos.</template>
          <template v-else>La app que sirve Vite en <code>/</code>.</template>
        </p>
        <section class="wb-section" aria-labelledby="wb-h-screen">
          <h2 id="wb-h-screen" class="wb-section__title">En pantalla <span class="wb-count">{{ onScreen.length }}</span></h2>
          <p v-if="onScreen.length === 0" class="wb-note">Aún no se ha detectado ningún componente. Navega por la app o espera a que cargue.</p>
          <ul class="wb-list">
            <li v-for="o in onScreen" :key="o.file">
              <button type="button" class="wb-file" :disabled="!known(o.file)" :title="known(o.file) ? `Abrir ${o.file} suelto` : `${o.file} no está en las carpetas editables`" @click="openFromScreen(o.file)">
                <span class="wb-file__name">{{ o.name }}</span>
                <span class="wb-file__props">{{ o.count }} {{ o.count === 1 ? 'elemento' : 'elementos' }}</span>
              </button>
            </li>
          </ul>
        </section>
        </template>
        <h2 v-if="mode === 'live'" class="wb-all-title">Todos los ficheros</h2>
        <div v-if="loading" class="wb-skeleton" role="status" aria-label="Cargando ficheros" aria-busy="true">
          <span v-for="n in 7" :key="n" class="wb-skeleton__row" :style="{ width: `${[72, 58, 84, 66, 78, 52, 70][n - 1]}%` }" aria-hidden="true" />
        </div>
        <StateMessage v-else-if="loadError" icon="alert" tone="danger" role="alert" title="No se han podido leer los ficheros">
          {{ loadError }}
          <template #actions><button type="button" class="wb-btn wb-btn--outline" @click="loadAll">Reintentar</button></template>
        </StateMessage>
        <StateMessage v-else-if="files.length === 0" icon="folder" title="No hay ficheros .vue">
          No hay ninguno en las carpetas incluidas. Revisa la opción <code>include</code> del plugin.
        </StateMessage>
        <StateMessage v-else-if="shownCount === 0" icon="search" title="Sin resultados">
          Ningún fichero coincide con «{{ query }}».
          <template #actions><button type="button" class="wb-btn wb-btn--outline" @click="query = ''">Borrar búsqueda</button></template>
        </StateMessage>

        <section v-for="s in sections" :key="s.kind" class="wb-section" :aria-labelledby="`wb-h-${s.kind}`">
          <h2 :id="`wb-h-${s.kind}`" class="wb-section__title">{{ s.title }} <span class="wb-count">{{ s.count }}</span></h2>
          <div v-for="g in s.groups" :key="g.folder" class="wb-group">
            <h3 class="wb-group__title">{{ g.label }}</h3>
            <ul class="wb-list">
              <li v-for="f in g.files" :key="f.file">
                <button
                  type="button"
                  class="wb-file"
                  :aria-current="current?.file === f.file ? 'page' : undefined"
                  :title="f.file"
                  @click="openFile(f)"
                >
                  <span class="wb-file__name">{{ f.name }}</span>
                  <span v-if="f.props.length" class="wb-file__props">{{ f.props.length }} {{ f.props.length === 1 ? 'prop' : 'props' }}</span>
                </button>
              </li>
            </ul>
          </div>
        </section>
      </nav>
    </aside>

    <main class="wb-main" :style="mainStyle">
      <div class="wb-bar">
        <form v-if="mode === 'live'" class="wb-url" @submit.prevent="go">
          <button type="button" class="wb-btn wb-btn--icon" aria-label="Atrás" title="Atrás" @click="back">←</button>
          <button type="button" class="wb-btn wb-btn--icon" aria-label="Adelante" title="Adelante" @click="forward">→</button>
          <label class="wb-sr" for="dsb-live-url">Dirección de la página</label>
          <input id="dsb-live-url" v-model="liveInput" type="text" spellcheck="false" autocomplete="off" placeholder="/ruta" />
          <button type="submit" class="wb-btn">Ir</button>
        </form>
        <div v-else class="wb-bar__file">
          <h2 v-if="current" class="wb-bar__name">{{ current.name }}</h2>
          <p v-if="current" class="wb-bar__path">{{ current.file }}</p>
          <h2 v-else class="wb-bar__name wb-bar__name--empty">Sin fichero</h2>
        </div>

        <fieldset v-if="mode === 'files' && current" class="wb-presets">
          <legend class="wb-sr">Disposición</legend>
          <label v-for="a in arrangements" :key="a.id" class="wb-preset">
            <input type="radio" name="dsb-arrangement" :value="a.id" :checked="shownArrangement === a.id" @change="chooseArrangement(a.id)" />
            <span>{{ a.label }}</span>
          </label>
        </fieldset>

        <fieldset v-if="!multi" class="wb-presets">
          <legend class="wb-sr">Ancho del lienzo</legend>
          <label v-for="p in PRESETS" :key="p.id" class="wb-preset">
            <input type="radio" name="dsb-preset" :value="p.id" :checked="presetId === p.id" @change="choosePreset(p.id)" />
            <span>{{ p.label }}</span>
          </label>
        </fieldset>

        <p v-if="!multi" class="wb-size" aria-live="polite">
          {{ Math.round(fit.width) }} px<template v-if="fit.scale < 1"> · {{ Math.round(fit.scale * 100) }} %</template>
        </p>
        <button type="button" class="wb-btn" :disabled="!showFrame" @click="reload">Recargar</button>
      </div>
      <p v-if="liveError && mode === 'live'" class="wb-live__error" role="alert">{{ liveError }}</p>

      <div ref="stage" class="wb-stage">
        <PropsMatrix v-if="matrixOn && pair && current" :key="`${current.file}:${pair.rows.name}:${pair.cols.name}:${gridKey}`" :file="current" :defs="current.props" :rows="pair.rows" :cols="pair.cols" slot-text="Texto de ejemplo" />
        <VariantGrid v-else-if="gridOn && current" :key="`${current.file}:${gridKey}`" :file="current" :variants="variants" slot-text="Texto de ejemplo" />
        <div v-else-if="showFrame" class="wb-frame" :style="{ width: `${fit.width * fit.scale}px`, height: `${avail.height}px` }">
          <iframe
            ref="frame"
            :key="mode"
            class="wb-iframe"
            :name="mode === 'live' ? 'dsb-live' : 'dsb-canvas'"
            :src="src"
            :title="mode === 'live' ? 'App en vivo' : `Vista previa de ${current?.name}`"
            :style="{ width: `${fit.width}px`, height: `${fit.height}px`, transform: `scale(${fit.scale})` }"
            @load="onLoad"
          />
        </div>
        <div v-else class="wb-empty">
          <StateMessage icon="component" tone="accent" title="Elige un componente o una vista">
            Se renderiza solo, a su ancho real, y sus variantes salen de las props. Busca con <kbd>/</kbd> o con <kbd>⌘K</kbd>.
          </StateMessage>
        </div>
      </div>
    </main>

    <aside v-if="inspectorOn" class="wb-inspector" aria-label="Inspector">
      <section v-if="mode === 'live'" class="wb-insp__section wb-record" aria-labelledby="wb-h-record">
        <h2 id="wb-h-record" class="wb-insp__title">Grabación HTTP</h2>
        <p class="wb-record__text">
          <strong>{{ recordedCount }}</strong> {{ recordedCount === 1 ? 'respuesta' : 'respuestas' }} de la app sin guardar ·
          <strong>{{ savedCount }}</strong> guardadas
        </p>
        <button type="button" class="wb-btn wb-btn--primary" :disabled="recordedCount === 0" @click="saveRecording">Guardar grabación</button>
        <button type="button" class="wb-btn" :disabled="savedCount === 0" @click="discardSaved">Descartar guardadas</button>
        <p class="wb-props__hint">Lo que la app pide a su backend (fetch y axios) se graba y se reproduce al abrir un componente suelto, sin backend. Se guarda en .design-bridge/fixtures.json.</p>
        <p v-if="recordMsg" class="wb-record__msg" role="status">{{ recordMsg }}</p>
      </section>

      <section v-if="matrixOn && pair" class="wb-insp__section wb-props" aria-labelledby="wb-h-axes">
        <h2 id="wb-h-axes" class="wb-insp__title">Ejes de la matriz</h2>
        <div class="wb-props__fields">
          <label class="wb-field">
            <span>Filas</span>
            <select :value="pair.rows.name" @change="rowsName = ($event.target as HTMLSelectElement).value">
              <option v-for="a in axes" :key="a.name" :value="a.name" :disabled="a.name === pair.cols.name">{{ a.name }}</option>
            </select>
          </label>
          <label class="wb-field">
            <span>Columnas</span>
            <select :value="pair.cols.name" @change="colsName = ($event.target as HTMLSelectElement).value">
              <option v-for="a in axes" :key="a.name" :value="a.name" :disabled="a.name === pair.rows.name">{{ a.name }}</option>
            </select>
          </label>
          <button type="button" class="wb-btn" @click="swapAxes">Intercambiar</button>
        </div>
        <p class="wb-props__hint">Se cruzan solo estas dos props; el resto toma su valor de ejemplo. Los números usan unas muestras (0, 1, 2, 5, 10), no todos los valores posibles.</p>
      </section>

      <section v-if="mode === 'files' && current && !multi" class="wb-insp__section wb-props" aria-labelledby="wb-h-props">
        <h2 id="wb-h-props" class="wb-insp__title">Props <span class="wb-count">{{ controls.length }}</span></h2>
        <div class="wb-props__fields">
          <template v-for="p in controls" :key="p.name">
            <label v-if="p.kind === 'enum'" class="wb-field">
              <span>{{ p.name }}</span>
              <select :value="values[p.name] ?? ''" @change="setValue(p.name, ($event.target as HTMLSelectElement).value)">
                <option value="">{{ p.default ? `por defecto: ${p.default}` : 'sin valor' }}</option>
                <option v-for="o in p.options" :key="o" :value="o">{{ o }}</option>
              </select>
            </label>
            <label v-else-if="p.kind === 'boolean'" class="wb-field wb-field--check">
              <input type="checkbox" :checked="(values[p.name] ?? p.default ?? false) === true" @change="setValue(p.name, ($event.target as HTMLInputElement).checked)" />
              <span>{{ p.name }}</span>
            </label>
            <label v-else-if="p.kind === 'number'" class="wb-field">
              <span>{{ p.name }}</span>
              <input type="number" step="any" :value="(values[p.name] as number | undefined) ?? ''" :placeholder="p.optional ? 'sin valor' : ''" @input="setNumber(p.name, $event.target as HTMLInputElement)" />
            </label>
            <div v-else-if="p.kind === 'object' || p.kind === 'array'" class="wb-field">
              <span>{{ p.name }} <em class="wb-field__type">{{ p.typeLabel }}</em></span>
              <template v-if="p.name in values">
                <textarea
                  class="wb-json wb-json--edit"
                  spellcheck="false"
                  :aria-label="`Datos de ${p.name}, en JSON`"
                  :aria-invalid="!!jsonErrors[p.name]"
                  :value="jsonDrafts[p.name] ?? jsonText(values[p.name])"
                  @input="editJson(p, ($event.target as HTMLTextAreaElement).value)"
                />
                <small v-if="jsonErrors[p.name]" class="wb-field__error" role="alert">{{ jsonErrors[p.name] }} Se mantiene el último valor válido.</small>
                <small v-else class="wb-field__hint">Generado a partir del tipo. Edítalo y el lienzo se actualiza.</small>
                <span class="wb-field__actions">
                  <button type="button" class="wb-btn wb-btn--outline" @click="resetJson(p)">Restablecer ejemplo</button>
                  <button v-if="p.optional" type="button" class="wb-btn wb-btn--outline" @click="removeJson(p)">Quitar</button>
                </span>
              </template>
              <template v-else>
                <pre class="wb-json" tabindex="0" :aria-label="`Ejemplo de ${p.name}`">{{ jsonText(p.sample) }}</pre>
                <small class="wb-field__hint">Opcional: lo decide el componente.</small>
                <span class="wb-field__actions"><button type="button" class="wb-btn wb-btn--outline" @click="resetJson(p)">Enviar este ejemplo</button></span>
              </template>
            </div>
            <div v-else-if="p.kind === 'component'" class="wb-field">
              <span>{{ p.name }} <em class="wb-field__type">{{ p.typeLabel }}</em></span>
              <small class="wb-field__hint">{{ p.name in values ? 'Es un componente: se usa un icono de ejemplo.' : 'Opcional: lo decide el componente.' }}</small>
            </div>
            <label v-else class="wb-field">
              <span>{{ p.name }}</span>
              <input type="text" :value="(values[p.name] as string | undefined) ?? ''" :placeholder="p.optional ? 'sin valor' : ''" @input="setValue(p.name, ($event.target as HTMLInputElement).value)" />
            </label>
          </template>
          <label class="wb-field">
            <span>contenido</span>
            <input v-model="slotText" type="text" placeholder="texto del slot" />
          </label>
        </div>
        <p v-if="controls.length === 0" class="wb-props__hint">Este componente no declara props tipadas con <code>defineProps&lt;{…}&gt;()</code>, así que solo se puede probar su contenido.</p>

        <h2 class="wb-insp__title wb-insp__title--sub">Estados <span class="wb-count">{{ fileStates.length }}</span></h2>
        <div class="wb-props__states">
          <label class="wb-field">
            <span>Estado</span>
            <select v-model="stateName" @change="applyState">
              <option value="">Ejemplo</option>
              <option v-for="s in fileStates" :key="s.name" :value="s.name">{{ s.name }}</option>
            </select>
          </label>
          <form v-if="naming" class="wb-naming" @submit.prevent="saveState">
            <label class="wb-sr" for="dsb-state-name">Nombre del estado</label>
            <input id="dsb-state-name" v-model="draftName" type="text" maxlength="60" placeholder="Nombre del estado" autofocus />
            <button type="submit" class="wb-btn wb-btn--primary" :disabled="!draftName.trim()">Guardar</button>
            <button type="button" class="wb-btn" @click="naming = false">Cancelar</button>
          </form>
          <template v-else>
            <button type="button" class="wb-btn" @click="startNaming">Guardar estado</button>
            <button v-if="stateName" type="button" class="wb-btn" @click="removeState">Borrar</button>
            <button type="button" class="wb-btn" @click="resetValues(); stateName = ''">Restablecer</button>
          </template>
        </div>
        <p v-if="!fileStates.length && !naming" class="wb-props__hint">Aún no hay estados guardados. Ajusta las props y pulsa «Guardar estado»: saldrán también en la rejilla.</p>
        <p v-if="stateError" class="wb-props__error" role="alert">{{ stateError }}</p>
        <p class="wb-props__hint">Solo previsualización: estos valores no se escriben en ningún fichero.</p>
      </section>
    </aside>
  </div>
</template>
