<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { api, type InsertInput, type ThemeTokens, type WorkbenchFile } from './api'
import { CONTAINER_TAGS, MAX_IMAGE_BYTES, TEXT_TAGS, type Placement } from '../shared/tags'
import { insertState as st } from './insertState'

/**
 * Paleta para añadir elementos al diseño, con el vocabulario de Figma (Frame, Texto, Imagen,
 * Rectángulo). Cada herramienta se traduce a HTML + Tailwind: un Frame es un contenedor flex, un
 * Rectángulo un div con relleno. Lo que se coloca va dentro del elemento seleccionado o a su lado:
 * en una app Vue se maqueta por flujo, no por coordenadas.
 */

const props = defineProps<{ tag: string; file: string; tokens: ThemeTokens; busy: boolean }>()
/** El panel hace la escritura (y el refresco): aquí solo se decide qué elemento es */
const emit = defineEmits<{ insert: [input: InsertInput & { position: Placement }] }>()

type Tool = 'frame' | 'text' | 'image' | 'rect' | 'component'
const TOOLS: { id: Tool; label: string; hint: string }[] = [
  { id: 'frame', label: 'Frame', hint: 'Contenedor con layout automático (flex)' },
  { id: 'text', label: 'Texto', hint: 'Título, párrafo, enlace, botón…' },
  { id: 'image', label: 'Imagen', hint: 'Sube una imagen a public/images y la inserta' },
  { id: 'rect', label: 'Rectángulo', hint: 'Una forma con relleno' },
  { id: 'component', label: 'Componente', hint: 'Una instancia de un componente del proyecto, con su import' },
]
const PLACES: { id: Placement; label: string; hint: string }[] = [
  { id: 'inside', label: 'Dentro', hint: 'Como último hijo del elemento seleccionado' },
  { id: 'before', label: 'Antes', hint: 'Justo encima del elemento seleccionado, al mismo nivel' },
  { id: 'after', label: 'Después', hint: 'Justo debajo del elemento seleccionado, al mismo nivel' },
]

/** Etiquetas que no admiten hijos: a su lado sí se puede poner algo, dentro no */
const NO_CHILDREN = ['img', 'input', 'br', 'hr', 'textarea', 'select', 'video', 'audio', 'canvas', 'svg']
const canInside = computed(() => !NO_CHILDREN.includes(props.tag))

/** Sobre una etiqueta que no admite hijos (una imagen), «dentro» no tiene sentido: se pasa a «después» */
watch(canInside, (ok) => {
  if (!ok && st.place === 'inside') st.place = 'after'
}, { immediate: true })

// ---------- Componentes del proyecto ----------

const files = ref<WorkbenchFile[]>([])
const filesError = ref('')

/**
 * Los componentes (no las vistas, que son páginas enteras) menos el propio archivo y el `App.vue` raíz,
 * que nadie querría poner dentro de una página, agrupados por carpeta
 */
const groups = computed(() => {
  const byFolder = new Map<string, WorkbenchFile[]>()
  for (const f of files.value) {
    if (f.kind !== 'component' || f.file === props.file || f.name === 'App') continue
    byFolder.set(f.folder, [...(byFolder.get(f.folder) ?? []), f])
  }
  return [...byFolder].sort(([a], [b]) => a.localeCompare(b))
})
const everyComponent = computed(() => groups.value.flatMap(([, list]) => list))

/** Se vuelve a pedir la lista cada vez que se elige la herramienta: los componentes pueden haber cambiado */
async function loadFiles() {
  filesError.value = ''
  try {
    files.value = (await api.files()).files
  } catch (e) {
    filesError.value = (e as Error).message
  }
}
watch(() => [st.tool, st.open] as const, ([tool, open]) => {
  if (tool === 'component' && open) void loadFiles()
}, { immediate: true })

const chosen = computed(() => everyComponent.value.find((f) => f.file === st.component) ?? everyComponent.value[0] ?? null)

const text = ref('Texto')
const alt = ref('')
const file = ref<File | null>(null)
/** El color elegido; mientras no se haya elegido ninguno, el de marca (`primary`) si el tema lo tiene, y si no el primero */
const rectColor = computed({
  get: () => st.rectColor || (props.tokens.colors.includes('primary') ? 'primary' : props.tokens.colors[0]) || '',
  set: (v: string) => (st.rectColor = v),
})
const error = ref('')
const working = ref(false)

