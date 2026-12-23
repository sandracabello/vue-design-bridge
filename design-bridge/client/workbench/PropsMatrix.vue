<script setup lang="ts">
import { computed } from 'vue'
import type { PropDef } from '../../server/props'
import type { WorkbenchFile } from '../../server/files'
import { matrixCells, type MatrixAxis } from './matrix'
import VariantFrame from './VariantFrame.vue'

/**
 * Matriz de props: un eje en filas y otro en columnas, y en cada cruce el componente real con esos
 * dos valores. Solo se cruzan dos props, no todas (eso sería el producto cartesiano completo).
 */
const props = defineProps<{ file: WorkbenchFile; defs: PropDef[]; rows: MatrixAxis; cols: MatrixAxis; slotText: string }>()

const cells = computed(() => matrixCells(props.defs, props.rows, props.cols))
const show = (v: unknown) => String(v)
</script>

<template>
  <div class="pm" role="table" :aria-label="`Matriz de ${rows.name} por ${cols.name}`">
    <div class="pm__grid" :style="{ gridTemplateColumns: `max-content repeat(${cols.values.length}, minmax(180px, 1fr))` }">
      <div class="pm__corner" role="presentation">{{ rows.name }} ↓ · {{ cols.name }} →</div>
      <div v-for="c in cols.values" :key="show(c)" class="pm__head" role="columnheader">{{ show(c) }}</div>

      <template v-for="(line, i) in cells" :key="show(rows.values[i])">
        <div class="pm__head pm__head--row" role="rowheader">{{ show(rows.values[i]) }}</div>
        <div v-for="cell in line" :key="cell.key" class="pm__cell" role="cell">
          <VariantFrame :file="file" :values="cell.props" :slot-text="slotText" :title="`${file.name}: ${rows.name}=${show(cell.row)}, ${cols.name}=${show(cell.col)}`" />
        </div>
      </template>
    </div>
  </div>
</template>

<style>
.pm { width: 100%; height: 100%; overflow: auto; padding: 0 16px 16px 20px; }
.pm__grid { display: grid; gap: 8px; align-items: start; min-width: min-content; }
.pm__corner { position: sticky; left: 0; padding: 6px 10px; font-size: 11px; color: var(--wb-muted); white-space: nowrap; }
.pm__head { padding: 6px 10px; font: 500 11px var(--wb-mono); color: var(--wb-muted); }
.pm__head--row { align-self: center; position: sticky; left: 0; background: var(--wb-canvas); }
/* La celda sigue en blanco: contiene el iframe con la app del proyecto */
.pm__cell { min-width: 0; border: 1px solid var(--wb-line); border-radius: var(--wb-r-card); background: #fff; overflow: hidden; }
</style>
