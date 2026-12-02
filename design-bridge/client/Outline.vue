<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { api, type InstanceBrief } from './api'
import { sel, select, hoverElement, targetDocument } from './selection'
import { branchPaths, buildOutline, fileOf, flattenOutline, instanceLocs, pathTo, propChips, type OutlineNode, type OutlineRow } from './outline'
import type { Placement } from '../shared/tags'

const props = defineProps<{ host: HTMLElement }>()
/** El panel hace la escritura: aquí solo se decide qué se arrastra y dónde se suelta */
const emit = defineEmits<{ move: [loc: string, target: string, position: Placement] }>()

// Los nodos guardan elementos del DOM: shallowRef evita envolverlos en proxies
const tree = shallowRef<OutlineNode[]>([])
/** Lo que la persona ha plegado (false) o desplegado (true) a mano; el resto sigue el valor por defecto */
const overrides = reactive(new Map<string, boolean>())
const briefs = reactive<Record<string, InstanceBrief>>({})
const list = ref<HTMLElement | null>(null)

// ---------- Datos de las instancias (nombre y props escritas) ----------

const requested = new Set<string>()

async function loadBriefs() {
  const missing = instanceLocs(tree.value).filter((l) => !requested.has(l))
  if (!missing.length) return
  missing.forEach((l) => requested.add(l))
  try {
    const res = await api.instances(missing)
    if (res.instances) Object.assign(briefs, res.instances)
    else missing.forEach((l) => requested.delete(l))
  } catch {
    missing.forEach((l) => requested.delete(l)) // se reintenta en la siguiente reconstrucción
  }
}

function brief(n: OutlineNode) {
  const b = n.instanceLoc ? briefs[n.instanceLoc] : undefined
  return b && 'name' in b ? b : null
}

// ---------- Filas ----------

const shortFile = (file: string | null) => file?.split('/').pop() ?? ''

const view = computed(() =>
  flattenOutline(tree.value, overrides).map((row: OutlineRow) => {
    const { node } = row
    const b = brief(node)
    const { chips, more } = b ? propChips(b.values, b.dynamic) : { chips: [], more: 0 }
    const label = b?.name ?? node.tag
    // El archivo y la etiqueta real salen en el tooltip, no en la fila
    const title = `${node.instanceLoc && label !== node.tag ? `${label} · ` : ''}<${node.tag}> en ${shortFile(node.file)}`
    return { ...row, label, title, chips, more }
  }),
)

// ---------- Reconstrucción ----------

function rebuild() {
  tree.value = buildOutline(targetDocument().body, props.host)
  void loadBriefs()
}

let timer: number | undefined
const schedule = () => {
  window.clearTimeout(timer)
  timer = window.setTimeout(rebuild, 80)
}

/** Tras un cambio en caliente las ubicaciones pueden haber cambiado: se vuelven a pedir las props */
const onHot = () => {
  for (const k of Object.keys(briefs)) delete briefs[k]
  requested.clear()
  schedule()
}

let observer: MutationObserver | undefined

/** Observa el body del documento de la app: el de la propia página o el del iframe del lienzo */
function observe() {
  observer?.disconnect()
  // El panel vive en un Shadow DOM: sus propios cambios no llegan a este observador
  observer = new MutationObserver(schedule)
  observer.observe(targetDocument().body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['data-dsb', 'data-dsb-c'],
  })
}

onMounted(() => {
  rebuild()
  observe()
  import.meta.hot?.on('vite:afterUpdate', onHot)
})

// Si el lienzo carga otro documento, el esquema se reconstruye y se vuelve a observar
watch(() => sel.docRevision, () => {
  observe()
  rebuild()
})
onBeforeUnmount(() => {
  observer?.disconnect()
  window.clearTimeout(timer)
  import.meta.hot?.off('vite:afterUpdate', onHot)
  hoverElement(null)
})

// ---------- Selección ----------

/** Al seleccionar (en la página o en el esquema), se despliegan los ancestros y se muestra la fila */
watch(
  () => sel.el,
  async (el) => {
    const chain = pathTo(tree.value, el)
    if (!chain) return
    for (const n of chain.slice(0, -1)) overrides.set(n.path, true)
    await nextTick()
    list.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  },
)

// ---------- Arrastrar para mover ----------

/** Lo que se mueve al arrastrar una fila: la instancia (`<Componente>` en el padre) o, si no lo es, el elemento */
const moveLoc = (n: OutlineNode) => n.instanceLoc ?? n.loc

let drag: OutlineNode | null = null
const dragging = ref<string | null>(null)
const drop = reactive<{ path: string | null; position: Placement | null }>({ path: null, position: null })

/** Solo se ofrece soltar donde se puede: en el mismo archivo y no dentro de sí mismo. El servidor comprueba el resto. */
function canDrop(target: OutlineNode) {
  if (!drag) return false
  const from = moveLoc(drag)
  const to = moveLoc(target)
  return !!from && !!to && from !== to && fileOf(from) === fileOf(to) && !drag.el.contains(target.el)
}

/** Tercio de arriba: antes. Tercio de abajo: después. En medio: dentro. */
function zone(e: DragEvent): Placement {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const y = (e.clientY - r.top) / r.height
  return y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'inside'
}