const disabled = computed(() => props.busy || working.value)

/** Un Frame es un contenedor flex; el padding hace que, aunque esté vacío, se pueda ver y seleccionar */
const frameClasses = () => ['flex', st.frameDir === 'col' ? 'flex-col' : 'flex-row', 'gap-4', 'p-4']

function rectClasses() {
  const t = props.tokens
  const radius = t.radius.includes('lg') ? 'lg' : t.radius[0]
  return ['h-24', 'w-full', ...(rectColor.value ? [`bg-${rectColor.value}`] : []), ...(radius ? [`rounded-${radius}`] : [])]
}

function onFile(e: Event) {
  error.value = ''
  const f = (e.target as HTMLInputElement).files?.[0] ?? null
  if (f && f.size > MAX_IMAGE_BYTES) {
    error.value = `La imagen pesa ${(f.size / 1048576).toFixed(1)} MB; el máximo son ${MAX_IMAGE_BYTES / 1048576} MB.`
    file.value = null
    return
  }
  file.value = f
}

/** El contenido del fichero en base64, sin el prefijo `data:…;base64,` */
const toBase64 = (f: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''))
    r.onerror = () => reject(new Error('No he podido leer el fichero.'))
    r.readAsDataURL(f)
  })

async function insert() {
  error.value = ''
  const position = st.place
  if (st.tool === 'frame') return emit('insert', { tag: st.frameTag, classes: frameClasses(), position })
  if (st.tool === 'text') return emit('insert', { tag: st.textTag, text: text.value, position })
  if (st.tool === 'rect') return emit('insert', { tag: 'div', classes: rectClasses(), position })
  if (st.tool === 'component') {
    if (!chosen.value) {
      error.value = 'No hay ningún componente que insertar.'
      return
    }
    return emit('insert', { component: chosen.value.file, position })
  }

  if (!file.value) {
    error.value = 'Elige primero una imagen.'
    return
  }
  working.value = true
  try {
    const up = await api.uploadAsset(file.value.name, await toBase64(file.value))
    if (!up.ok) {
      error.value = up.reason
      return
    }
    emit('insert', { tag: 'img', src: up.src, alt: alt.value, classes: ['w-fit', 'max-w-full'], position })
    file.value = null
    alt.value = ''
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    working.value = false
  }
}

const swatch = (name: string) => props.tokens.colorValues[name] ?? 'transparent'
const placeLabel = computed(() => PLACES.find((p) => p.id === st.place)!.label.toLowerCase())
</script>

