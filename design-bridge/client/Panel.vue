<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { api, type InsertInput, type InstanceInfo, type NodeInfo, type PropDef, type ThemeTokens, type WriteResponse } from './api'
import { sel, select, initSelection, reacquire, selectLoc, selectParent, parentLoc } from './selection'
import { GROUPS, classesInGroup, readGroup, type GroupId } from '../shared/classes'
import { CONTAINER_TAGS, INSERTABLE_TAGS, TEXT_TAGS, type Placement } from '../shared/tags'
import Outline from './Outline.vue'
import CodePanel from './CodePanel.vue'
import TokenManager from './TokenManager.vue'
import Insert from './Insert.vue'
import Arrange from './Arrange.vue'
import Fields from './Fields.vue'
import { WORKBENCH_PATH, workbenchUrl } from './workbench/hash'

const props = defineProps<{ host: HTMLElement }>()

const tokens = ref<ThemeTokens | null>(null)
const node = ref<NodeInfo | null>(null)
const instance = ref<InstanceInfo | null>(null)
const domClasses = ref<string[]>([])
const history = ref({ undo: 0, redo: 0 })
const busy = ref(false)
const copied = ref(false)

interface Message {
  kind: 'ok' | 'error'
  text: string
  file?: string
  agentPrompt?: string
}
const message = ref<Message | null>(null)

// ---------- Carga de datos de la selección ----------

async function load() {
  domClasses.value = sel.el ? [...sel.el.classList] : []
  try {
    node.value = sel.loc ? await api.node(sel.loc) : null
    instance.value = sel.instanceLoc ? await api.instance(sel.instanceLoc) : null
  } catch (e) {
    message.value = { kind: 'error', text: (e as Error).message }
  }
  history.value = await api.history()
}

// Guardar código a mano entra en el historial: los botones de deshacer y rehacer tienen que saberlo
watch(() => sel.revision, async () => {
  history.value = await api.history()
})

watch(() => [sel.loc, sel.instanceLoc], () => {
  message.value = null
  load()
})

/** Espera a que Vite aplique el cambio en caliente (o 1 s como máximo) */
let pendingUpdate: (() => void) | null = null
import.meta.hot?.on('vite:afterUpdate', () => setTimeout(() => pendingUpdate?.(), 30))
function nextUpdate() {
  return new Promise<void>((resolve) => {
    const finish = () => {
      pendingUpdate = null
      resolve()
    }
    pendingUpdate = finish
    setTimeout(finish, 1000)
  })
}

async function run(write: () => Promise<WriteResponse>, prompt?: () => string, afterWrite?: (r: Extract<WriteResponse, { ok: true }>) => void) {
  busy.value = true
  copied.value = false
  try {
    const r = await write()
    if (r.ok) {
      message.value = { kind: 'ok', text: r.label, file: r.file }
      // El antes/después y la línea cambiada se enseñan en el visor de código, no aquí
      sel.change = { file: r.file, label: r.label, line: r.line, before: r.before, after: r.after }
      sel.revision++
      await nextUpdate()
      reacquire()
      afterWrite?.(r)
      await load()
    } else {
      message.value = { kind: 'error', text: r.reason, agentPrompt: r.needsAgent && prompt ? prompt() : undefined }
      history.value = await api.history()
    }
  } finally {
    busy.value = false
  }
}

// ---------- Clases: estáticas (editables) vs dinámicas (variantes, :class, padre) ----------

const staticClasses = computed(() => node.value?.staticClasses ?? [])
const dynamicClasses = computed(() => domClasses.value.filter((c) => !staticClasses.value.includes(c)))

function group(id: GroupId) {
  const t = tokens.value!
  const conflicts = classesInGroup(dynamicClasses.value, id, t)
  return {
    value: readGroup(staticClasses.value, id, t) ?? readGroup(dynamicClasses.value, id, t),
    conflicts,
    locked: conflicts.length > 0,
  }
}

function setGroup(id: GroupId, value: string | null) {
  if (!sel.loc || !node.value) return
  const g = group(id)
  const def = GROUPS[id]
  const n = node.value
  run(
    () => api.setGroup(sel.loc!, id, value, g.conflicts),
    () =>
      `En ${n.file} (línea ${n.line}, elemento <${n.tag}>): cambia "${def.label.toLowerCase()}" a ` +
      `${value === null ? 'ninguno' : `${def.prefix}-${value}`}. Ahora mismo ese valor sale de ${g.conflicts.join(', ')}, ` +
      `que no está en el class estático: viene de :class, de una variante del componente o del padre. ` +
      `Ajusta la variante correspondiente en lugar de añadir una clase que compita con ella. ` +
      `Usa solo tokens del @theme y no cambies nada más.`,
  )
}

