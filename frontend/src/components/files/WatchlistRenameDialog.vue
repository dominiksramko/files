<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { dialogInputClass, dialogLabelClass, invalidFieldClass } from '@/utils/fieldClasses'
import { isComposing } from '@/utils/keyboard'
import { isYear, nameTyped, sameTitle, statusDefinition, type WatchlistEntry } from '@/utils/watchlist'
import AppButton from '@/components/ui/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog.vue'
import DigitsInput from '@/components/ui/DigitsInput.vue'

// The name and the year of a title typed by hand, each in a field. Nothing
// changes before it's saved, and it can't be called what another one on the list
// is called.
const entry = defineModel<WatchlistEntry>('entry', { required: true })

const props = defineProps<{
  open: boolean
  entries: WatchlistEntry[] // what's on the list
}>()

const emit = defineEmits<{ close: [] }>()

const typed = reactive({ title: '', year: '' })
watch(() => props.open, (open) => {
  if (open) Object.assign(typed, { title: entry.value.title, year: entry.value.year })
}, { immediate: true })

// A title has a name; its year is whole, or there is none. That the year isn't
// is said at once, but marked as wrong only when it won't become one any more:
// with all its digits, or once the field is left.
const inYear = ref(false)
const yearIsFine = computed(() => typed.year === '' || isYear(typed.year))
const yearIsWrong = computed(() => !yearIsFine.value && (typed.year.length === 4 || !inYear.value))
const named = computed(() => nameTyped(typed))
const namesake = computed(() => named.value && sameTitle(props.entries.filter((other) => other.id !== entry.value.id), named.value))
const canSave = computed(() => named.value !== null && namesake.value === null)

const hint = computed(() => {
  if (namesake.value) return `On your list already, in ${statusDefinition(namesake.value.status).short}.`
  return yearIsFine.value ? 'Optional' : 'Enter a full year, like 1999.'
})

function save() {
  if (!canSave.value) return
  Object.assign(entry.value, named.value)
  emit('close')
}

function onEnter(event: KeyboardEvent) {
  if (isComposing(event)) return
  event.preventDefault()
  save()
}
</script>

<template>
  <AppDialog :open="open" width="w-[22rem] max-w-[calc(100vw-2rem)]" @close="emit('close')">
    <h3 class="text-sm font-semibold text-zinc-100 mb-3">Rename</h3>
    <div @keydown.enter="onEnter">
      <label class="mb-3 block">
        <span :class="dialogLabelClass">Title</span>
        <input v-model="typed.title" type="text" autofocus autocapitalize="sentences" enterkeyhint="done" :class="dialogInputClass" />
      </label>
      <label>
        <span :class="dialogLabelClass">Year</span>
        <!-- What to know about it is beside it, where two lines have room: nothing moves when it changes -->
        <span class="flex items-center gap-3">
          <DigitsInput
            v-model="typed.year"
            :digits="4"
            label="Year"
            enterkeyhint="done"
            :aria-invalid="yearIsWrong"
            class="!w-20 shrink-0"
            :class="[dialogInputClass, yearIsWrong ? invalidFieldClass : '']"
            @focus="inYear = true"
            @blur="inYear = false"
          />
          <span class="text-xs" :class="yearIsWrong || namesake ? 'text-red-400' : 'text-zinc-400'" role="status">{{ hint }}</span>
        </span>
      </label>
    </div>
    <template #actions>
      <AppButton @click="emit('close')">Cancel</AppButton>
      <AppButton variant="primary" :disabled="!canSave" @click="save">Save</AppButton>
    </template>
  </AppDialog>
</template>
