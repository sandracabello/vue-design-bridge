<script setup lang="ts">
import { ref } from 'vue'
import { api, type AttrInfo } from './api'
import { MAX_IMAGE_BYTES } from '../shared/tags'

/**
 * El contenido de un elemento y sus atributos sencillos (alt, src, href, title…). Solo lo que es un
 * valor fijo: si viene de una interpolación o de una expresión, se muestra bloqueado (lo decide el código).
 */
const props = defineProps<{ text: string | null; attrs: AttrInfo[]; tag: string; busy: boolean }>()
const emit = defineEmits<{ text: [value: string]; attr: [name: string, value: string | null] }>()

const LABELS: Record<string, string> = {
  alt: 'Descripción',
  src: 'Imagen',
  href: 'Enlace',
  title: 'Título',
  'aria-label': 'Etiqueta ARIA',
  placeholder: 'Placeholder',
}
const HINTS: Record<string, string> = {
  alt: 'alt: lo que lee un lector de pantalla. Vacío si la imagen es decorativa',
  src: 'src: ruta de la imagen',
  href: 'href: a dónde lleva',
  title: 'title: texto de ayuda al pasar el ratón',
  'aria-label': 'aria-label: nombre accesible cuando no hay texto visible',
  placeholder: 'placeholder: texto de ejemplo del campo',
}

const error = ref('')
const uploading = ref(false)

const onText = (e: Event) => {
  const el = e.target as HTMLInputElement
  if (el.value !== props.text) emit('text', el.value)
}
const onAttr = (a: AttrInfo, e: Event) => {
  const el = e.target as HTMLInputElement
  if (el.value === a.value) return
  emit('attr', a.name, a.name === 'alt' ? el.value : el.value || null)
}
const commit = (e: KeyboardEvent) => (e.target as HTMLInputElement).blur()

const toBase64 = (f: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''))
    r.onerror = () => reject(new Error('No he podido leer el fichero.'))
    r.readAsDataURL(f)
  })

/** Sustituye la imagen: sube el fichero nuevo a public/images y apunta el src a él */
async function replaceImage(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  error.value = ''
  if (!file) return
  if (file.size > MAX_IMAGE_BYTES) {
    error.value = `La imagen pesa ${(file.size / 1048576).toFixed(1)} MB; el máximo son ${MAX_IMAGE_BYTES / 1048576} MB.`
    return
  }
  uploading.value = true
  try {
    const up = await api.uploadAsset(file.name, await toBase64(file))
    if (up.ok) emit('attr', 'src', up.src)
    else error.value = up.reason
  } catch (err) {
    error.value = (err as Error).message
  } finally {
    uploading.value = false
  }
}
</script>

<template>
  <div v-if="text !== null || attrs.length" class="dsb-fields">
    <div v-if="text !== null" class="dsb-row">
      <label class="dsb-label" for="dsb-f-text">Contenido</label>
      <input id="dsb-f-text" class="dsb-text" :value="text" maxlength="200" :disabled="busy" title="El texto del elemento. Se escribe al salir del campo o con Enter" @change="onText" @keydown.enter="commit" />
    </div>

    <div v-for="a in attrs" :key="a.name" class="dsb-row">
      <label class="dsb-label" :for="`dsb-f-${a.name}`" :title="HINTS[a.name]">{{ LABELS[a.name] ?? a.name }}</label>
      <span v-if="a.dynamic" class="dsb-locked" :title="`:${a.name} viene de una expresión`">🔒 <code>:{{ a.name }}</code></span>
      <input v-else :id="`dsb-f-${a.name}`" class="dsb-text" :value="a.value" :placeholder="a.name === 'alt' ? 'vacío = decorativa' : '—'" :disabled="busy" @change="onAttr(a, $event)" @keydown.enter="commit" />
    </div>

    <div v-if="tag === 'img'" class="dsb-row">
      <label class="dsb-label" for="dsb-f-replace">Reemplazar</label>
      <input id="dsb-f-replace" class="dsb-file-input" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/avif,image/svg+xml" :disabled="busy || uploading" @change="replaceImage" />
    </div>
    <p v-if="error" class="dsb-insert__error" role="alert">{{ error }}</p>
  </div>
</template>
