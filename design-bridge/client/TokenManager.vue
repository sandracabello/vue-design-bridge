<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { api, type TokenModel, type TokenRow, type Usage, type WriteResponse } from './api'
import { sel, targetDocument } from './selection'
import { BASE, NAMESPACES, aliasOf } from '../server/tokensFile'
import { activeIn, trapTab } from './focusTrap'
import TokenPicker from './TokenPicker.vue'
import type { Candidate } from './TokenPicker.vue'

const emit = defineEmits<{ changed: []; close: [] }>()

// ---------- Estado ----------

type Collection = 'semantic' | 'custom' | 'tailwind'

const root = ref<HTMLElement>()
const model = ref<TokenModel | null>(null)
const history = ref({ undo: 0, redo: 0 })
const busy = ref(false)
const collection = ref<Collection>('semantic')
const group = ref<string | null>(null)
/** Sube para recrear la tabla y descartar lo escrito en un campo (Esc, o cambio rechazado) */
const renderKey = ref(0)

interface Message {
  kind: 'ok' | 'error'
  text: string
  file?: string
  before?: string
  after?: string
  usages?: Usage[]
  force?: () => void
}
const message = ref<Message | null>(null)
const confirm = ref<{ text: string; label: string; action: () => void } | null>(null)

const addingMode = ref(false)
const newMode = ref('')
const renaming = ref<string | null>(null)
const renameValue = ref('')
const draft = ref<{ name: string; value: string } | null>(null)

interface Picker {
  title: string
  ns: string
  exclude: string
  current: string | null
  apply: (name: string) => void
}
const picker = ref<Picker | null>(null)
let origin: HTMLElement | null = null

// ---------- Carga ----------

async function load() {
  try {
    model.value = await api.tokenModel()
    history.value = await api.history()
    if (!model.value.modes.includes(sel.previewMode)) sel.previewMode = BASE
  } catch (e) {
    message.value = { kind: 'error', text: (e as Error).message }
  }
}

onMounted(async () => {
  origin = activeIn(root.value!)
  await load()
  root.value?.focus()
})
onBeforeUnmount(() => {
  if (origin?.isConnected) origin.focus()
})

// Un deshacer desde el panel (⌘Z) también cambia el CSS: se vuelve a leer
watch(() => sel.revision, load)

// La vista previa se queda puesta al cerrar el gestor, para ver la app en ese modo
// (se reaplica si el documento de la app cambia: un iframe que recarga pierde el atributo)
watch(
  () => [sel.previewMode, sel.docRevision] as const,
  ([m]) => {
    const html = targetDocument().documentElement
    if (m === BASE) html.removeAttribute('data-theme')
    else html.setAttribute('data-theme', m)
  },
  { immediate: true },
)

// ---------- Nombres, grupos y colecciones ----------

const NS_SORTED = [...NAMESPACES].sort((a, b) => b.length - a.length)
const NS_ORDER = ['color', 'spacing', 'radius', 'text', 'font', 'font-weight', 'shadow', 'inset-shadow', 'drop-shadow']
const NS_LABEL: Record<string, string> = {
  color: 'Colores',
  spacing: 'Espaciado',
  radius: 'Radios',
  text: 'Tamaños de texto',
  font: 'Tipografías',
  'font-weight': 'Pesos de texto',
  shadow: 'Sombras',
  'inset-shadow': 'Sombras interiores',
  'drop-shadow': 'Sombras proyectadas',
}
const namespaceOf = (name: string) => NS_SORTED.find((ns) => name === ns || name.startsWith(`${ns}-`)) ?? name.split('-')[0]
const nsLabel = (ns: string) => NS_LABEL[ns] ?? ns
const isColor = (name: string) => namespaceOf(name) === 'color'
const modeLabel = (m: string) => (m === BASE ? 'Base' : m)

function groupBy<T extends { name: string }>(items: T[]) {
  const map = new Map<string, T[]>()
  for (const it of items) {
    const ns = namespaceOf(it.name)
    map.set(ns, [...(map.get(ns) ?? []), it])
  }
  const rank = (ns: string) => (NS_ORDER.includes(ns) ? NS_ORDER.indexOf(ns) : NS_ORDER.length)
  return [...map]
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]))
    .map(([ns, list]) => ({ ns, label: nsLabel(ns), items: list }))
}

/** Semántico = su valor base apunta a otro token (un alias). Lo demás son primitivas propias. */
const isSemantic = (r: TokenRow) => aliasOf(r.values[BASE] ?? Object.values(r.values)[0] ?? '') !== null

