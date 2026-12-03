<script lang="ts">
// The small dialogs about one title: its name, its progress, the question before
// it's removed, and where a completed one is picked up again.
export type TitleDialog = 'name' | 'progress' | 'remove' | 'resume'
</script>

<script setup lang="ts">
import { computed } from 'vue'
import { resumePoint, type WatchlistEntry } from '@/utils/watchlist'
import AppButton from '@/components/ui/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog.vue'
import WatchlistProgressDialog from '@/components/files/WatchlistProgressDialog.vue'
import WatchlistRenameDialog from '@/components/files/WatchlistRenameDialog.vue'

// They open over the title's details as well as straight from its card, so
// they are in neither. Put it inside whatever they are to be on top of.
const entry = defineModel<WatchlistEntry>('entry', { required: true })

defineProps<{
  open: TitleDialog | null // one at a time
  entries: WatchlistEntry[] // what's on the list
}>()

const emit = defineEmits<{
  close: []
  delete: []
  resume: [from: 'start' | 'stopped']
}>()

const resumesAt = computed(() => resumePoint(entry.value))

function startFrom(from: 'start' | 'stopped') {
  emit('close')
  emit('resume', from)
}

function remove() {
  emit('close')
  emit('delete')
}
</script>

<template>
  <WatchlistRenameDialog v-model:entry="entry" :entries="entries" :open="open === 'name'" @close="emit('close')" />
  <WatchlistProgressDialog v-model:entry="entry" :open="open === 'progress'" @close="emit('close')" />

  <AppDialog :open="open === 'resume'" width="w-[22rem] max-w-[calc(100vw-2rem)]" @close="emit('close')">
    <h3 class="text-sm font-semibold text-zinc-100 mb-3">Where do you want to start?</h3>
    <p class="text-xs text-zinc-400">The last episode you had seen of {{ entry.title || 'this title' }} was {{ resumesAt }}.</p>
    <template #actions>
      <AppButton variant="secondary" @click="startFrom('start')">Start over</AppButton>
      <AppButton variant="primary" autofocus @click="startFrom('stopped')">Continue from {{ resumesAt }}</AppButton>
    </template>
  </AppDialog>

  <AppDialog :open="open === 'remove'" @close="emit('close')">
    <h3 class="text-sm font-semibold text-zinc-100 mb-3">Remove from the list?</h3>
    <p class="text-xs text-zinc-400">{{ entry.title || 'This title' }} and everything noted about it will be gone from the file.</p>
    <template #actions>
      <AppButton autofocus @click="emit('close')">Cancel</AppButton>
      <AppButton variant="destructive" @click="remove">Remove</AppButton>
    </template>
  </AppDialog>
</template>