function removeClass(cls: string) {
  if (!sel.loc) return
  run(() => api.setClasses(sel.loc!, staticClasses.value.filter((c) => c !== cls)))
}

// ---------- Etiqueta e inserción de elementos ----------

/** Solo se cambia entre las etiquetas que el panel conoce: un `<table>` o un `<svg>` no entran */
const canRetag = computed(() => !!node.value && INSERTABLE_TAGS.includes(node.value.tag))

function setTag(tag: string) {
  if (!sel.loc || !node.value || tag === node.value.tag) return
  const n = node.value
  run(
    () => api.setTag(sel.loc!, tag),
    () => `En ${n.file} (línea ${n.line}), cambia la etiqueta <${n.tag}> por <${tag}> (apertura y cierre), sin tocar atributos ni contenido.`,
  )
}

function insertElement(input: InsertInput & { position: Placement }) {
  if (!sel.loc || !node.value) return
  const n = node.value
  const where = { inside: 'dentro de', before: 'justo antes de', after: 'justo después de' }[input.position]
  // Después: la selección pasa a lo nuevo, y así la siguiente inserción sigue debajo (A, B, C). Con antes
  // y dentro se queda en el elemento de partida: cada nuevo va tras el anterior y nada se anida dentro de lo recién creado.
  // Ese elemento puede haberse desplazado (un import arriba, o lo nuevo puesto "antes"): `anchor` dice dónde está ahora.
  const follow = (r: Extract<WriteResponse, { ok: true }>) => {
    if (input.position === 'after' && r.inserted && selectLoc(r.inserted)) return
    if (r.anchor) selectLoc(r.anchor)
  }
  if ('component' in input) {
    run(
      () => api.addInstance(sel.loc!, input.component, input.position),
      () => `En ${n.file} (línea ${n.line}), inserta ${where} <${n.tag}> una instancia del componente ${input.component} e impórtala en el <script setup>. No cambies nada más.`,
      follow,
    )
    return
  }
  run(
    () => api.addElement(sel.loc!, input),
    () =>
      `En ${n.file} (línea ${n.line}), inserta ${where} <${n.tag}> un <${input.tag}>` +
      `${input.classes?.length ? ` con las clases "${input.classes.join(' ')}"` : ''}` +
      `${input.text ? ` y el texto "${input.text}"` : ''}${input.src ? ` (imagen ${input.src})` : ''}. ` +
      `Usa solo tokens del @theme y no cambies nada más.`,
    follow,
  )
}

// ---------- Editar, mover y borrar ----------

/** Tras mover, la selección sigue al elemento: es lo que se espera al subirlo o bajarlo varias veces */
const followMoved = (r: Extract<WriteResponse, { ok: true }>) => {
  if (r.moved) selectLoc(r.moved)
}

function stepElement(loc: string, dir: 'up' | 'down', what: string) {
  run(
    () => api.step(loc, dir),
    () => `En ${loc.replace(/:\d+:\d+$/, '')}, ${dir === 'up' ? 'sube' : 'baja'} un puesto ${what} entre sus hermanos (${loc}), sin cambiar nada más.`,
    followMoved,
  )
}

/** Mover desde el esquema: arrastrar un elemento a otro sitio (antes, dentro o después) */
function moveTo(loc: string, target: string, position: Placement) {
  run(
    () => api.move(loc, target, position),
    () => `Mueve el elemento de ${loc} ${{ inside: 'dentro de', before: 'justo antes de', after: 'justo después de' }[position]} ${target}, conservando sus atributos y su contenido.`,
    followMoved,
  )
}

/** Borrar: la selección pasa al elemento padre, porque el seleccionado deja de existir */
function removeElement(loc: string, what: string) {
  const parent = parentLoc()
  run(
    () => api.remove(loc),
    () => `Elimina ${what} (${loc}), con todo lo que lleva dentro.`,
    () => {
      if (!(parent && selectLoc(parent))) select(null)
    },
  )
}