const semantic = computed(() => (model.value?.tokens ?? []).filter(isSemantic))
const custom = computed(() => (model.value?.tokens ?? []).filter((r) => !isSemantic(r)))
const twPrims = computed(() => model.value?.tailwind.primitives ?? [])

const collections = computed(() => [
  { id: 'semantic' as const, label: 'Semánticas', hint: 'Apuntan a otro token', count: semantic.value.length },
  { id: 'custom' as const, label: 'Primitivas propias', hint: 'Valor escrito por ti', count: custom.value.length },
  { id: 'tailwind' as const, label: 'Primitivas de Tailwind', hint: 'Solo lectura', count: twPrims.value.length },
])

const inCollection = computed<{ name: string }[]>(() =>
  collection.value === 'semantic' ? semantic.value : collection.value === 'custom' ? custom.value : twPrims.value,
)
const sideGroups = computed(() => groupBy(inCollection.value))
const visible = computed(() => (group.value ? inCollection.value.filter((i) => namespaceOf(i.name) === group.value) : inCollection.value))
const tableGroups = computed(() => groupBy(visible.value as TokenRow[]))

const twGroups = computed(() =>
  groupBy(visible.value as { name: string; value: string }[]).map((g) => ({
    ...g,
    families: g.ns === 'color' ? families(g.items) : [],
  })),
)
function families(items: { name: string; value: string }[]) {
  const map = new Map<string, { name: string; value: string }[]>()
  for (const p of items) {
    const fam = /^color-(.+)-\d+$/.exec(p.name)?.[1] ?? 'básicos'
    map.set(fam, [...(map.get(fam) ?? []), p])
  }
  return [...map].map(([name, list]) => ({ name, items: list }))
}

function pickCollection(c: Collection) {
  collection.value = c
  group.value = null
  draft.value = null
}

// ---------- Valores ----------

const byName = computed(() => new Map((model.value?.tokens ?? []).map((r) => [r.name, r])))
const twValues = computed(() => new Map(twPrims.value.map((p) => [p.name, p.value])))

/** Valor final de un token en un modo, siguiendo los alias hasta el valor real */
function resolve(name: string, mode: string, depth = 0): string {
  if (depth > 10) return ''
  const row = byName.value.get(name)
  if (!row) return twValues.value.get(name) ?? ''
  const v = row.values[mode] ?? row.values[BASE] ?? Object.values(row.values)[0] ?? ''
  const target = aliasOf(v)
  return target ? resolve(target, mode, depth + 1) : v
}