<template>
  <section class="dsb-section dsb-insert" aria-label="Insertar">
    <button class="dsb-insert__head" :aria-expanded="st.open" aria-controls="dsb-insert-body" @click="st.open = !st.open">
      <span><span class="dsb-insert__chev" aria-hidden="true">{{ st.open ? '▾' : '▸' }}</span> Insertar</span>
      <span v-if="st.open" class="dsb-file">{{ placeLabel }} de &lt;{{ tag }}&gt;</span>
    </button>

    <div v-show="st.open" id="dsb-insert-body">
    <div class="dsb-tools" role="group" aria-label="Qué insertar">
      <button
        v-for="t in TOOLS"
        :key="t.id"
        class="dsb-tool"
        :class="{ 'dsb-tool--on': st.tool === t.id }"
        :title="t.hint"
        :aria-pressed="st.tool === t.id"
        @click="st.tool = t.id; error = ''"
      >{{ t.label }}</button>
    </div>

    <div class="dsb-row">
      <label class="dsb-label">Colocar</label>
      <div class="dsb-seg" role="group" aria-label="Dónde colocarlo">
        <button
          v-for="p in PLACES"
          :key="p.id"
          :class="{ 'dsb-seg--on': st.place === p.id }"
          :disabled="p.id === 'inside' && !canInside"
          :title="p.id === 'inside' && !canInside ? `<${tag}> no puede tener hijos` : p.hint"
          @click="st.place = p.id"
        >{{ p.label }}</button>
      </div>
    </div>

    <template v-if="st.tool === 'frame'">
      <div class="dsb-row">
        <label class="dsb-label" for="dsb-ins-frame-tag">Etiqueta</label>
        <select id="dsb-ins-frame-tag" v-model="st.frameTag">
          <option v-for="t in CONTAINER_TAGS" :key="t" :value="t">&lt;{{ t }}&gt;</option>
        </select>
      </div>
      <div class="dsb-row">
        <label class="dsb-label">Dirección</label>
        <div class="dsb-seg" role="group" aria-label="Dirección del layout">
          <button :class="{ 'dsb-seg--on': st.frameDir === 'col' }" @click="st.frameDir = 'col'">Columna</button>
          <button :class="{ 'dsb-seg--on': st.frameDir === 'row' }" @click="st.frameDir = 'row'">Fila</button>
        </div>
      </div>
    </template>

    <template v-else-if="st.tool === 'text'">
      <div class="dsb-row">
        <label class="dsb-label" for="dsb-ins-text-tag">Etiqueta</label>
        <select id="dsb-ins-text-tag" v-model="st.textTag">
          <option v-for="t in TEXT_TAGS" :key="t" :value="t">&lt;{{ t }}&gt;</option>
        </select>
      </div>
      <div class="dsb-row">
        <label class="dsb-label" for="dsb-ins-text">Contenido</label>
        <input id="dsb-ins-text" v-model="text" class="dsb-text" maxlength="200" @keydown.enter="insert" />
      </div>
    </template>

    <template v-else-if="st.tool === 'image'">
      <div class="dsb-row">
        <label class="dsb-label" for="dsb-ins-file">Fichero</label>
        <input id="dsb-ins-file" class="dsb-file-input" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/avif,image/svg+xml" @change="onFile" />
      </div>
      <div class="dsb-row">
        <label class="dsb-label" for="dsb-ins-alt">Descripción</label>
        <input id="dsb-ins-alt" v-model="alt" class="dsb-text" maxlength="200" placeholder="alt (vacío si es decorativa)" @keydown.enter="insert" />
      </div>
    </template>

    <template v-else-if="st.tool === 'component'">
      <div class="dsb-row">
        <label class="dsb-label" for="dsb-ins-comp">Componente</label>
        <select id="dsb-ins-comp" :value="chosen?.file ?? ''" :disabled="!everyComponent.length" @change="st.component = ($event.target as HTMLSelectElement).value">
          <optgroup v-for="[folder, list] in groups" :key="folder" :label="folder">
            <option v-for="f in list" :key="f.file" :value="f.file">{{ f.name }}</option>
          </optgroup>
        </select>
      </div>
      <p v-if="filesError" class="dsb-insert__error" role="alert">{{ filesError }}</p>
      <p v-else-if="!everyComponent.length" class="dsb-muted dsb-small">No hay otros componentes en el proyecto. Crea uno con «+ Nuevo» en el workbench.</p>
      <p v-else class="dsb-muted dsb-small">Se escribe <code>&lt;{{ chosen?.name }} /&gt;</code> y su <code>import</code> en este archivo. Sus props se editan después, en la sección de la instancia.</p>
    </template>

    <div v-else class="dsb-row dsb-row--top">
      <label class="dsb-label">Relleno</label>
      <div class="dsb-swatches">
        <button
          v-for="c in tokens.colors"
          :key="c"
          class="dsb-swatch"
          :class="{ 'dsb-swatch--on': rectColor === c }"
          :style="{ background: swatch(c) }"
          :title="c"
          :aria-label="c"
          :aria-pressed="rectColor === c"
          @click="rectColor = c"
        />
      </div>
    </div>

    <p v-if="error" class="dsb-insert__error" role="alert">{{ error }}</p>
    <button class="dsb-insert__go" :disabled="disabled" @click="insert">
      {{ working ? 'Subiendo…' : `Insertar ${TOOLS.find((t) => t.id === st.tool)!.label.toLowerCase()}` }}
    </button>
    <p v-if="st.tool === 'image'" class="dsb-muted dsb-small">La imagen se copia a <code>public/images/</code>. Al deshacer se quita el <code>&lt;img&gt;</code>, pero el fichero se queda.</p>
    </div>
  </section>
</template>