function setTextAt(loc: string, text: string) {
  run(() => api.setText(loc, text), () => `Cambia el texto de ${loc} por "${text}", sin tocar nada más.`)
}

function setAttr(name: string, value: string | null) {
  if (!sel.loc) return
  const at = sel.loc
  run(() => api.setAttr(at, name, value), () => `En ${at}, pon ${value === null ? `quita el atributo ${name}` : `${name}="${value}"`}, sin tocar nada más.`)
}

// ---------- Editar el texto sobre el propio elemento ----------

/** El editor flotante: se coloca sobre el elemento con su tipografía, para escribir "en el sitio" sin tocar el DOM de la app */
const editing = ref<{ loc: string; text: string; style: Record<string, string> } | null>(null)
const editor = ref<HTMLElement | null>(null)

/** La tipografía y el color del elemento, escalados si el lienzo está reducido, para que el editor se vea igual que él */
function editorStyle(el: HTMLElement, r: { top: number; left: number; width: number; height: number }) {
  const cs = (el.ownerDocument.defaultView ?? window).getComputedStyle(el)
  const natural = el.getBoundingClientRect().width
  const k = natural > 0 ? r.width / natural : 1
  const px = (v: string) => `${(parseFloat(v) || 0) * k}px`
  const bg = cs.backgroundColor
  return {
    top: `${r.top}px`,
    left: `${r.left}px`,
    width: `${Math.max(r.width, 80)}px`,
    minHeight: `${r.height}px`,
    fontFamily: cs.fontFamily,
    fontSize: px(cs.fontSize),
    fontWeight: cs.fontWeight,
    fontStyle: cs.fontStyle,
    lineHeight: cs.lineHeight === 'normal' ? 'normal' : px(cs.lineHeight),
    letterSpacing: cs.letterSpacing === 'normal' ? 'normal' : px(cs.letterSpacing),
    textAlign: cs.textAlign,
    textTransform: cs.textTransform,
    color: cs.color,
    padding: `${px(cs.paddingTop)} ${px(cs.paddingRight)} ${px(cs.paddingBottom)} ${px(cs.paddingLeft)}`,
    background: bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent' ? '#fff' : bg,
  }
}

