<script setup lang="ts">
import type { WorkbenchFile } from '../../server/files'
import type { Variant } from './variants'
import VariantFrame from './VariantFrame.vue'

/**
 * Rejilla con todas las variantes de un componente a la vez. Cada celda es un iframe de la página
 * de render del lienzo, así que se ve el componente real y se actualiza en caliente con Vite.
 */
defineProps<{ file: WorkbenchFile; variants: Variant[]; slotText: string }>()
</script>

<template>
  <div class="vg" role="list" aria-label="Variantes del componente">
    <section v-for="v in variants" :key="v.id" class="vg__cell" role="listitem">
      <h3 class="vg__label">{{ v.label }}</h3>
      <VariantFrame :file="file" :values="v.props" :slot-text="v.slot ?? slotText" :title="`${file.name}: ${v.label}`" />
    </section>
  </div>
</template>

<style>
.vg {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; align-content: start;
  width: 100%; height: 100%; overflow-y: auto; padding: 0 16px 16px 20px;
}
.vg__cell { min-width: 0; border: 1px solid var(--wb-line); border-radius: var(--wb-r-card); background: var(--wb-surface); overflow: hidden; }
.vg__label { margin: 0; padding: 6px 10px; border-bottom: 1px solid var(--wb-line); font: 500 11px var(--wb-mono); color: var(--wb-muted); }
/* El iframe sigue en blanco: es la app del proyecto, no la interfaz de la herramienta */
.vg__frame { display: block; width: 100%; border: 0; background: #fff; }
</style>