function clearDrag() {
  drag = null
  dragging.value = null
  drop.path = null
  drop.position = null
}

function onDragStart(e: DragEvent, n: OutlineNode) {
  const loc = moveLoc(n)
  if (!loc || !e.dataTransfer) return e.preventDefault()
  drag = n
  dragging.value = n.path
  e.dataTransfer.effectAllowed = 'move'
  e.dataTransfer.setData('text/plain', loc)
}

function onDragOver(e: DragEvent, n: OutlineNode) {
  if (!canDrop(n)) {
    drop.path = null
    return
  }
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  drop.path = n.path
  drop.position = zone(e)
}

function onDragLeave(e: DragEvent, n: OutlineNode) {
  if (drop.path === n.path && !(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) drop.path = null
}

function onDrop(e: DragEvent, n: OutlineNode) {
  e.preventDefault()
  if (!drag || !canDrop(n)) return clearDrag()
  const loc = moveLoc(drag)!
  const target = moveLoc(n)!
  const position = zone(e)
  clearDrag()
  emit('move', loc, target, position)
}

const pick = (n: OutlineNode) => select(n.el)
const setOpen = (row: OutlineRow, open: boolean) => overrides.set(row.node.path, open)
const setAll = (open: boolean) => branchPaths(tree.value).forEach((p) => overrides.set(p, open))

function onRowKey(e: KeyboardEvent, row: OutlineRow) {
  const k = e.key
  if (k === 'Enter' || k === ' ') pick(row.node)
  else if (k === 'ArrowRight' && row.hasChildren) setOpen(row, true)
  else if (k === 'ArrowLeft' && row.hasChildren) setOpen(row, false)
  else if (k === 'ArrowDown' || k === 'ArrowUp') {
    const items = [...(list.value?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])]
    items[items.indexOf(e.currentTarget as HTMLElement) + (k === 'ArrowDown' ? 1 : -1)]?.focus()
  } else return
  e.preventDefault()
}
</script>

<template>
  <aside class="dsb-outline" aria-label="Esquema de estructura">
    <header class="dsb-ol-head">
      <strong>Estructura</strong>
      <div class="dsb-head__actions">
        <button class="dsb-icon" title="Desplegar todo" aria-label="Desplegar todo" @click="setAll(true)">⊞</button>
        <button class="dsb-icon" title="Plegar todo" aria-label="Plegar todo" @click="setAll(false)">⊟</button>
      </div>
    </header>

    <div ref="list" class="dsb-ol-list" role="tree" aria-label="Elementos de la página">
      <div
        v-for="r in view"
        :key="r.node.path"
        class="dsb-ol-row"
        :class="{
          'dsb-ol-row--selected': r.node.el === sel.el,
          'dsb-ol-row--dragging': dragging === r.node.path,
          'dsb-ol-row--drop-before': drop.path === r.node.path && drop.position === 'before',
          'dsb-ol-row--drop-inside': drop.path === r.node.path && drop.position === 'inside',
          'dsb-ol-row--drop-after': drop.path === r.node.path && drop.position === 'after',
        }"
        :draggable="!!moveLoc(r.node)"
        role="treeitem"
        tabindex="0"
        :title="r.title"
        :aria-level="r.depth + 1"
        :aria-selected="r.node.el === sel.el"
        :aria-expanded="r.hasChildren ? r.open : undefined"
        @click="pick(r.node)"
        @keydown="onRowKey($event, r)"
        @dragstart="onDragStart($event, r.node)"
        @dragover="onDragOver($event, r.node)"
        @dragleave="onDragLeave($event, r.node)"
        @drop="onDrop($event, r.node)"
        @dragend="clearDrag"
        @mouseenter="hoverElement(r.node.el)"
        @mouseleave="hoverElement(null)"
      >
        <div class="dsb-ol-main">
          <span class="dsb-ol-indent" :style="{ width: `${r.depth * 14}px` }" aria-hidden="true" />
          <button
            v-if="r.hasChildren"
            class="dsb-ol-chev"
            tabindex="-1"
            :aria-label="r.open ? 'Plegar' : 'Desplegar'"
            @click.stop="setOpen(r, !r.open)"
          >{{ r.open ? '▾' : '▸' }}</button>
          <span v-else class="dsb-ol-chev" aria-hidden="true" />

          <span v-if="r.node.instanceLoc" class="dsb-diamond" aria-label="Instancia de componente">◆</span>
          <span class="dsb-ol-name">{{ r.label }}</span>
          <span v-if="r.node.text" class="dsb-ol-text">“{{ r.node.text }}”</span>
        </div>

        <div v-if="r.chips.length" class="dsb-ol-props" :style="{ paddingLeft: `${r.depth * 14 + 21}px` }">
          <span
            v-for="c in r.chips"
            :key="c.text"
            class="dsb-ol-prop"
            :class="{ 'dsb-ol-prop--dynamic': c.dynamic }"
            :title="c.dynamic ? 'Enlazada a una expresión: no se edita desde el panel' : 'Prop escrita en la instancia'"
          >{{ c.text }}</span>
          <span v-if="r.more" class="dsb-ol-more">+{{ r.more }} más</span>
        </div>
      </div>

      <p v-if="!view.length" class="dsb-ol-empty">No hay elementos anotados en la página.</p>
    </div>
  </aside>
</template>
