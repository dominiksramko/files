<script setup lang="ts">
import AppIcon from '@/components/ui/AppIcon.vue'
import type { IconName } from '@/utils/icons'
import type { WatchStatus } from '@/utils/watchlist'

// The tabs of a .watchlist, one per state: a bar fixed along the bottom on a
// phone (icon and name; the counts would crowd it), a rail down the left side
// with the counts on wider screens. It's placed by its own order classes, so the viewer lists
// it once. A tab with news (a title on it has new episodes to watch) carries a
// dot, so it's seen without opening the tab.
const active = defineModel<WatchStatus>({ required: true })

defineProps<{
  tabs: { status: WatchStatus; label: string; icon: IconName; count: number; news: boolean }[]
}>()
</script>

<template>
  <nav
    aria-label="Lists"
    class="order-last grid shrink-0 grid-cols-5 border-t border-zinc-700 bg-zinc-950 pb-[env(safe-area-inset-bottom)] sm:order-first sm:flex sm:w-48 sm:flex-col sm:gap-1 sm:border-r sm:border-t-0 sm:border-zinc-800 sm:p-3 lg:w-52"
  >
    <button
      v-for="item in tabs"
      :key="item.status"
      type="button"
      :aria-current="item.status === active ? 'page' : undefined"
      class="flex h-16 flex-col items-center justify-center gap-1 border-t-[3px] text-[11px] font-medium transition-colors sm:h-11 sm:flex-row sm:justify-start sm:gap-2.5 sm:rounded-lg sm:border-t-0 sm:px-3 sm:text-sm"
      :class="item.status === active
        ? 'border-blue-400 text-white sm:bg-zinc-800'
        : 'border-transparent text-zinc-300 hover:text-white sm:hover:bg-zinc-800/60'"
      @click="active = item.status"
    >
      <span class="relative flex shrink-0">
        <AppIcon :name="item.icon" class="size-6 sm:size-5" :class="item.status === active ? 'text-blue-400' : ''" />
        <span
          v-if="item.news"
          class="absolute -right-1 -top-0.5 size-2 rounded-full bg-emerald-400 ring-2 ring-zinc-950"
          data-tab-news
        />
      </span>
      <span class="sm:min-w-0 sm:flex-1 sm:text-left">
        {{ item.label }}<span v-if="item.news" class="sr-only"> (new episodes)</span>
      </span>
      <span class="hidden font-normal tabular-nums text-zinc-400 sm:inline">{{ item.count }}</span>
    </button>
  </nav>
</template>
