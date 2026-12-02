<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'

export interface Candidate {
  name: string
  /** Valor tal como está escrito */
  value: string
  /** Valor final tras seguir los alias (para la muestra de color) */
  resolved: string
  source: 'own' | 'tailwind'
}

const props = defineProps<{
  title: string
  candidates: Candidate[]
  /** Token al que apunta ahora, para marcarlo */
  current: string | null
  isColor: boolean
}>()
const emit = defineEmits<{ pick: [name: string]; close: [] }>()

const LIMIT = 80
const query = ref('')
const search = ref<HTMLInputElement>()

const matches = computed(() => {
  const terms = query.value.toLowerCase().split(/\s+/).filter(Boolean)
  return props.candidates.filter((c) => terms.every((t) => c.name.includes(t)))
})
const own = computed(() => matches.value.filter((c) => c.source === 'own').slice(0, LIMIT))
const tailwind = computed(() => matches.value.filter((c) => c.source === 'tailwind').slice(0, LIMIT))
const hidden = computed(() => matches.value.length - own.value.length - tailwind.value.length)

onMounted(() => nextTick(() => search.value?.focus()))
</script>

<template>
  <div class="dsb-tk-scrim" @mousedown.self="emit('close')">
    <div class="dsb-tk-picker" role="dialog" aria-modal="true" aria-labelledby="dsb-tk-picker-title">
      <header class="dsb-tk-picker__head">
        <strong id="dsb-tk-picker-title">{{ title }}</strong>
        <button class="dsb-icon" aria-label="Cerrar selector" @click="emit('close')">✕</button>
      </header>

      <input
        ref="search"
        v-model="query"
        class="dsb-tk-input dsb-tk-search"
        type="search"
        placeholder="Buscar, por ejemplo: blue 500"
        aria-label="Buscar token"
      />
      <p class="dsb-tk-count" role="status">
        {{ matches.length }} {{ matches.length === 1 ? 'resultado' : 'resultados' }}<template v-if="hidden > 0"> · escribe para filtrar (se muestran {{ LIMIT }} por grupo)</template>
      </p>

      <div class="dsb-tk-picker__list">
        <template v-for="g in [{ label: 'Tus tokens', items: own }, { label: 'Tailwind', items: tailwind }]" :key="g.label">
          <template v-if="g.items.length">
            <h3 class="dsb-tk-picker__group">{{ g.label }}</h3>
            <ul>
              <li v-for="c in g.items" :key="c.name">
                <button class="dsb-tk-option" :aria-current="c.name === current ? 'true' : undefined" @click="emit('pick', c.name)">
                  <span v-if="isColor" class="dsb-tk-sw" :style="{ background: c.resolved }" aria-hidden="true" />
                  <span class="dsb-tk-option__name">{{ c.name }}</span>
                  <span class="dsb-tk-option__value">{{ c.value }}</span>
                </button>
              </li>
            </ul>
          </template>
        </template>
        <p v-if="!matches.length" class="dsb-muted dsb-tk-none">Ningún token coincide con «{{ query }}».</p>
      </div>
    </div>
  </div>
</template>
