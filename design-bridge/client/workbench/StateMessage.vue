<script setup lang="ts">
/**
 * Estado vacío, de error o informativo: un icono en un círculo, un título corto, un detalle y,
 * si hace falta, acciones para salir de él (reintentar, borrar la búsqueda…).
 */
defineProps<{
  icon: 'folder' | 'search' | 'alert' | 'component'
  tone?: 'accent' | 'neutral' | 'danger'
  title: string
  /** Los errores se anuncian como alerta; el resto, como estado */
  role?: 'status' | 'alert'
}>()
</script>

<template>
  <div class="wb-state" :role="role ?? 'status'">
    <span class="wb-state__icon" :class="`wb-state__icon--${tone ?? 'neutral'}`" aria-hidden="true">
      <svg viewBox="0 0 24 24">
        <path v-if="icon === 'folder'" d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        <template v-else-if="icon === 'search'"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></template>
        <template v-else-if="icon === 'alert'"><path d="M12 3l10 18H2z" /><path d="M12 10v4M12 17.5h.01" /></template>
        <template v-else><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></template>
      </svg>
    </span>
    <strong class="wb-state__title">{{ title }}</strong>
    <p v-if="$slots.default" class="wb-state__text"><slot /></p>
    <div v-if="$slots.actions" class="wb-state__actions"><slot name="actions" /></div>
  </div>
</template>
