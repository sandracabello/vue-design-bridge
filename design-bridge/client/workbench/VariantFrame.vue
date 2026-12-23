<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import type { WorkbenchFile } from '../../server/files'
import type { PropValues } from './samples'

/**
 * Un componente renderizado con unas props concretas, en un iframe de la página de render del
 * lienzo. Lo usan la rejilla de variantes y la matriz de props. Carga de forma perezosa, recibe las
 * props por `postMessage` (y las vuelve a recibir si cambian) y ajusta su altura al contenido.
 */
const props = defineProps<{ file: WorkbenchFile; values: PropValues; slotText: string; title: string }>()

const MIN_HEIGHT = 80
const MAX_HEIGHT = 600

const src = () => `/__design-bridge/render?file=${encodeURIComponent(props.file.file)}&module=${encodeURIComponent(props.file.url)}`

const frame = ref<HTMLIFrameElement | null>(null)
const height = ref(MIN_HEIGHT)
let observer: ResizeObserver | undefined

function send() {
  frame.value?.contentWindow?.postMessage({ type: 'dsb:props', props: { ...props.values }, slot: props.slotText }, location.origin)
}
watch(() => [props.values, props.slotText], send, { deep: true })

function onLoad() {
  send()
  const doc = frame.value?.contentDocument
  if (!doc) return
  observer?.disconnect()
  observer = new ResizeObserver(() => {
    height.value = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.ceil(doc.documentElement.offsetHeight)))
  })
  observer.observe(doc.documentElement)
}

onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <iframe ref="frame" class="vg__frame" loading="lazy" :src="src()" :title="title" :style="{ height: `${height}px` }" @load="onLoad" />
</template>
