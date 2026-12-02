<script setup lang="ts">
import { computed, nextTick, reactive, ref } from 'vue'
import { api } from '../api'
import { sel } from '../selection'
import { ROOT_TAGS } from '../../server/creator'
import { NAME, buildSpec, emptyForm, emptyProp, formProblem, type NewForm, type NewKind } from './newfile'

/** Qué se ha creado, para que el workbench lo abra o avise */
export interface Created {
  kind: NewKind
  file: string
  name: string
  /** Fichero en el que se ha insertado como instancia, si se pidió */
  insertedIn: string | null
  label: string
}

const props = defineProps<{ viewDirs?: string[] }>()
const emit = defineEmits<{ created: [Created] }>()

const dialog = ref<HTMLDialogElement | null>(null)
const nameInput = ref<HTMLInputElement | null>(null)
const folders = ref<string[]>([])
const form = reactive<NewForm>(emptyForm('component', []))
const insert = ref(false)
const busy = ref(false)
const error = ref('')

const problem = computed(() => formProblem(form))
const nameHint = computed(() => (form.name && !NAME.test(form.name.trim()) ? formProblem(form) : ''))
/** El elemento que el panel tiene seleccionado: ahí se puede insertar el componente nuevo */
const target = computed(() => sel.loc)
const targetLabel = computed(() => (target.value ? target.value.split(':')[0].split('/').pop() : ''))

function reset(kind: NewKind) {
  Object.assign(form, emptyForm(kind, folders.value, props.viewDirs))
  insert.value = false
  error.value = ''
}

async function open(kind: NewKind = 'component') {
  try {
    folders.value = (await api.folders()).folders
  } catch (e) {
    error.value = (e as Error).message
  }
  reset(kind)
  dialog.value?.showModal()
  await nextTick()
  nameInput.value?.focus()
}
defineExpose({ open })

/** Cambiar entre componente y vista cambia la carpeta y la etiqueta raíz propuestas, no lo ya escrito */
function setKind(kind: NewKind) {
  const { name, classes, slot, props: rows } = form
  reset(kind)
  Object.assign(form, { name, classes, slot, props: rows })
}

const addProp = () => form.props.push(emptyProp())
const removeProp = (i: number) => form.props.splice(i, 1)

