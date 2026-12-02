<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { api } from '../api'
import type { WorkbenchFile } from '../../server/files'
import type { DesignState } from '../../server/states'
import { sel, setTarget, type Frame } from '../selection'
import { groupFiles } from './tree'
import { PRESETS, SIDEBAR_WIDTH, fitFrame, isPresetId, reserved, type PresetId } from './layout'
import { sampleProps, type PropValue, type PropValues } from './samples'

// ---------- Ficheros ----------

const files = ref<WorkbenchFile[]>([])
const loading = ref(true)
const loadError = ref('')
const query = ref('')
const current = ref<WorkbenchFile | null>(null)

const sections = computed(() => groupFiles(files.value, query.value))
const shownCount = computed(() => sections.value.reduce((n, s) => n + s.count, 0))

/** El fichero abierto vive en la URL (`#file=…`): recargar la página no lo pierde y se puede compartir */
const fromHash = () => new URLSearchParams(location.hash.slice(1)).get('file')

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
  history.replaceState(null, '', `#file=${encodeURIComponent(f.file)}`)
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
  sendProps()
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
  setTarget(null)
})
</script>

<template>
  <div class="wb">
    <aside class="wb-side" :style="{ width: `${SIDEBAR_WIDTH}px` }">
      <header class="wb-side__head">
        <h1 class="wb-title">Design Bridge</h1>
        <p class="wb-sub">{{ files.length }} {{ files.length === 1 ? 'fichero' : 'ficheros' }} .vue</p>
        <label class="wb-search">
          <span class="wb-sr">Buscar fichero</span>
          <input v-model="query" type="search" placeholder="Buscar…" autocomplete="off" />
        </label>
      </header>

      <nav class="wb-tree" aria-label="Ficheros del proyecto">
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
                  @click="open(f)"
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
        <div class="wb-bar__file">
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
        <button type="button" class="wb-btn" :disabled="!current" @click="reload">Recargar</button>
      </div>

      <section v-if="current" class="wb-props" aria-label="Props de previsualización">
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
        <div v-if="current" class="wb-frame" :style="{ width: `${fit.width * fit.scale}px`, height: `${avail.height}px` }">
          <iframe
            ref="frame"
            class="wb-iframe"
            :src="src"
            :title="`Vista previa de ${current.name}`"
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
  </div>
</template>

<style>
:root { color-scheme: light; }
body { margin: 0; background: #f2f2f5; }

.wb {
  --wb-ink: #1d1d24;
  --wb-muted: #62626f;
  --wb-line: #e3e3e8;
  --wb-accent: #0d99ff;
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
.wb-title { margin: 0; font-size: 14px; font-weight: 650; }
.wb-sub { margin: 2px 0 10px; color: var(--wb-muted); font-size: 12px; }
.wb-search input {
  width: 100%; height: 30px; padding: 0 10px;
  border: 1px solid var(--wb-line); border-radius: 6px; background: #fafafc;
}
.wb-tree { flex: 1; overflow-y: auto; padding: 6px 8px 16px; }
.wb-note { margin: 12px 6px; color: var(--wb-muted); }
.wb-note--error { color: #b42318; }
.wb-note code { font-size: 12px; }
.wb-section__title {
  display: flex; align-items: center; gap: 6px;
  margin: 14px 6px 2px; font-size: 11px; font-weight: 650; letter-spacing: 0.04em; text-transform: uppercase; color: var(--wb-muted);
}
.wb-count { padding: 0 6px; border-radius: 9px; background: #efeff3; font-weight: 500; letter-spacing: 0; }
.wb-group__title { margin: 8px 6px 2px; font-size: 12px; font-weight: 500; color: var(--wb-muted); }
.wb-list { margin: 0; padding: 0; list-style: none; }
.wb-file {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  width: 100%; padding: 5px 8px; border: 0; border-radius: 6px;
  background: transparent; text-align: left; cursor: pointer;
}
.wb-file:hover { background: #f3f3f6; }
.wb-file[aria-current='page'] { background: #e7f4ff; color: #054f85; font-weight: 600; }
.wb-file__props { flex: none; font-size: 11px; font-weight: 400; color: var(--wb-muted); }

/* ---------- Lienzo ---------- */
.wb-main { display: flex; flex-direction: column; height: 100vh; }
.wb-bar { display: flex; align-items: center; gap: 16px; min-height: 56px; padding: 8px 16px 8px 20px; }
.wb-bar__file { min-width: 0; margin-right: auto; }
.wb-bar__name { margin: 0; font-size: 14px; font-weight: 650; }
.wb-bar__name--empty { color: var(--wb-muted); font-weight: 500; }
.wb-bar__path { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--wb-muted); }
.wb-presets { display: flex; gap: 2px; margin: 0; padding: 2px; border: 1px solid var(--wb-line); border-radius: 8px; background: #fff; }
.wb-preset { position: relative; }
.wb-preset input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
.wb-preset span { display: block; padding: 4px 10px; border-radius: 6px; color: var(--wb-muted); }
.wb-preset input:checked + span { background: var(--wb-ink); color: #fff; }
.wb-preset input:focus-visible + span { outline: 2px solid var(--wb-accent); outline-offset: 1px; }
.wb-size { min-width: 84px; margin: 0; text-align: right; font-variant-numeric: tabular-nums; color: var(--wb-muted); }
.wb-btn { height: 30px; padding: 0 12px; border: 1px solid var(--wb-line); border-radius: 6px; background: #fff; cursor: pointer; }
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
  border: 1px solid var(--wb-line); border-radius: 6px; background: #fafafc; color: var(--wb-ink);
}
.wb-field--check { flex-direction: row; align-items: center; align-self: flex-end; height: 28px; gap: 6px; }
.wb-naming { display: flex; align-items: flex-end; gap: 6px; }
.wb-props__hint { flex-basis: 100%; margin: 0; font-size: 11px; color: var(--wb-muted); }
.wb-props__error { flex-basis: 100%; margin: 0; font-size: 12px; color: #b42318; }
.wb-btn--primary { background: var(--wb-ink); border-color: var(--wb-ink); color: #fff; }

.wb-stage { flex: 1; min-height: 0; display: flex; justify-content: center; align-items: flex-start; padding: 0 0 16px; }
.wb-frame { overflow: hidden; border: 1px solid var(--wb-line); border-radius: 8px; background: #fff; box-shadow: 0 1px 3px rgb(0 0 0 / 0.06); }
.wb-iframe { display: block; border: 0; background: #fff; transform-origin: 0 0; }
.wb-empty { align-self: center; max-width: 360px; margin: 0 auto; text-align: center; color: var(--wb-muted); }
.wb-empty__title { margin: 0 0 6px; font-size: 15px; font-weight: 600; color: var(--wb-ink); }
.wb-empty kbd { padding: 0 5px; border: 1px solid var(--wb-line); border-radius: 4px; background: #fff; font: inherit; font-size: 12px; }
</style>