const ownValue = (row: TokenRow, mode: string) => row.values[mode]
/** Lo que se enseña en la celda: el alias sin `var(--…)` o el valor tal cual; si el modo no lo define, el del base */
function display(row: TokenRow, mode: string) {
  const v = row.values[mode] ?? row.values[BASE] ?? ''
  return aliasOf(v) ?? v
}
function toHex(v: string) {
  if (/^#[0-9a-f]{6}$/i.test(v)) return v
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(v)
  return short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}` : '#000000'
}

const candidates = computed<Candidate[]>(() => {
  const p = picker.value
  if (!p) return []
  const inNs = (n: string) => n === p.ns || n.startsWith(`${p.ns}-`)
  return [
    ...(model.value?.tokens ?? [])
      .filter((r) => r.name !== p.exclude && inNs(r.name))
      .map((r) => ({ name: r.name, value: r.values[BASE] ?? '', resolved: resolve(r.name, BASE), source: 'own' as const })),
    ...twPrims.value.filter((x) => inNs(x.name)).map((x) => ({ name: x.name, value: x.value, resolved: x.value, source: 'tailwind' as const })),
  ]
})

// ---------- Escritura ----------

async function run(write: () => Promise<WriteResponse>) {
  busy.value = true
  try {
    const r = await write()
    if (r.ok) {
      message.value = { kind: 'ok', text: r.label, file: r.file, before: r.before, after: r.after }
      await load()
      emit('changed')
    } else {
      message.value = { kind: 'error', text: r.reason, usages: r.usages }
      renderKey.value++ // descarta lo que se había escrito en el campo
    }
    return r
  } catch (e) {
    message.value = { kind: 'error', text: (e as Error).message }
    return null
  } finally {
    busy.value = false
  }
}

const saveCell = (row: TokenRow, mode: string, value: string) => run(() => api.setToken(row.name, mode, value))
const clearCell = (row: TokenRow, mode: string) => run(() => api.clearToken(row.name, mode))

function onRawChange(row: TokenRow, mode: string, e: Event) {
  const value = (e.target as HTMLInputElement).value.trim()
  if (value === (ownValue(row, mode) ?? '')) return
  if (!value) {
    // vaciar un modo no base = volver a heredar; vaciar el base no tiene sentido
    if (mode !== BASE && ownValue(row, mode) !== undefined) clearCell(row, mode)
    else renderKey.value++
    return
  }
  saveCell(row, mode, value)
}

function runConfirm() {
  const c = confirm.value
  if (!c) return
  confirm.value = null
  c.action()
}

function askDelete(row: TokenRow) {
  confirm.value = {
    text: `¿Borrar --${row.name}? Se quita de todos los modos.`,
    label: 'Borrar token',
    action: () => removeToken(row.name),
  }
}
async function removeToken(name: string, force = false) {
  const r = await run(() => api.deleteToken(name, force))
  if (r && !r.ok && r.usages?.length) message.value = { ...message.value!, force: () => removeToken(name, true) }
}

async function submitMode() {
  const r = await run(() => api.mode('add', newMode.value.trim()))
  if (r?.ok) {
    addingMode.value = false
    newMode.value = ''
  }
}
function startRename(m: string) {
  renaming.value = m
  renameValue.value = m
  nextTick(() => root.value?.querySelector<HTMLInputElement>('.dsb-tk-rename')?.select())
}
async function submitRename() {
  const from = renaming.value
  const to = renameValue.value.trim()
  if (!from || to === from) {
    renaming.value = null
    return
  }
  const r = await run(() => api.mode('rename', from, to))
  if (r?.ok) {
    if (sel.previewMode === from) sel.previewMode = to
    renaming.value = null
  }
}
function askDeleteMode(m: string) {
  confirm.value = {
    text: `¿Borrar el modo "${m}" con todos sus valores?`,
    label: 'Borrar modo',
    action: () => run(() => api.mode('delete', m)),
  }
}

function openDraft() {
  draft.value = { name: `${group.value ?? 'color'}-`, value: '' }
  nextTick(() => root.value?.querySelector<HTMLInputElement>('.dsb-tk-draft-name')?.focus())
}
async function createDraft() {
  const d = draft.value
  if (!d) return
  if (!d.value) {
    message.value = { kind: 'error', text: collection.value === 'semantic' ? 'Elige a qué token apunta.' : 'Escribe un valor.' }
    return
  }
  const r = await run(() => api.createToken(d.name.trim(), d.value.trim()))
  if (r?.ok) draft.value = null
}

// ---------- Selector de alias ----------

function openPicker(p: Picker) {
  origin = activeIn(root.value!) ?? origin
  picker.value = p
}
function closePicker() {
  picker.value = null
  nextTick(() => (origin?.isConnected ? origin.focus() : root.value?.focus()))
}
function pickCell(row: TokenRow, mode: string) {
  openPicker({
    title: `${row.name} · ${modeLabel(mode)}`,
    ns: namespaceOf(row.name),
    exclude: row.name,
    current: aliasOf(row.values[mode] ?? row.values[BASE] ?? ''),
    apply: (n) => saveCell(row, mode, `var(--${n})`),
  })
}
function pickDraft() {
  const d = draft.value!
  openPicker({
    title: `Nuevo token · ${d.name || 'sin nombre'}`,
    ns: namespaceOf(d.name || 'color'),
    exclude: d.name,
    current: aliasOf(d.value),
    apply: (n) => (d.value = `var(--${n})`),
  })
}
function onPick(name: string) {
  const apply = picker.value!.apply
  closePicker()
  apply(name)
}

// ---------- Teclado ----------

function onTab(e: KeyboardEvent) {
  if (root.value) trapTab(e, root.value)
}

/** Esc cierra lo más interno que esté abierto; el gestor solo se cierra si no queda nada */
function onEsc(e: KeyboardEvent) {
  if (picker.value) return closePicker()
  if (confirm.value) return void (confirm.value = null)
  if (renaming.value !== null) return void (renaming.value = null)
  if (addingMode.value) return void (addingMode.value = false)
  if (draft.value) return void (draft.value = null)
  const t = e.composedPath()[0] as HTMLElement
  if (t.tagName === 'INPUT' && t.closest('.dsb-tk-cell')) {
    renderKey.value++
    root.value?.focus()
    return
  }
  emit('close')
}

const blur = (e: Event) => (e.target as HTMLElement).blur()
const cellLabel = (row: TokenRow, mode: string) => `${row.name}, modo ${modeLabel(mode)}`
</script>

<template>
  <div
    ref="root"
    class="dsb-tk"
    :class="{ 'dsb-tk--busy': busy }"
    role="dialog"
    aria-modal="true"
    aria-labelledby="dsb-tk-title"
    tabindex="-1"
    @keydown.tab="onTab"
    @keydown.esc.stop.prevent="onEsc"
  >
    <div class="dsb-tk-main" :inert="!!picker">
      <header class="dsb-tk-head">
        <h2 id="dsb-tk-title">Tokens</h2>
        <span v-if="model" class="dsb-tk-chip" title="Versión de Tailwind instalada">Tailwind {{ model.tailwind.version }}</span>
        <span v-if="model" class="dsb-tk-file">{{ model.file }}</span>

        <div class="dsb-tk-head__actions">
          <label class="dsb-tk-preview">
            Vista previa en la app
            <select v-model="sel.previewMode">
              <option v-for="m in model?.modes ?? [BASE]" :key="m" :value="m">{{ modeLabel(m) }}</option>
            </select>
          </label>
          <button class="dsb-icon" :disabled="!history.undo || busy" title="Deshacer (⌘Z)" aria-label="Deshacer" @click="run(api.undo)">↶</button>
          <button class="dsb-icon" :disabled="!history.redo || busy" title="Rehacer (⇧⌘Z)" aria-label="Rehacer" @click="run(api.redo)">↷</button>
          <button class="dsb-icon" title="Cerrar (Esc)" aria-label="Cerrar el gestor de tokens" @click="emit('close')">✕</button>
        </div>
      </header>

      <div class="dsb-tk-body">
        <!-- Colecciones y grupos -->
        <nav class="dsb-tk-side" aria-label="Colecciones de tokens">
          <ul>
            <li v-for="c in collections" :key="c.id">
              <button class="dsb-tk-coll" :aria-current="collection === c.id ? 'true' : undefined" @click="pickCollection(c.id)">
                <span>
                  <strong>{{ c.label }}</strong>
                  <small>{{ c.hint }}</small>
                </span>
                <span class="dsb-tk-count-badge">{{ c.count }}</span>
              </button>
              <ul v-if="collection === c.id && sideGroups.length" class="dsb-tk-groups" aria-label="Grupos">
                <li>
                  <button :aria-current="group === null ? 'true' : undefined" @click="group = null">Todos</button>
                </li>
                <li v-for="g in sideGroups" :key="g.ns">
                  <button :aria-current="group === g.ns ? 'true' : undefined" @click="group = g.ns">
                    {{ g.label }} <span class="dsb-tk-count-badge">{{ g.items.length }}</span>
                  </button>
                </li>
              </ul>
            </li>
          </ul>
        </nav>

        <section class="dsb-tk-content" :aria-label="collections.find((c) => c.id === collection)?.label">
          <p v-if="!model" class="dsb-muted dsb-tk-pad">Cargando…</p>

          <!-- Primitivas de Tailwind: solo lectura -->
          <div v-else-if="collection === 'tailwind'" class="dsb-tk-pad">
            <p class="dsb-muted">
              Vienen de <code>node_modules/tailwindcss</code> (v{{ model.tailwind.version }}) y se leen cada vez: al actualizar Tailwind aparecen los valores nuevos.
              Son de solo lectura; úsalas como alias desde las <button class="dsb-link" @click="pickCollection('semantic')">semánticas</button>.
            </p>
            <p v-if="!twPrims.length" class="dsb-muted">No encuentro Tailwind instalado en el proyecto.</p>

            <section v-for="g in twGroups" :key="g.ns" class="dsb-tk-twgroup">
              <h3>{{ g.label }}</h3>
              <template v-if="g.families.length">
                <div v-for="f in g.families" :key="f.name" class="dsb-tk-fam">
                  <span class="dsb-tk-fam__name">{{ f.name }}</span>
                  <ul class="dsb-tk-strip">
                    <li v-for="p in f.items" :key="p.name">
                      <span class="dsb-tk-sw" role="img" :style="{ background: p.value }" :title="`${p.name}: ${p.value}`" :aria-label="`${p.name}: ${p.value}`" />
                      <span class="dsb-tk-step">{{ p.name.replace(/^color-.+-/, '') }}</span>
                    </li>
                  </ul>
                </div>
              </template>
              <table v-else class="dsb-tk-table dsb-tk-table--plain">
                <thead><tr><th scope="col">Nombre</th><th scope="col">Valor</th></tr></thead>
                <tbody>
                  <tr v-for="p in g.items" :key="p.name">
                    <th scope="row"><code>{{ p.name }}</code></th>
                    <td class="dsb-tk-raw">{{ p.value }}</td>
                  </tr>
                </tbody>
              </table>
            </section>
          </div>

          <!-- Semánticas y propias: editables, una columna por modo -->
          <div v-else class="dsb-tk-scroll">
            <table :key="renderKey" class="dsb-tk-table">
              <thead>
                <tr>
                  <th scope="col" class="dsb-tk-namecol">Nombre</th>
                  <th v-for="m in model.modes" :key="m" scope="col">
                    <span v-if="renaming === m" class="dsb-tk-modehead">
                      <input
                        v-model="renameValue"
                        class="dsb-tk-input dsb-tk-rename"
                        :aria-label="`Nuevo nombre del modo ${m}`"
                        @keydown.enter="submitRename"
                      />
                      <button class="dsb-tk-btn" @click="submitRename">Guardar</button>
                    </span>
                    <span v-else class="dsb-tk-modehead">
                      <span>{{ modeLabel(m) }}</span>
                      <template v-if="m !== BASE">
                        <button class="dsb-tk-x" :aria-label="`Renombrar el modo ${m}`" title="Renombrar" @click="startRename(m)">✎</button>
                        <button class="dsb-tk-x" :aria-label="`Borrar el modo ${m}`" title="Borrar" @click="askDeleteMode(m)">🗑</button>
                      </template>
                    </span>
                  </th>
                  <th scope="col" class="dsb-tk-addcol">
                    <span v-if="addingMode" class="dsb-tk-modehead">
                      <input
                        v-model="newMode"
                        class="dsb-tk-input"
                        placeholder="dark"
                        aria-label="Nombre del modo nuevo (por ejemplo dark)"
                        @keydown.enter="submitMode"
                      />
                      <button class="dsb-tk-btn" @click="submitMode">Añadir</button>
                    </span>
                    <button v-else class="dsb-tk-btn" @click="addingMode = true">+ Modo</button>
                  </th>
                </tr>
              </thead>

              <tbody v-for="g in tableGroups" :key="g.ns">
                <tr class="dsb-tk-group">
                  <th scope="colgroup" :colspan="model.modes.length + 2">{{ g.label }}</th>
                </tr>
                <tr v-for="row in g.items" :key="row.name">
                  <th scope="row" class="dsb-tk-namecol">
                    <code>{{ row.name }}</code>
                    <button class="dsb-tk-x" :aria-label="`Borrar el token ${row.name}`" title="Borrar token" @click="askDelete(row)">🗑</button>
                  </th>

                  <td v-for="m in model.modes" :key="m">
                    <div class="dsb-tk-cell" :class="{ 'dsb-tk-cell--inherit': ownValue(row, m) === undefined }">
                      <!-- Semántica: alias -->
                      <template v-if="collection === 'semantic'">
                        <button
                          class="dsb-tk-val"
                          :aria-label="`${cellLabel(row, m)}: ${display(row, m) || 'sin valor'}${ownValue(row, m) === undefined ? ' (heredado del base)' : ''}. Cambiar alias`"
                          @click="pickCell(row, m)"
                        >
                          <span v-if="isColor(row.name)" class="dsb-tk-sw" :style="{ background: resolve(row.name, m) }" aria-hidden="true" />
                          <span class="dsb-tk-val__text">{{ display(row, m) }}</span>
                        </button>
                      </template>

                      <!-- Propia: valor escrito -->
                      <template v-else>
                        <label v-if="isColor(row.name)" class="dsb-tk-sw dsb-tk-sw--pick" :style="{ background: resolve(row.name, m) }">
                          <input
                            type="color"
                            class="dsb-tk-sr"
                            :value="toHex(resolve(row.name, m))"
                            :aria-label="`Elegir color de ${cellLabel(row, m)}`"
                            @change="saveCell(row, m, ($event.target as HTMLInputElement).value)"
                          />
                        </label>
                        <input
                          class="dsb-tk-input"
                          :value="ownValue(row, m) ?? ''"
                          :placeholder="m === BASE ? '' : display(row, BASE)"
                          :aria-label="`Valor de ${cellLabel(row, m)}${ownValue(row, m) === undefined ? ' (vacío: hereda del base)' : ''}`"
                          @keydown.enter="blur"
                          @change="onRawChange(row, m, $event)"
                        />
                      </template>

                      <button
                        v-if="m !== BASE && ownValue(row, m) !== undefined"
                        class="dsb-tk-x"
                        :aria-label="`Quitar el valor de ${cellLabel(row, m)}: vuelve a heredar el del base`"
                        title="Volver a heredar"
                        @click="clearCell(row, m)"
                      >×</button>
                    </div>
                  </td>
                  <td />
                </tr>
              </tbody>

              <!-- Token nuevo -->
              <tbody v-if="draft">
                <tr class="dsb-tk-draft">
                  <th scope="row" class="dsb-tk-namecol">
                    <input
                      v-model="draft.name"
                      class="dsb-tk-input dsb-tk-draft-name"
                      aria-label="Nombre del token nuevo (por ejemplo color-accent)"
                      @keydown.enter="createDraft"
                    />
                  </th>
                  <td :colspan="model.modes.length + 1">
                    <div class="dsb-tk-cell">
                      <button v-if="collection === 'semantic'" class="dsb-tk-val" @click="pickDraft">
                        <span v-if="isColor(draft.name)" class="dsb-tk-sw" :style="{ background: resolve(aliasOf(draft.value) ?? '', BASE) }" aria-hidden="true" />
                        <span class="dsb-tk-val__text">{{ aliasOf(draft.value) ?? 'Elegir a qué token apunta…' }}</span>
                      </button>
                      <input
                        v-else
                        v-model="draft.value"
                        class="dsb-tk-input"
                        placeholder="Valor, por ejemplo #4b3fe0"
                        aria-label="Valor del token nuevo"
                        @keydown.enter="createDraft"
                      />
                      <button class="dsb-tk-btn dsb-tk-btn--primary" @click="createDraft">Crear</button>
                      <button class="dsb-tk-btn" @click="draft = null">Cancelar</button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>

            <p v-if="!visible.length && !draft" class="dsb-muted dsb-tk-pad">
              <template v-if="collection === 'semantic'">Aún no hay tokens semánticos: son los que tienen significado (<code>color-primary</code>, <code>color-surface</code>…) y apuntan a una primitiva.</template>
              <template v-else>Aún no hay primitivas propias: valores escritos por ti, como un color de marca.</template>
            </p>
            <div class="dsb-tk-pad">
              <button v-if="!draft" class="dsb-tk-btn dsb-tk-btn--primary" @click="openDraft">+ Token</button>
            </div>
          </div>
        </section>
      </div>

      <!-- Confirmación y resultado -->
      <footer v-if="confirm" class="dsb-tk-msg dsb-tk-msg--confirm" role="alertdialog" aria-label="Confirmar">
        <span>{{ confirm.text }}</span>
        <span>
          <button class="dsb-tk-btn dsb-tk-btn--danger" @click="runConfirm">{{ confirm.label }}</button>
          <button class="dsb-tk-btn" @click="confirm = null">Cancelar</button>
        </span>
      </footer>
      <footer v-else-if="message" class="dsb-tk-msg" :class="`dsb-tk-msg--${message.kind}`" :role="message.kind === 'error' ? 'alert' : 'status'">
        <span>
          <template v-if="message.kind === 'ok'">
            <b>✓ Escrito en {{ message.file }}</b> · {{ message.text }}
            <code v-if="message.after || message.before" class="dsb-tk-diff">{{ message.before ? `− ${message.before}` : '' }}{{ message.before && message.after ? '   ' : '' }}{{ message.after ? `+ ${message.after}` : '' }}</code>
          </template>
          <template v-else>
            {{ message.text }}
            <ul v-if="message.usages?.length" class="dsb-tk-usages">
              <li v-for="u in message.usages.slice(0, 4)" :key="`${u.file}:${u.line}`"><code>{{ u.file.split('/').pop() }}:{{ u.line }}</code> {{ u.text }}</li>
              <li v-if="message.usages.length > 4">… y {{ message.usages.length - 4 }} más</li>
            </ul>
          </template>
        </span>
        <span>
          <button v-if="message.force" class="dsb-tk-btn dsb-tk-btn--danger" @click="message.force()">Borrar igualmente</button>
          <button class="dsb-tk-btn" @click="message = null">Cerrar aviso</button>
        </span>
      </footer>
    </div>

    <TokenPicker
      v-if="picker"
      :title="picker.title"
      :candidates="candidates"
      :current="picker.current"
      :is-color="picker.ns === 'color'"
      @pick="onPick"
      @close="closePicker"
    />
  </div>
</template>
