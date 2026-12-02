<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { api } from '../api'
import type { WorkbenchFile } from '../../server/files'
import type { DesignState } from '../../server/states'
import { sel, setTarget, type Frame } from '../selection'
import { groupFiles } from './tree'
import { PRESETS, SIDEBAR_WIDTH, fitFrame, isPresetId, reserved, type PresetId } from './layout'
import { sampleProps, type PropValue, type PropValues } from './samples'
import { filesOnScreen, normalizePath, type OnScreen } from './onscreen'
import NewFile, { type Created } from './NewFile.vue'
import { viewInstruction } from './newfile'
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

const controls = computed(() => (current.value?.props ?? []).filter((p) => p.kind !== 'unknown'))
const fileStates = computed(() => (current.value ? allStates.value[current.value.file] ?? [] : []))

function resetValues() {
  values.value = sampleProps(current.value?.props ?? [])
  slotText.value = ''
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

function applyState() {
  const s = fileStates.value.find((x) => x.name === stateName.value)
  if (!s) return resetValues()
  values.value = { ...s.props }
  slotText.value = s.slot ?? ''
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
  const r = await api.saveState(f.file, { name, props: { ...values.value }, ...(slotText.value ? { slot: slotText.value } : {}) })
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

// ---------- Crear un componente o una vista nuevos ----------

const newFile = ref<InstanceType<typeof NewFile> | null>(null)
const notice = ref<{ text: string; prompt?: string } | null>(null)
const copied = ref(false)

async function reloadFiles() {
  files.value = (await api.files()).files
}

/** Tras crear: si se insertó en una página ya abierta, se queda ahí (Vite la recarga); si no, se abre suelto */
async function onCreated(c: Created) {
  await reloadFiles()
  copied.value = false
  const isView = c.kind === 'view'
  notice.value = {
    text: c.insertedIn
      ? `${c.label}. Se puede deshacer con ⌘Z.`
      : `Creado ${c.file}.${isView ? ' Todavía no sale en la app: hay que conectarlo a una ruta.' : ''} Se puede deshacer con ⌘Z.`,
    prompt: isView ? viewInstruction(c.file, c.name) : undefined,
  }
  if (c.insertedIn) return
  const f = files.value.find((x) => x.file === c.file)
  if (f) {
    setMode('files')
    open(f)
  }
}

async function copyPrompt() {
  try {
    await navigator.clipboard.writeText(notice.value?.prompt ?? '')
    copied.value = true
  } catch {
    /* sin permiso para el portapapeles: la instrucción sigue en pantalla para copiarla a mano */
  }
}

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

// ---------- Lienzo ----------

const stage = ref<HTMLElement | null>(null)
const frame = ref<HTMLIFrameElement | null>(null)
const avail = ref({ width: 0, height: 0 })
const fit = computed(() => fitFrame(avail.value, preset.value))

/** Espacio que el panel le quita al lienzo (solo cuando está abierto) */
const gutter = computed(() => reserved(sel.open, sel.outline))

const src = computed(() => {
  if (mode.value === 'live') return liveSrc.value
  const f = current.value
  return f ? `/__design-bridge/render?file=${encodeURIComponent(f.file)}&module=${encodeURIComponent(f.url)}` : ''
})

/** Dónde se pinta el iframe en la ventana y a qué escala: el panel lo usa para colocar sus recuadros */
function frameBox(): Frame {
  const el = frame.value
  if (!el) return { top: 0, left: 0, scale: 1 }
  const r = el.getBoundingClientRect()
  return { top: r.top, left: r.left, scale: el.offsetWidth ? r.width / el.offsetWidth : 1 }
}

/** Cada vez que el iframe carga un documento (otro fichero, o una recarga completa) el panel pasa a verlo */
function onLoad() {
  const doc = frame.value?.contentDocument
  if (!doc) return
  setTarget({ document: doc, frame: frameBox })
  if (mode.value === 'live') {
    watchDocument(doc)
    syncLocation()
  } else sendProps()
  if (sel.open && !sel.el) sel.picking = true
}

function reload() {
  frame.value?.contentWindow?.location.reload()
}

let observer: ResizeObserver | undefined

onMounted(async () => {
  // El workbench nace con el panel abierto y listo para elegir un elemento
  sel.open = true
  sel.outline = false

  observer = new ResizeObserver(([entry]) => {
    avail.value = { width: Math.floor(entry.contentRect.width), height: Math.floor(entry.contentRect.height) }
  })
  if (stage.value) observer.observe(stage.value)
  window.addEventListener('message', onMessage)
  poll = window.setInterval(syncLocation, 400)
  void api.config().then((c) => (appUrl.value = c.app)).catch(() => {})
  void api.fixtures().then((r) => (savedCount.value = Object.keys(r.fixtures).length)).catch(() => {})

  try {
    const [list, saved] = await Promise.all([api.files(), api.states().catch(() => ({ states: {} }))])
    files.value = list.files
    allStates.value = saved.states
    const wanted = fromHash()
    const match = wanted && files.value.find((f) => f.file === wanted)
    if (match) select(match)
  } catch (e) {
    loadError.value = (e as Error).message
  } finally {
    loading.value = false
  }
})

onBeforeUnmount(() => {
  observer?.disconnect()
  docObserver?.disconnect()
  window.clearInterval(poll)
  window.clearTimeout(scanTimer)
  window.removeEventListener('message', onMessage)
  setTarget(null)
})
</script>

<template>
  <div class="wb">
    <aside class="wb-side" :style="{ width: `${SIDEBAR_WIDTH}px` }">
      <header class="wb-side__head">
        <div class="wb-side__top">
          <h1 class="wb-sr">Design Bridge</h1>
          <button type="button" class="wb-btn" @click="newFile?.open('component')">+ Nuevo</button>
        </div>
        <p class="wb-sub">{{ files.length }} {{ files.length === 1 ? 'fichero' : 'ficheros' }} .vue</p>
        <fieldset class="wb-modes">
          <legend class="wb-sr">Modo</legend>
          <label class="wb-mode">
            <input type="radio" name="dsb-mode" value="files" :checked="mode === 'files'" @change="setMode('files')" />
            <span>Ficheros</span>
          </label>
          <label class="wb-mode">
            <input type="radio" name="dsb-mode" value="live" :checked="mode === 'live'" @change="setMode('live')" />
            <span>App en vivo</span>
          </label>
        </fieldset>
        <label class="wb-search">
          <span class="wb-sr">Buscar fichero</span>
          <input v-model="query" type="search" placeholder="Buscar…" autocomplete="off" />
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
        <p v-if="loading" class="wb-note">Cargando ficheros…</p>
        <p v-else-if="loadError" class="wb-note wb-note--error" role="alert">No se han podido leer los ficheros: {{ loadError }}</p>
        <p v-else-if="files.length === 0" class="wb-note">No hay ficheros .vue en las carpetas editables. Revisa la opción <code>include</code> del plugin.</p>
        <p v-else-if="shownCount === 0" class="wb-note">Ningún fichero coincide con «{{ query }}».</p>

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

    <main class="wb-main" :style="{ paddingLeft: `${SIDEBAR_WIDTH + gutter.left}px`, paddingRight: `${gutter.right}px` }">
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

        <fieldset class="wb-presets">
          <legend class="wb-sr">Ancho del lienzo</legend>
          <label v-for="p in PRESETS" :key="p.id" class="wb-preset">
            <input type="radio" name="dsb-preset" :value="p.id" :checked="presetId === p.id" @change="choosePreset(p.id)" />
            <span>{{ p.label }}</span>
          </label>
        </fieldset>

        <p class="wb-size" aria-live="polite">
          {{ Math.round(fit.width) }} px<template v-if="fit.scale < 1"> · {{ Math.round(fit.scale * 100) }} %</template>
        </p>
        <button type="button" class="wb-btn" :disabled="!showFrame" @click="reload">Recargar</button>
      </div>
      <p v-if="liveError && mode === 'live'" class="wb-live__error" role="alert">{{ liveError }}</p>

      <p v-if="notice" class="wb-notice" role="status">
        <span>{{ notice.text }}</span>
        <button v-if="notice.prompt" type="button" class="wb-btn" @click="copyPrompt">{{ copied ? 'Copiada' : 'Copiar instrucción para el agente' }}</button>
        <button type="button" class="wb-btn wb-btn--icon" aria-label="Cerrar aviso" @click="notice = null">×</button>
      </p>

      <section v-if="mode === 'live'" class="wb-record" aria-label="Grabación de respuestas HTTP">
        <p class="wb-record__text">
          <strong>{{ recordedCount }}</strong> {{ recordedCount === 1 ? 'respuesta' : 'respuestas' }} de la app sin guardar ·
          <strong>{{ savedCount }}</strong> guardadas
        </p>
        <button type="button" class="wb-btn wb-btn--primary" :disabled="recordedCount === 0" @click="saveRecording">Guardar grabación</button>
        <button type="button" class="wb-btn" :disabled="savedCount === 0" @click="discardSaved">Descartar guardadas</button>
        <p class="wb-props__hint">Lo que la app pide a su backend (fetch y axios) se graba y se reproduce al abrir un componente suelto, sin backend. Se guarda en .design-bridge/fixtures.json.</p>
        <p v-if="recordMsg" class="wb-record__msg" role="status">{{ recordMsg }}</p>
      </section>

      <section v-if="mode === 'files' && current" class="wb-props" aria-label="Props de previsualización">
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
        <p v-if="stateError" class="wb-props__error" role="alert">{{ stateError }}</p>
        <p class="wb-props__hint">Solo previsualización: estos valores no se escriben en ningún fichero.</p>
      </section>

      <div ref="stage" class="wb-stage">
        <div v-if="showFrame" class="wb-frame" :style="{ width: `${fit.width * fit.scale}px`, height: `${avail.height}px` }">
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
          <p class="wb-empty__title">Elige un componente o una vista</p>
          <p>Se renderiza solo, a su ancho real. Pulsa <kbd>S</kbd> para seleccionar un elemento y editarlo desde el panel.</p>
        </div>
      </div>
    </main>

    <NewFile ref="newFile" @created="onCreated" />
  </div>
</template>

<style>
:root { color-scheme: light; }
body { margin: 0; background: #fafafa; }

.wb {
  --wb-ink: #111;
  --wb-muted: #6b6b6b;
  --wb-line: #e8e8e8;
  --wb-accent: #0d99ff;
  --wb-hover: #f3f3f3;
  font: 13px/1.45 ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;
  color: var(--wb-ink);
}
.wb *, .wb *::before, .wb *::after { box-sizing: border-box; }
.wb button, .wb input { font: inherit; color: inherit; }
.wb :focus-visible { outline: 2px solid var(--wb-accent); outline-offset: 1px; }
.wb-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

/* ---------- Árbol ---------- */
.wb-side {
  position: fixed; inset: 0 auto 0 0; z-index: 10;
  display: flex; flex-direction: column;
  background: #fff; border-right: 1px solid var(--wb-line);
}
.wb-side__head { padding: 14px 14px 10px; border-bottom: 1px solid var(--wb-line); }
.wb-sub { margin: 2px 0 10px; color: var(--wb-muted); font-size: 12px; }
.wb-search input {
  width: 100%; height: 30px; padding: 0 10px;
  border: 1px solid var(--wb-line); border-radius: 6px; background: #fafafa;
}
.wb-tree { flex: 1; overflow-y: auto; padding: 6px 8px 16px; }
.wb-note { margin: 12px 6px; color: var(--wb-muted); }
.wb-note--error { color: #b4232c; }
.wb-note code { font-size: 12px; }
.wb-section__title {
  display: flex; align-items: center; gap: 6px;
  margin: 16px 6px 2px; font-size: 12px; font-weight: 500; color: var(--wb-ink);
}
.wb-count { font-weight: 400; color: var(--wb-muted); }
.wb-group__title { margin: 8px 6px 2px; font-size: 12px; font-weight: 400; color: var(--wb-muted); }
.wb-list { margin: 0; padding: 0; list-style: none; }
.wb-file {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  width: 100%; padding: 5px 8px; border: 0; border-radius: 6px;
  background: transparent; text-align: left; cursor: pointer;
}
.wb-file:hover { background: #f3f3f3; }
.wb-file[aria-current='page'] { background: var(--wb-hover); color: var(--wb-ink); font-weight: 600; }
.wb-file__props { flex: none; font-size: 11px; font-weight: 400; color: var(--wb-muted); }

/* ---------- Lienzo ---------- */
.wb-main { display: flex; flex-direction: column; height: 100vh; }
.wb-bar { display: flex; align-items: center; gap: 16px; min-height: 56px; padding: 8px 16px 8px 20px; }
.wb-bar__file { min-width: 0; margin-right: auto; }
.wb-bar__name { margin: 0; font-size: 14px; font-weight: 650; }
.wb-bar__name--empty { color: var(--wb-muted); font-weight: 500; }
.wb-bar__path { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--wb-muted); }
.wb-presets { display: flex; gap: 2px; margin: 0; padding: 0; border: 0; }
.wb-preset { position: relative; }
.wb-preset input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
.wb-preset span { display: block; padding: 4px 10px; border-radius: 6px; color: var(--wb-muted); }
.wb-preset input:checked + span { background: var(--wb-hover); color: var(--wb-ink); font-weight: 500; }
.wb-preset input:focus-visible + span { outline: 2px solid var(--wb-accent); outline-offset: 1px; }
.wb-size { min-width: 84px; margin: 0; text-align: right; font-variant-numeric: tabular-nums; color: var(--wb-muted); }
.wb-btn { height: 30px; padding: 0 12px; border: 1px solid transparent; border-radius: 6px; background: transparent; cursor: pointer; }
.wb-btn:hover:not(:disabled) { background: var(--wb-hover); }
.wb-btn:disabled { opacity: 0.5; cursor: default; }

.wb-props {
  display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px 20px;
  margin: 0 16px 10px 20px; padding: 10px 12px;
  border: 1px solid var(--wb-line); border-radius: 8px; background: #fff;
}
.wb-props__fields, .wb-props__states { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px 12px; }
.wb-props__states { margin-left: auto; }
.wb-field { display: flex; flex-direction: column; gap: 2px; font-size: 12px; color: var(--wb-muted); }
.wb-field select, .wb-field input[type='text'], .wb-naming input {
  height: 28px; min-width: 110px; padding: 0 8px;
  border: 1px solid var(--wb-line); border-radius: 6px; background: #fafafa; color: var(--wb-ink);
}
.wb-field select { appearance: none; padding-right: 22px; background: #fff url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' fill='none' stroke='%236b6b6b' stroke-width='1.5'%3E%3Cpath d='M1 1l4 4 4-4'/%3E%3C/svg%3E") no-repeat right 8px center; }
.wb-field--check { flex-direction: row; align-items: center; align-self: flex-end; height: 28px; gap: 6px; }
.wb-naming { display: flex; align-items: flex-end; gap: 6px; }
.wb-props__hint { flex-basis: 100%; margin: 0; font-size: 11px; color: var(--wb-muted); }
.wb-props__error { flex-basis: 100%; margin: 0; font-size: 12px; color: #b42318; }
/* `.wb .…`: la regla general `.wb button { color: inherit }` es más específica y dejaba el texto oscuro sobre fondo oscuro */
.wb .wb-btn--primary { background: var(--wb-ink); border-color: var(--wb-ink); color: #fff; }
/* Deshabilitado con colores propios y no con opacity: el texto blanco sobre un gris a medias no se leía */
.wb .wb-btn--primary:disabled { background: #ececec; border-color: #ececec; color: #6b6b6b; opacity: 1; }

.wb-modes { display: flex; gap: 2px; margin: 0 0 10px; padding: 0; border: 0; }
.wb-mode { position: relative; flex: 1; }
.wb-mode input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
.wb-mode span { display: block; padding: 4px 8px; border-radius: 6px; text-align: center; color: var(--wb-muted); }
.wb-mode input:checked + span { background: var(--wb-hover); color: var(--wb-ink); font-weight: 500; }
.wb-mode input:focus-visible + span { outline: 2px solid var(--wb-accent); outline-offset: 1px; }
.wb-file:disabled { opacity: 0.55; cursor: default; }
.wb-side__top { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
.wb-all-title { margin: 18px 6px 0; padding-top: 12px; border-top: 1px solid var(--wb-line); font-size: 12px; font-weight: 500; }
.wb-notice { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin: 0 16px 10px 20px; padding: 8px 12px; border: 1px solid var(--wb-line); border-radius: 8px; background: #fff; color: var(--wb-ink); }
.wb-notice span { margin-right: auto; }
.wb-url { display: flex; flex: 1; min-width: 0; align-items: center; gap: 6px; }
.wb-url input { flex: 1; min-width: 0; height: 30px; padding: 0 10px; border: 1px solid var(--wb-line); border-radius: 6px; background: #fff; font-family: ui-monospace, monospace; font-size: 12px; }
.wb-btn--icon { width: 30px; padding: 0; }
.wb-live__error { margin: 0 16px 6px 20px; font-size: 12px; color: #b42318; }
.wb-record { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin: 0 16px 10px 20px; padding: 8px 12px; border: 1px solid var(--wb-line); border-radius: 8px; background: #fff; }
.wb-record__text { margin: 0 auto 0 0; }
.wb-record__msg { flex-basis: 100%; margin: 0; font-size: 12px; color: var(--wb-muted); }

.wb-stage { flex: 1; min-height: 0; display: flex; justify-content: center; align-items: flex-start; padding: 0 0 16px; }
.wb-frame { overflow: hidden; border: 1px solid var(--wb-line); border-radius: 8px; background: #fff; }
.wb-iframe { display: block; border: 0; background: #fff; transform-origin: 0 0; }
.wb-empty { align-self: center; max-width: 360px; margin: 0 auto; text-align: center; color: var(--wb-muted); }
.wb-empty__title { margin: 0 0 6px; font-size: 15px; font-weight: 600; color: var(--wb-ink); }
.wb-empty kbd { padding: 0 5px; border: 1px solid var(--wb-line); border-radius: 4px; background: #fff; font: inherit; font-size: 12px; }
</style>
