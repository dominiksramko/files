<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { useToast } from '@/composables/useToast'
import { hasLabel, labelColor, normalizeLabel } from '@/utils/labels'
import AppIcon from '@/components/ui/AppIcon.vue'

// An item's labels as removable chips, with a field to add one. suggestions:
// labels used elsewhere in the file, offered while typing.
const labels = defineModel<string[]>({ required: true })

const props = defineProps<{ suggestions: string[] }>()

const { show: showToast } = useToast()

const draft = ref('')
const suggestionsId = useId()
const unusedSuggestions = computed(() => props.suggestions.filter((label) => !hasLabel(labels.value, label)))

function addLabel() {
  if (!draft.value.trim()) return
  const label = normalizeLabel(draft.value)
  if (!label) {
    showToast('Labels must start with a letter', 'error')
    return
  }
  if (!hasLabel(labels.value, label)) labels.value = [...labels.value, label]
  draft.value = ''
}

function removeLabel(label: string) {
  labels.value = labels.value.filter((own) => own !== label)
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-1.5">
    <span
      v-for="label in labels"
      :key="label"
      class="flex items-center gap-1 rounded py-0.5 pl-2 pr-1 text-xs font-medium"
      :class="labelColor(label)"
    >
      {{ label }}
      <button type="button" class="rounded opacity-70 hover:opacity-100" :title="`Remove ${label}`" @click="removeLabel(label)">
        <AppIcon name="x" class="size-3" />
      </button>
    </span>
    <input
      v-model="draft"
      type="text"
      :list="suggestionsId"
      placeholder="Add label"
      class="w-28 rounded-lg border border-transparent bg-zinc-800 px-2.5 py-1 text-xs text-zinc-100 placeholder-zinc-500 transition-colors focus:border-zinc-600 focus:outline-none"
      @keydown.enter.prevent="addLabel"
      @change="addLabel"
    />
    <datalist :id="suggestionsId">
      <option v-for="label in unusedSuggestions" :key="label" :value="label" />
    </datalist>
  </div>
</template>
