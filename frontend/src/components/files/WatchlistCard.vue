<script setup lang="ts">
import { computed } from 'vue'
import { useLongPress } from '@/composables/useLongPress'
import { useSteadyAction } from '@/composables/useSteadyAction'
import AppIcon from '@/components/ui/AppIcon.vue'
import WatchlistPoster from '@/components/files/WatchlistPoster.vue'
import WatchlistProgressBar from '@/components/files/WatchlistProgressBar.vue'
import {
  cardAction,
  countingOf,
  NEWS_COLORS,
  nextStepShortLabel,
  progressSummary,
  quickActionLabel,
  type TitleNews,
  type WatchlistEntry,
} from '@/utils/watchlist'

// A title of a .watchlist, whatever its state, as a small card built around
// its poster: the cover at its own 2:3 shape with how far through it is along
// its bottom edge, what's new in its corner, the next step as a pill that says
// which episode it marks, and the title (up to two lines) and progress
// underneath. Made to stay readable on the narrowest phones (about 140px wide);
// the text lines have fixed heights, so a row lines up.
const props = defineProps<{
  entry: WatchlistEntry
  news?: TitleNews | null // new episodes are out, or have a day
  movedTo?: string // the state it's in now, when that isn't the one it's shown under
}>()

const emit = defineEmits<{
  open: []
  episode: []
  complete: []
  menu: [x: number, y: number] // asked for with a right click, or by holding it
  posterFailed: [] // its cover's address didn't answer
}>()

const progress = computed(() => progressSummary(props.entry))
const action = computed(() => cardAction(props.entry, props.news ?? null))
const actionLabel = computed(() => (action.value ? quickActionLabel(props.entry, action.value) : ''))

// A double click on its last episode doesn't complete it as well.
const whenSteady = useSteadyAction(() => action.value)

function runAction() {
  whenSteady(() => {
    if (action.value === 'episode') emit('episode')
    else emit('complete')
  })
}

// Its menu: a right click, or holding it.
const longPress = useLongPress<WatchlistEntry>((_entry, x, y) => emit('menu', x, y))

function open() {
  if (!longPress.endsHold()) emit('open')
}
</script>

<template>
  <article
    class="relative overflow-hidden rounded-lg bg-zinc-800 text-zinc-100 transition-transform [-webkit-touch-callout:none]"
    :class="longPress.pressing.value ? 'scale-[0.98]' : ''"
    @contextmenu.prevent.stop="emit('menu', $event.clientX, $event.clientY)"
    @touchstart.passive="longPress.start(entry, $event)"
    @touchmove.passive="longPress.end"
    @touchend="longPress.end"
    @touchcancel="longPress.end"
  >
    <!-- Opens the entry -->
    <div
      role="button"
      tabindex="0"
      class="block cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-500"
      :title="[entry.title, entry.where].filter(Boolean).join(' · ')"
      @click="open"
      @keydown.enter.self="emit('open')"
      @keydown.space.self.prevent="emit('open')"
    >
      <div class="relative aspect-[2/3]">
        <WatchlistPoster :poster="entry.poster" size="fill" :title="entry.title" @failed="emit('posterFailed')" />
        <span
          v-if="movedTo"
          class="absolute left-1 top-1 max-w-[calc(100%-0.5rem)] truncate rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] font-semibold leading-4 text-zinc-900"
          data-moved
        >Now in {{ movedTo }}</span>
        <span
          v-else-if="news"
          class="absolute left-1 top-1 max-w-[calc(100%-0.5rem)] truncate rounded bg-zinc-950/85 px-1.5 py-0.5 text-[11px] font-medium leading-4"
          :class="NEWS_COLORS[news.kind]"
          data-news
        >{{ news.text }}</span>
        <span
          v-if="entry.pinned"
          class="absolute bottom-4 left-2 flex size-7 items-center justify-center rounded-full bg-zinc-950/85 text-zinc-100"
          title="Pinned"
          data-pin
        >
          <AppIcon name="pin" class="size-4" /><span class="sr-only">Pinned</span>
        </span>
        <WatchlistProgressBar :fraction="progress.fraction ?? 0" class="absolute inset-x-0 bottom-0 h-1 bg-zinc-950/70" />
      </div>
      <div class="px-2 pb-2 pt-1.5">
        <!-- Two lines at most; a word longer than the card breaks instead of running out of it -->
        <p class="line-clamp-2 h-8 text-xs font-medium leading-4 [overflow-wrap:anywhere]" :class="entry.title ? '' : 'italic text-zinc-500'">{{ entry.title || 'Untitled' }}</p>
        <p class="h-5 truncate text-[13px] leading-5 text-zinc-400">
          <template v-if="progress.text">
            <span class="text-sm font-semibold tabular-nums text-zinc-100">{{ progress.text }}</span>
            <span v-if="progress.outOf" class="tabular-nums">&nbsp;{{ progress.outOf }}</span>
          </template>
          <span v-else-if="countingOf(entry) !== 'none'">Not started</span>
          <span v-else>{{ entry.where }}</span>
        </p>
      </div>
    </div>

    <!-- The next step, in the corner of the cover just above the text. The button is
         larger than the pill drawn in it: a tap just beside the pill is still meant
         for it, and would open the details otherwise -->
    <button
      v-if="action"
      type="button"
      class="group/step absolute bottom-[4.125rem] right-0 pb-3 pl-3 pr-2 pt-2 focus:outline-none"
      :title="actionLabel"
      :aria-label="action === 'episode' ? actionLabel : undefined"
      data-next-step
      @click="runAction"
    >
      <span class="flex h-9 items-center gap-1 rounded-full bg-blue-600 pl-2.5 pr-3 text-[13px] font-semibold tabular-nums text-white shadow-md shadow-black/50 transition-colors group-hover/step:bg-blue-500 group-focus-visible/step:outline-2 group-focus-visible/step:outline-offset-2 group-focus-visible/step:outline-white">
        <AppIcon name="check" class="size-4" :stroke-width="2.4" />{{ nextStepShortLabel(entry) }}
      </span>
    </button>
  </article>
</template>
