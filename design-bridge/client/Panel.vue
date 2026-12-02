<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { api, type InstanceInfo, type NodeInfo, type PropDef, type ThemeTokens, type WriteResponse } from './api'
import { sel, initSelection, reacquire, selectParent } from './selection'
import { GROUPS, classesInGroup, readGroup, type GroupId } from '../shared/classes'
import Outline from './Outline.vue'
import CodePanel from './CodePanel.vue'
import TokenManager from './TokenManager.vue'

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

async function run(write: () => Promise<WriteResponse>, prompt?: () => string) {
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

  <button v-if="!sel.open" class="dsb-fab" title="Abrir panel de diseño (D)" @click="sel.open = true; sel.picking = !sel.el">
    ✦
  </button>

  <Outline v-if="sel.open && sel.outline" :host="host" />
  <CodePanel v-if="sel.open" />

  <aside v-if="sel.open" class="dsb-panel" :class="{ 'dsb-panel--busy': busy }">
    <header class="dsb-head">
      <strong>Design Bridge</strong>
      <div class="dsb-head__actions">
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
      <p class="dsb-muted">Los cambios se escriben directamente en el <code>.vue</code>. Atajos: <kbd>S</kbd> seleccionar, <kbd>L</kbd> esquema, <kbd>C</kbd> código,<kbd>Esc</kbd> salir, <kbd>⌘Z</kbd> deshacer.</p>
    </div>

    <div v-else-if="tokens" class="dsb-body">
      <!-- Instancia de componente -->
      <section v-if="instance" class="dsb-section">
        <div class="dsb-section__title">
          <span><span class="dsb-diamond">◆</span> {{ instance.name }}</span>
          <span class="dsb-file">{{ short(instance.file) }}:{{ instance.line }}</span>
        </div>
        <p class="dsb-muted dsb-small">Instancia. Las props se escriben en el componente padre.</p>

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

  <!-- Va el último para quedar por encima del panel -->
  <TokenManager v-if="sel.open && sel.tokens" @changed="onTokensChanged" @close="sel.tokens = false" />
</template>
