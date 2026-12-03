<script setup lang="ts">
import AppIcon from '@/components/ui/AppIcon.vue'
import type { IconName } from '@/utils/icons'

// A round button that can be seen over any picture, as a modal with a hero has
// in its corners. Other attributes and listeners go to the button.
defineProps<{ icon: IconName; label: string }>()
</script>

<template>
  <button
    type="button"
    class="flex size-10 items-center justify-center rounded-full bg-zinc-950/70 text-white transition-colors hover:bg-zinc-950 focus-visible:outline-2 focus-visible:outline-blue-500"
    :aria-label="label"
    :title="label"
  >
    <AppIcon :name="icon" class="size-5" />
  </button>
</template>