async function startEdit() {
  if (!sel.el || !sel.rect || busy.value || editing.value) return
  await load()
  // La instancia de un componente se edita por su slot; un elemento, por su contenido
  const target =
    sel.instanceLoc && instance.value?.text != null
      ? { loc: sel.instanceLoc, text: instance.value.text }
      : sel.loc && node.value?.text != null
        ? { loc: sel.loc, text: node.value.text }
        : null
  if (!target || !sel.el || !sel.rect) {
    message.value = { kind: 'error', text: 'Este elemento no tiene un texto fijo que editar (lleva interpolaciones, otros elementos dentro o es una imagen). Selecciona el elemento que contiene el texto.' }
    return
  }
  editing.value = { ...target, style: editorStyle(sel.el, sel.rect) }
  await nextTick()
  const ed = editor.value
  if (!ed) return
  ed.textContent = target.text
  ed.focus()
  const range = document.createRange()
  range.selectNodeContents(ed)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

function commitEdit() {
  const e = editing.value
  if (!e) return
  const value = (editor.value?.textContent ?? '').replace(/\s+/g, ' ').trim()
  editing.value = null
  if (value !== e.text) setTextAt(e.loc, value)
}

const cancelEdit = () => {
  editing.value = null
}

watch(() => sel.editSignal, () => void startEdit())

// ---------- Props de la instancia ----------

function propValue(p: PropDef) {
  const v = instance.value?.values[p.name]
  return v === undefined ? p.default ?? (p.kind === 'boolean' ? false : null) : v
}
const isExplicit = (p: PropDef) => instance.value?.values[p.name] !== undefined

function setProp(p: PropDef, value: string | boolean | null) {
  if (!sel.instanceLoc || !instance.value) return
  const i = instance.value
  run(
    () => api.setProp(sel.instanceLoc!, p.name, value),
    () =>
      `En ${i.file} (línea ${i.line}), la instancia <${i.name}> tiene :${p.name}="${i.dynamic[p.name]}". ` +
      `Quiero que muestre ${p.name}="${value}" en este caso; adapta la expresión sin romper la lógica actual.`,
  )
}

// ---------- Gestor de tokens ----------

/** El gestor ha escrito en el CSS: los controles del panel vuelven a leer los tokens disponibles */
async function onTokensChanged() {
  tokens.value = await api.tokens()
  history.value = await api.history()
}

// ---------- Historial ----------

const undo = () => run(api.undo)
const redo = () => run(api.redo)

async function copyPrompt() {
  if (!message.value?.agentPrompt) return
  await navigator.clipboard.writeText(message.value.agentPrompt)
  copied.value = true
}

// ---------- Atajos de teclado ----------

function isTyping(e: KeyboardEvent) {
  const t = e.composedPath()[0] as HTMLElement
  return !!t && (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable)
}

function onKey(e: KeyboardEvent) {
  if (isTyping(e)) return
  const k = e.key.toLowerCase()
  const mod = e.metaKey || e.ctrlKey
  if (!mod && k === 'd') {
    sel.open = !sel.open
    sel.picking = sel.open && !sel.el
    if (!sel.open) sel.hover = null
  } else if (!sel.open) {
    return
  } else if (!mod && k === 't') {
    sel.tokens = !sel.tokens
  } else if (sel.tokens && !(mod && k === 'z')) {
    // Con el gestor abierto, él maneja el teclado (Esc, Tab…); aquí solo queda ⌘Z
    return
  } else if (!mod && k === 's') {
    sel.picking = !sel.picking
    sel.hover = null
  } else if (!mod && k === 'l') {
    sel.outline = !sel.outline
    sel.hover = null
  } else if (!mod && k === 'c') {
    sel.code = !sel.code
  } else if (!mod && k === 'enter' && sel.el) {
    // Como en Figma: Enter edita el texto de lo seleccionado
    void startEdit()
  } else if (!mod && (k === 'delete' || k === 'backspace') && sel.el && !busy.value) {
    // Como en Figma: Supr borra lo seleccionado. Se deshace con ⌘Z
    const target = sel.instanceLoc && instance.value ? { loc: sel.instanceLoc, what: `la instancia <${instance.value.name}>`, root: instance.value.isRoot } : sel.loc && node.value ? { loc: sel.loc, what: `el elemento <${node.value.tag}>`, root: node.value.isRoot } : null
    if (!target || target.root) return
    removeElement(target.loc, target.what)
  } else if (k === 'escape') {
    if (sel.picking) sel.picking = false
    else sel.open = false
    sel.hover = null
  } else if (mod && k === 'z') {
    e.preventDefault()
    e.shiftKey ? redo() : undo()
  } else return
  e.preventDefault()
}

onMounted(async () => {
  initSelection(props.host, onKey)
  tokens.value = await api.tokens()
  history.value = await api.history()
})

// ---------- Presentación ----------

const short = (file?: string | null) => file?.split('/').pop() ?? ''

/** Dentro del propio workbench el enlace sobra. Desde la app, abre esta misma página en el modo en vivo. */
const inWorkbench = location.pathname.startsWith(WORKBENCH_PATH)
function openWorkbench() {
  location.href = workbenchUrl(location.pathname + location.search)
}
const swatch = (name: string) => tokens.value?.colorValues[name] ?? 'transparent'
const togglePick = () => {
  sel.picking = !sel.picking
  sel.hover = null
}
const box = (r: { top: number; left: number; width: number; height: number }) => ({
  top: `${r.top}px`,
  left: `${r.left}px`,
  width: `${r.width}px`,
  height: `${r.height}px`,
})
</script>

<template>
  <!-- Recuadros sobre la app -->
  <div v-if="sel.open && sel.hover" class="dsb-box dsb-box--hover" :style="box(sel.hover)">
    <span class="dsb-box__label">{{ sel.hoverLabel }}</span>
  </div>
  <div v-if="sel.open && sel.rect" class="dsb-box dsb-box--selected" :style="box(sel.rect)" />

  <div
    v-if="sel.open && editing"
    ref="editor"
    class="dsb-inline"
    :style="editing.style"
    contenteditable="plaintext-only"
    role="textbox"
    aria-label="Editar el texto del elemento"
    @keydown.enter.prevent.stop="commitEdit"
    @keydown.esc.prevent.stop="cancelEdit"
    @blur="commitEdit"
  />

  <button v-if="!sel.open" class="dsb-fab" title="Abrir panel de diseño (D)" @click="sel.open = true; sel.picking = !sel.el">
    ✦
  </button>

  <Outline v-if="sel.open && sel.outline" :host="host" @move="moveTo" />
  
  <aside v-if="sel.open" class="dsb-panel" aria-label="Design Bridge" :class="{ 'dsb-panel--busy': busy }">
    <header class="dsb-head">
      <div class="dsb-head__actions">
        <a v-if="!inWorkbench" class="dsb-icon dsb-icon--link" :href="WORKBENCH_PATH" title="Abrir en el workbench: árbol de ficheros, componentes sueltos y crear nuevos" aria-label="Abrir en el workbench" @click.prevent="openWorkbench">▤</a>
        <button class="dsb-icon" :class="{ 'dsb-icon--on': sel.picking }" title="Seleccionar elemento (S)" aria-label="Seleccionar elemento" @click="togglePick">⌖</button>
        <button class="dsb-icon" :class="{ 'dsb-icon--on': sel.outline }" title="Esquema de estructura (L)" aria-label="Esquema de estructura" :aria-pressed="sel.outline" @click="sel.outline = !sel.outline">☰</button>
        <button class="dsb-icon" :class="{ 'dsb-icon--on': sel.code }" title="Código (C)" aria-label="Código" :aria-pressed="sel.code" @click="sel.code = !sel.code">‹›</button>
        <button class="dsb-icon" :class="{ 'dsb-icon--on': sel.tokens }" title="Gestor de tokens (T)" aria-label="Gestor de tokens" :aria-pressed="sel.tokens" @click="sel.tokens = !sel.tokens">◐</button>
        <button class="dsb-icon" :disabled="!history.undo" title="Deshacer (⌘Z)" @click="undo">↶</button>
        <button class="dsb-icon" :disabled="!history.redo" title="Rehacer (⇧⌘Z)" @click="redo">↷</button>
        <button class="dsb-icon" title="Cerrar (D)" @click="sel.open = false; sel.picking = false">✕</button>
      </div>
    </header>

    <div v-if="!sel.el" class="dsb-empty">
      <p><b>Haz clic en cualquier elemento</b> de la app para editarlo.</p>
      <p v-if="!inWorkbench"><a class="dsb-link dsb-link--block" :href="WORKBENCH_PATH" @click.prevent="openWorkbench">▤ Abrir en el workbench</a> para ver el árbol de ficheros, abrir un componente suelto o crear uno nuevo.</p>
      <p class="dsb-muted">Los cambios se escriben directamente en el <code>.vue</code>. Atajos: <kbd>S</kbd> seleccionar, <kbd>L</kbd> esquema, <kbd>C</kbd> código,<kbd>Esc</kbd> salir, <kbd>⌘Z</kbd> deshacer.</p>
    </div>

    <div v-else-if="tokens" class="dsb-body">
      <Insert v-if="node" :tag="node.tag" :file="node.file" :tokens="tokens" :busy="busy" @insert="insertElement" />

      <!-- Instancia de componente -->
      <section v-if="instance" class="dsb-section">
        <div class="dsb-section__title">
          <span><span class="dsb-diamond">◆</span> {{ instance.name }}</span>
          <span class="dsb-file">{{ short(instance.file) }}:{{ instance.line }}</span>
        </div>
        <p class="dsb-muted dsb-small">Instancia. Las props se escriben en el componente padre.</p>
        <Arrange
          what="la instancia"
          :is-root="instance.isRoot"
          :index="instance.index"
          :count="instance.count"
          :busy="busy"
          @up="stepElement(sel.instanceLoc!, 'up', `la instancia <${instance.name}>`)"
          @down="stepElement(sel.instanceLoc!, 'down', `la instancia <${instance.name}>`)"
          @remove="removeElement(sel.instanceLoc!, `la instancia <${instance.name}>`)"
        />
        <Fields :tag="instance.name" :text="instance.text" :attrs="[]" :busy="busy" @text="(v) => setTextAt(sel.instanceLoc!, v)" />

        <div v-for="p in instance.props" :key="p.name" class="dsb-row">
          <label class="dsb-label" :class="{ 'dsb-label--default': !isExplicit(p) }" :title="isExplicit(p) ? '' : 'Valor por defecto'">
            {{ p.name }}
          </label>

          <span v-if="instance.dynamic[p.name]" class="dsb-locked" :title="`:${p.name}=&quot;${instance.dynamic[p.name]}&quot;`">
            🔒 <code>{{ instance.dynamic[p.name] }}</code>
          </span>

          <div v-else-if="p.kind === 'enum' && (p.options?.length ?? 0) <= 4" class="dsb-seg">
            <button
              v-for="o in p.options"
              :key="o"
              :class="{ 'dsb-seg--on': propValue(p) === o }"
              @click="setProp(p, o)"
            >{{ o }}</button>
          </div>

          <select v-else-if="p.kind === 'enum'" :value="propValue(p) as string" @change="setProp(p, ($event.target as HTMLSelectElement).value)">
            <option v-for="o in p.options" :key="o" :value="o">{{ o }}</option>
          </select>

          <label v-else-if="p.kind === 'boolean'" class="dsb-switch">
            <input type="checkbox" :checked="!!propValue(p)" @change="setProp(p, ($event.target as HTMLInputElement).checked)" />
            <span />
          </label>

          <input
            v-else-if="p.kind === 'string'"
            class="dsb-text"
            :value="(propValue(p) as string) ?? ''"
            placeholder="—"
            @keydown.enter="($event.target as HTMLInputElement).blur()"
            @change="setProp(p, ($event.target as HTMLInputElement).value || null)"
          />

          <span v-else class="dsb-muted dsb-small">tipo no editable</span>
        </div>
        <p v-if="!instance.props.length" class="dsb-muted dsb-small">
          No encuentro <code>defineProps&lt;{…}&gt;()</code> tipadas en {{ short(instance.componentFile) || 'el componente' }}.
        </p>
      </section>

      <!-- Elemento -->
      <section v-if="node" class="dsb-section">
        <div class="dsb-section__title">
          <span>&lt;{{ node.tag }}&gt;</span>
          <span class="dsb-file">{{ short(node.file) }}:{{ node.line }}</span>
        </div>
        <div class="dsb-badges">
          <button class="dsb-link" @click="selectParent">↑ Elemento padre</button>
          <span v-if="node.inLoop" class="dsb-badge" title="Está dentro de un v-for">afecta a todas las repeticiones</span>
          <span v-if="node.conditional" class="dsb-badge" title="Tiene v-if / v-show">condicional</span>
        </div>

        <Arrange
          what="el elemento"
          :is-root="node.isRoot"
          :index="node.index"
          :count="node.count"
          :busy="busy"
          @up="stepElement(sel.loc!, 'up', `el elemento <${node.tag}>`)"
          @down="stepElement(sel.loc!, 'down', `el elemento <${node.tag}>`)"
          @remove="removeElement(sel.loc!, `el elemento <${node.tag}>`)"
        />

        <div v-if="canRetag" class="dsb-row">
          <label class="dsb-label" for="dsb-tag">Etiqueta</label>
          <select id="dsb-tag" :value="node.tag" title="Cambia la etiqueta en el código: apertura y cierre" @change="setTag(($event.target as HTMLSelectElement).value)">
            <optgroup label="Contenedores">
              <option v-for="t in CONTAINER_TAGS" :key="t" :value="t">&lt;{{ t }}&gt;</option>
            </optgroup>
            <optgroup label="Texto">
              <option v-for="t in TEXT_TAGS" :key="t" :value="t">&lt;{{ t }}&gt;</option>
            </optgroup>
          </select>
        </div>

        <Fields :tag="node.tag" :text="node.text" :attrs="node.attrs" :busy="busy" @text="(v) => setTextAt(sel.loc!, v)" @attr="setAttr" />

        <h4>Layout</h4>
        <div v-for="id in (['px', 'py', 'gap'] as const)" :key="id" class="dsb-row">
          <label class="dsb-label">{{ GROUPS[id].label }}</label>
          <div class="dsb-control">
            <select :value="group(id).value ?? ''" @change="setGroup(id, ($event.target as HTMLSelectElement).value || null)">
              <option value="">—</option>
              <option v-for="o in tokens.spacing" :key="o" :value="o">{{ o }}</option>
            </select>
            <span v-if="group(id).locked" class="dsb-lock" :title="`Viene de: ${group(id).conflicts.join(', ')}`">🔒</span>
          </div>
        </div>

        <h4>Color</h4>
        <div v-for="id in (['bg', 'text-color', 'border-color'] as const)" :key="id" class="dsb-row dsb-row--top">
          <label class="dsb-label">
            {{ GROUPS[id].label }}
            <span v-if="group(id).locked" class="dsb-lock" :title="`Viene de: ${group(id).conflicts.join(', ')}`">🔒</span>
          </label>
          <div class="dsb-swatches">
            <button class="dsb-swatch dsb-swatch--none" :class="{ 'dsb-swatch--on': !group(id).value }" title="ninguno" @click="setGroup(id, null)" />
            <button
              v-for="c in tokens.colors"
              :key="c"
              class="dsb-swatch"
              :class="{ 'dsb-swatch--on': group(id).value === c }"
              :style="{ background: swatch(c) }"
              :title="c"
              @click="setGroup(id, c)"
            />
          </div>
        </div>

        <h4>Texto</h4>
        <div class="dsb-row">
          <label class="dsb-label">
            Tamaño
            <span v-if="group('text-size').locked" class="dsb-lock" :title="`Viene de: ${group('text-size').conflicts.join(', ')}`">🔒</span>
          </label>
          <div class="dsb-seg">
            <button
              v-for="o in tokens.textSizes"
              :key="o"
              :class="{ 'dsb-seg--on': group('text-size').value === o }"
              @click="setGroup('text-size', group('text-size').value === o ? null : o)"
            >{{ o }}</button>
          </div>
        </div>
        <div class="dsb-row">
          <label class="dsb-label">Peso</label>
          <div class="dsb-control">
            <select :value="group('font-weight').value ?? ''" @change="setGroup('font-weight', ($event.target as HTMLSelectElement).value || null)">
              <option value="">—</option>
              <option v-for="o in tokens.fontWeights" :key="o" :value="o">{{ o }}</option>
            </select>
            <span v-if="group('font-weight').locked" class="dsb-lock">🔒</span>
          </div>
        </div>

        <h4>Forma</h4>
        <div class="dsb-row">
          <label class="dsb-label">
            Radio
            <span v-if="group('rounded').locked" class="dsb-lock">🔒</span>
          </label>
          <div class="dsb-seg">
            <button
              v-for="o in ['none', ...tokens.radius]"
              :key="o"
              :class="{ 'dsb-seg--on': group('rounded').value === o }"
              @click="setGroup('rounded', o)"
            >{{ o }}</button>
          </div>
        </div>

        <h4>Clases</h4>
        <div class="dsb-chips">
          <span v-for="c in staticClasses" :key="c" class="dsb-chip" title="En el class estático: editable">
            {{ c }}<button title="Quitar" @click="removeClass(c)">×</button>
          </span>
          <span v-for="c in dynamicClasses" :key="'d-' + c" class="dsb-chip dsb-chip--dynamic" title="Viene de :class, una variante o el padre">
            {{ c }}
          </span>
        </div>
        <p v-if="dynamicClasses.length" class="dsb-muted dsb-small">Las clases punteadas vienen de <code>:class</code>, variantes o el padre: 🔒 indica que el control depende de ellas.</p>
      </section>

      <p v-if="!node && !instance" class="dsb-muted">Este elemento no se puede editar desde aquí.</p>
    </div>

    <!-- Resultado del último cambio -->
    <footer v-if="message" class="dsb-msg" :class="`dsb-msg--${message.kind}`">
      <div class="dsb-msg__text">
        <b v-if="message.kind === 'ok'">✓ Escrito en {{ message.file }}</b>
        <span v-if="message.kind === 'ok'" class="dsb-muted"> · {{ message.text }}</span>
        <span v-else>{{ message.text }}</span>
      </div>
      <button v-if="message.kind === 'ok' && !sel.code" class="dsb-link dsb-small" @click="sel.code = true">Ver el cambio en el código</button>
      <button v-if="message.agentPrompt" class="dsb-agent" @click="copyPrompt">
        {{ copied ? '✓ Copiado: pégalo en tu agente' : 'Copiar instrucción para el agente' }}
      </button>
    </footer>
  </aside>

  <!-- La ventana del código flota por encima del esquema y del panel. v-show y no v-if: cerrar el panel con código sin guardar no tiene que tirarlo -->
  <CodePanel v-show="sel.open" />

  <!-- Va el último para quedar por encima del panel -->
  <TokenManager v-if="sel.open && sel.tokens" @changed="onTokensChanged" @close="sel.tokens = false" />
</template>