async function submit() {
  if (problem.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const r = await api.createComponent(buildSpec(form), insert.value && target.value ? target.value : null)
    if (!r.ok) {
      error.value = r.reason
      return
    }
    emit('created', { kind: form.kind, file: r.created ?? '', name: form.name.trim(), insertedIn: r.insertedIn ?? null, label: r.label })
    dialog.value?.close()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <dialog ref="dialog" class="nf" aria-labelledby="nf-title" @click.self="dialog?.close()">
    <form class="nf__form" @submit.prevent="submit">
      <h2 id="nf-title" class="nf__title">Nuevo</h2>

      <fieldset class="nf__kinds">
        <legend class="nf-sr">Qué quieres crear</legend>
        <label class="nf__kind">
          <input type="radio" name="nf-kind" value="component" :checked="form.kind === 'component'" @change="setKind('component')" />
          <span>Componente</span>
        </label>
        <label class="nf__kind">
          <input type="radio" name="nf-kind" value="view" :checked="form.kind === 'view'" @change="setKind('view')" />
          <span>Vista</span>
        </label>
      </fieldset>

      <label class="nf__field">
        <span>Nombre</span>
        <input ref="nameInput" v-model="form.name" type="text" placeholder="ProductCard" autocomplete="off" spellcheck="false" :aria-invalid="!!nameHint" aria-describedby="nf-name-hint" />
        <small id="nf-name-hint" class="nf__hint" :class="{ 'nf__hint--error': nameHint }">{{ nameHint || 'PascalCase, sin espacios.' }}</small>
      </label>

      <div class="nf__row">
        <label class="nf__field">
          <span>Carpeta</span>
          <select v-model="form.folder">
            <option v-for="f in folders" :key="f" :value="f">{{ f }}</option>
          </select>
        </label>
        <label class="nf__field">
          <span>Subcarpeta nueva <em>(opcional)</em></span>
          <input v-model="form.subfolder" type="text" placeholder="shop" autocomplete="off" spellcheck="false" />
        </label>
      </div>

      <div class="nf__row">
        <label class="nf__field">
          <span>Elemento raíz</span>
          <select v-model="form.tag">
            <option v-for="t in ROOT_TAGS" :key="t" :value="t">&lt;{{ t }}&gt;</option>
          </select>
        </label>
        <label class="nf__check">
          <input v-model="form.slot" type="checkbox" />
          <span>Lleva contenido (<code>&lt;slot /&gt;</code>)</span>
        </label>
      </div>

      <label class="nf__field">
        <span>Clases <em>(opcional)</em></span>
        <input v-model="form.classes" type="text" placeholder="flex gap-4 rounded-md bg-surface p-4" autocomplete="off" spellcheck="false" />
        <small class="nf__hint">Los colores, radios y tamaños de texto tienen que ser tokens del <code>@theme</code>.</small>
      </label>

      <fieldset class="nf__props">
        <legend>Props <em>(variantes, textos y booleanos)</em></legend>
        <div v-for="(p, i) in form.props" :key="i" class="nf__prop">
          <label class="nf__field">
            <span class="nf-sr">Nombre de la prop {{ i + 1 }}</span>
            <input v-model="p.name" type="text" placeholder="intent" autocomplete="off" spellcheck="false" />
          </label>
          <label class="nf__field">
            <span class="nf-sr">Tipo de la prop {{ i + 1 }}</span>
            <select v-model="p.kind">
              <option value="enum">variante</option>
              <option value="string">texto</option>
              <option value="boolean">booleano</option>
            </select>
          </label>
          <label v-if="p.kind === 'enum'" class="nf__field nf__field--wide">
            <span class="nf-sr">Opciones de la prop {{ i + 1 }}</span>
            <input v-model="p.options" type="text" placeholder="primary, secondary, danger" autocomplete="off" spellcheck="false" />
          </label>
          <label v-if="p.kind !== 'boolean'" class="nf__field">
            <span class="nf-sr">Valor por defecto de la prop {{ i + 1 }}</span>
            <input v-model="p.default" type="text" placeholder="por defecto" autocomplete="off" spellcheck="false" />
          </label>
          <button type="button" class="nf__btn nf__btn--ghost" :aria-label="`Quitar la prop ${i + 1}`" @click="removeProp(i)">×</button>
        </div>
        <button type="button" class="nf__btn" @click="addProp">Añadir prop</button>
      </fieldset>

      <label class="nf__check" :class="{ 'nf__check--off': !target }">
        <input v-model="insert" type="checkbox" :disabled="!target" />
        <span v-if="target">Insertarlo dentro del elemento seleccionado (en <code>{{ targetLabel }}</code>)</span>
        <span v-else>Insertarlo en el elemento seleccionado <em>(selecciona uno antes con S)</em></span>
      </label>

      <p v-if="form.kind === 'view'" class="nf__note">
        Una vista nueva es solo el fichero. Para que salga en la app hay que conectarla a una ruta: te dejaré una instrucción lista para un agente.
      </p>
      <p v-if="error" class="nf__error" role="alert">{{ error }}</p>

      <div class="nf__actions">
        <button type="button" class="nf__btn" @click="dialog?.close()">Cancelar</button>
        <button type="submit" class="nf__btn nf__btn--primary" :disabled="!!problem || busy">{{ busy ? 'Creando…' : 'Crear' }}</button>
      </div>
    </form>
  </dialog>
</template>

<style>
.nf { width: min(560px, calc(100vw - 32px)); max-height: calc(100vh - 32px); padding: 0; border: 1px solid #e8e8e8; border-radius: 12px; background: #fff; color: #111; box-shadow: 0 16px 48px rgb(0 0 0 / 0.12); font: 13px/1.45 ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif; }
.nf::backdrop { background: rgb(20 20 30 / 0.45); }
.nf *, .nf *::before, .nf *::after { box-sizing: border-box; }
.nf input, .nf select, .nf button { font: inherit; color: inherit; }
.nf :focus-visible { outline: 2px solid #0d99ff; outline-offset: 1px; }
.nf-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.nf__form { display: flex; flex-direction: column; gap: 14px; padding: 18px 20px 16px; }
.nf__title { margin: 0; font-size: 15px; font-weight: 650; }
.nf em { font-style: normal; color: #6b6b6b; font-weight: 400; }
.nf__kinds { display: flex; gap: 2px; margin: 0; padding: 0; border: 0; }
.nf__kind { position: relative; flex: 1; }
.nf__kind input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
.nf__kind span { display: block; padding: 5px 8px; border-radius: 6px; text-align: center; color: #6b6b6b; }
.nf__kind input:checked + span { background: #f3f3f3; color: #111; font-weight: 500; }
.nf__kind input:focus-visible + span { outline: 2px solid #0d99ff; outline-offset: 1px; }
.nf__row { display: flex; gap: 12px; align-items: flex-end; }
.nf__row > * { flex: 1; min-width: 0; }
.nf__field { display: flex; flex-direction: column; gap: 4px; font-weight: 500; }
.nf__field input, .nf__field select { height: 30px; min-width: 0; padding: 0 9px; border: 1px solid #dcdcdc; border-radius: 6px; background: #fff; font-weight: 400; }
.nf__field input[aria-invalid='true'] { border-color: #b42318; }
.nf__hint { font-weight: 400; color: #6b6b6b; }
.nf__hint--error { color: #b42318; }
.nf__check { display: flex; align-items: center; gap: 8px; }
.nf__check--off { color: #6b6b6b; }
.nf__props { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 10px 12px 12px; border: 1px solid #e8e8e8; border-radius: 8px; }
.nf__props legend { padding: 0 6px; font-weight: 500; }
.nf__prop { display: flex; gap: 6px; align-items: center; }
.nf__prop .nf__field { flex: 1; min-width: 0; }
.nf__prop .nf__field--wide { flex: 2; }
.nf__note { margin: 0; color: #6b6b6b; }
.nf__error { margin: 0; color: #b4232c; }
.nf__actions { display: flex; justify-content: flex-end; gap: 8px; }
.nf__btn { height: 30px; padding: 0 14px; border: 1px solid #dcdcdc; border-radius: 6px; background: #fff; cursor: pointer; align-self: flex-start; }
/* `.nf .…` y no solo `.…`: la regla general `.nf button { color: inherit }` es más específica y dejaba el texto oscuro sobre fondo oscuro */
.nf .nf__btn--primary { border-color: #111; background: #111; color: #fff; }
.nf .nf__btn--primary:disabled { border-color: #ececec; background: #ececec; color: #6b6b6b; cursor: default; }
.nf .nf__btn--ghost { flex: none; width: 30px; padding: 0; border-color: transparent; color: #6b6b6b; }
</style>
