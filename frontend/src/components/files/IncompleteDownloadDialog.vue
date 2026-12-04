<script setup lang="ts">
import { computed } from 'vue'
import type { ZipCheck } from '@/types'
import AppButton from '@/components/ui/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog.vue'
import { isWithin, relativeTo } from '@/utils/paths'

// Asks whether to download without what the server can't read (useZipDownload).
// folder: the open one, which the names needn't repeat.
const props = defineProps<{ open: boolean; check: ZipCheck | null; folder: string }>()
const emit = defineEmits<{ answer: [goOn: boolean] }>()

const names = computed(() =>
  (props.check?.unreadable ?? []).map((path) => (isWithin(props.folder, path) ? relativeTo(props.folder, path) : path)))
const unnamed = computed(() => (props.check?.unreadable_count ?? 0) - names.value.length)
</script>

<template>
  <AppDialog :open="open" width="w-96" @close="emit('answer', false)">
    <h3 class="mb-3 text-sm font-semibold text-zinc-100">Some of this can’t be downloaded</h3>
    <p class="mb-3 text-xs text-zinc-400">The server isn’t allowed to read {{ check?.unreadable_count === 1 ? 'this' : 'these' }}, so the zip would be without {{ check?.unreadable_count === 1 ? 'it' : 'them' }}:</p>
    <ul class="max-h-48 space-y-1 overflow-y-auto">
      <li v-for="name in names" :key="name" class="break-all rounded bg-zinc-800 px-2 py-1 text-xs text-zinc-300">{{ name }}</li>
      <li v-if="unnamed > 0" class="px-2 py-1 text-xs text-zinc-400">and {{ unnamed }} more</li>
    </ul>
    <template #actions>
      <AppButton @click="emit('answer', false)">Cancel</AppButton>
      <AppButton variant="primary" autofocus @click="emit('answer', true)">Download the rest</AppButton>
    </template>
  </AppDialog>
</template>
