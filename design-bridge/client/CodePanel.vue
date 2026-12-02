<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { api, type SourceInfo } from './api'
import { sel } from './selection'
import { createCodeEditor, markedLines, type CodeEditor } from './codeEditor'

/**
 * Visor de código (solo lectura) en la parte de abajo. Enseña el archivo .vue del
 * elemento seleccionado con su rango de líneas resaltado y, tras cada escritura,
 * la línea que ha cambiado. El código lo pinta CodeMirror (ver codeEditor.ts);
 * no es un editor: el código se cambia desde el panel.
 */

type TabId = 'element' | 'instance'
const which = ref<TabId>('element')
const source = ref<SourceInfo | null>(null)
const error = ref<string | null>(null)
const editorHost = ref<HTMLElement | null>(null)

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

onMounted(() => import.meta.hot?.on('vite:afterUpdate', load))
onBeforeUnmount(() => import.meta.hot?.off('vite:afterUpdate', load))

// ---------- Editor (CodeMirror) ----------

const changedLine = computed(() => (sel.change && source.value && sel.change.file === source.value.file ? sel.change.line : undefined))
const hasDiff = computed(() => !!sel.change && sel.change.before !== undefined && sel.change.before !== sel.change.after)

let editor: CodeEditor | null = null

function paint() {
  const s = source.value
  if (!editor || !s) return
  editor.show(s.code, markedLines(s, changedLine.value, s.code.split('\n').length))
}

// El contenedor solo existe cuando hay código que enseñar: se crea y se destruye con él
watch(
  editorHost,
  (el) => {
    editor?.destroy()
    editor = el ? createCodeEditor(el) : null
    paint()
  },
  { flush: 'post' },
)
watch([source, changedLine], paint, { flush: 'post' })
onBeforeUnmount(() => editor?.destroy())
</script>

<template>
  <section class="dsb-code" :class="{ 'dsb-code--open': sel.code, 'dsb-code--no-outline': !sel.outline }" aria-label="Código">
    <div class="dsb-code-bar">
      <button class="dsb-code-toggle" :aria-expanded="sel.code" aria-controls="dsb-code-body" @click="sel.code = !sel.code">
        <span aria-hidden="true">{{ sel.code ? '▾' : '▴' }}</span> Código
      </button>

      <template v-if="sel.code">
        <div class="dsb-code-tabs" role="tablist" aria-label="Archivo a mostrar">
          <button
            v-for="t in tabs"
            :key="t.id"
            class="dsb-code-tab"
            role="tab"
            :aria-selected="current?.id === t.id"
            :title="`${t.role} · ${t.loc}`"
            @click="which = t.id"
          >
            <span class="dsb-muted">{{ t.role }}</span> {{ t.file }}
          </button>
        </div>
        <span v-if="source" class="dsb-file dsb-code-where">{{ source.file }}:{{ source.line }}</span>
      </template>
    </div>

    <div v-if="sel.code" id="dsb-code-body" class="dsb-code-body">
      <p v-if="!current" class="dsb-code-empty">Selecciona un elemento para ver su código.</p>
      <p v-else-if="error" class="dsb-code-empty" role="alert">{{ error }}</p>

      <template v-else-if="source">
        <div v-if="sel.change" class="dsb-code-change">
          <span>
            <b>Último cambio</b> · {{ sel.change.label }}
            <span class="dsb-muted"> · {{ sel.change.file }}<template v-if="sel.change.line">:{{ sel.change.line }}</template></span>
          </span>
          <pre v-if="hasDiff" class="dsb-diff"><span class="dsb-del">- {{ sel.change.before }}</span>
<span class="dsb-add">+ {{ sel.change.after }}</span></pre>
        </div>

        <p v-if="!source.found" class="dsb-code-warn">
          El archivo ha cambiado y ya no encuentro el elemento en esa posición. Vuelve a seleccionarlo.
        </p>

        <div ref="editorHost" class="dsb-code-editor" />
      </template>
    </div>
  </section>
</template>
