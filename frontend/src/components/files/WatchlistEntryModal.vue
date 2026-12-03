<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { TitleDetails } from '@/types'
import { useSteadyAction } from '@/composables/useSteadyAction'
import { useTitleLookup } from '@/composables/useTitleLookup'
import {
  asksWhereToStart,
  knownServices,
  NEWS_COLORS,
  progressSummary,
  progressWords,
  quickAction,
  quickActionLabel,
  titleActions,
  type Airing,
  type TitleAction,
  type TitleNews,
  type WatchlistEntry,
  type WatchStatus,
} from '@/utils/watchlist'
import AppButton from '@/components/ui/AppButton.vue'
import AppDropdown from '@/components/ui/AppDropdown.vue'
import AppIcon from '@/components/ui/AppIcon.vue'
import AppModal from '@/components/ui/AppModal.vue'
import PictureButton from '@/components/ui/PictureButton.vue'
import WatchlistHero from '@/components/files/WatchlistHero.vue'
import WatchlistProgressBar from '@/components/files/WatchlistProgressBar.vue'
import WatchlistStateWhere from '@/components/files/WatchlistStateWhere.vue'
import WatchlistTitleDialogs, { type TitleDialog } from '@/components/files/WatchlistTitleDialogs.vue'

// One title of a .watchlist: a picture of it on top; right under it its state
// and where it's watched, as one control; then its next step as a button, where
// it's at and its notes. What is rarely needed is in the menu in the corner:
// pinning it, renaming a title typed by hand, setting where it's at, removing
// it from the list. Edits go straight to the entry, so the viewer's auto-save picks them
// up — there is no Save button. Anything that moves it to another state or
// counts an episode is the viewer's to do (it reorders the list), so those are
// emitted.
const entry = defineModel<WatchlistEntry>('entry', { required: true })

const props = defineProps<{
  entries: WatchlistEntry[] // what's on the list
  // What the lookup says of it, once it has; its viewer asks.
  details?: TitleDetails | null
  news?: TitleNews | null // new episodes are out, or have a day
  nextToAir?: Airing | null // its first episode that isn't out
}>()

const emit = defineEmits<{
  close: []
  delete: []
  move: [status: WatchStatus, from?: 'start' | 'stopped']
  episode: [] // the next episode was watched
}>()

// ── The next step: the next episode, or completing it once there is none ─────
// (a movie has none from the start). Any other state is picked in the control above it.
const action = computed(() => quickAction(entry.value, props.nextToAir))
// Caught up with, and the next episode hasn't aired: there is no step to take
// yet, and the day it airs is said in the button's place.
const airsLater = computed(() => (props.news?.kind === 'upcoming' && action.value !== 'rewatch' ? props.news.text : ''))

// The button is another one right after some steps: a double click on
// "Completed" doesn't start it over.
const whenSteady = useSteadyAction(() => action.value)

function runAction() {
  whenSteady(() => {
    if (action.value === 'episode') emit('episode')
    else move(action.value === 'complete' ? 'completed' : 'watching')
  })
}

// The button gives way to the day while it has the focus: that stays in its place.
const step = ref<HTMLElement | null>(null)
watch(airsLater, () => {
  if (!step.value?.contains(document.activeElement)) return
  nextTick(() => step.value?.querySelector<HTMLElement>('button, [tabindex]')?.focus({ preventScroll: true }))
})

// Watching a completed title again: from where, is asked where there's a choice.
function move(status: WatchStatus) {
  if (asksWhereToStart(entry.value, status, props.nextToAir)) dialog.value = 'resume'
  else emit('move', status)
}

// ── Where it's at ────────────────────────────────────────────────────────────
const progress = computed(() => progressSummary(entry.value))
const words = computed(() => progressWords(entry.value))

// ── The menu in the corner, and what it opens: one at a time ─────────────────
const dialog = ref<TitleDialog | null>(null)
const { isLookedUp } = useTitleLookup()

function pickFromMenu(picked: TitleAction) {
  if (picked === 'pin') entry.value.pinned = !entry.value.pinned
  else dialog.value = picked
}

// Where the others on the list are watched: not what is being typed here.
const services = computed(() => knownServices(props.entries.filter((other) => other.id !== entry.value.id)))
</script>

<template>
  <AppModal :title="entry.title || 'Untitled'" size="lg" @close="emit('close')">
    <template #hero>
      <WatchlistHero
        :entry="entry"
        :looked-up="isLookedUp(entry)"
        :details="details"
      />
    </template>
    <template #corner>
      <AppDropdown align="right" menu>
        <template #trigger="{ toggle, isOpen }">
          <PictureButton icon="ellipsis" label="More" aria-haspopup="menu" :aria-expanded="isOpen" @click="toggle" />
        </template>
        <template v-for="item in titleActions(entry, isLookedUp(entry))" :key="item.action">
          <hr v-if="item.danger" class="my-1 border-zinc-700" />
          <button
            type="button"
            role="menuitem"
            class="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm transition-colors hover:bg-zinc-800 focus:bg-zinc-800 focus:outline-none"
            :class="item.danger ? 'text-red-300 hover:text-red-200' : 'text-zinc-200 hover:text-white'"
            @click="pickFromMenu(item.action)"
          >
            <AppIcon :name="item.icon" class="size-4" />
            {{ item.label }}
          </button>
        </template>
      </AppDropdown>
    </template>

    <div class="flex flex-col gap-5">
      <!-- What state it's in and where it's watched; with the next step under it, one block -->
      <div class="flex flex-col gap-2">
        <WatchlistStateWhere
          v-model:entry="entry"
          :service-suggestions="services"
          @move="move"
        />
        <div ref="step">
          <p v-if="airsLater" tabindex="-1" class="flex h-12 items-center justify-center gap-2 rounded-lg bg-zinc-800 text-[15px] font-medium text-zinc-300 focus:outline-none" data-airs-later>
            <AppIcon name="clock" class="size-5 text-sky-300" />
            {{ airsLater }}
          </p>
          <AppButton v-else variant="primary" class="h-12 w-full !text-[15px] font-semibold" data-quick-action @click="runAction">
            {{ quickActionLabel(entry, action) }}
          </AppButton>
        </div>
      </div>

      <!-- Where it's at; nothing for a title that counts nothing (a movie) -->
      <div v-if="words.text">
        <!-- What's new is at the end of the line: it comes after the lookup, and moves nothing there -->
        <div class="flex items-baseline justify-between gap-3">
          <p class="min-w-0 text-[15px] font-semibold tabular-nums text-zinc-100">
            {{ words.text }}
            <span v-if="words.outOf" class="text-[13px] font-normal text-zinc-400">{{ words.outOf }}</span>
          </p>
          <p v-if="news && !airsLater" class="shrink-0 text-[13px] font-medium" :class="NEWS_COLORS[news.kind]" data-news>
            {{ news.text }}
          </p>
        </div>
        <WatchlistProgressBar v-if="progress.fraction !== null" :fraction="progress.fraction" class="mt-2 h-1.5 rounded-full bg-zinc-700" />
      </div>

      <!-- Notes -->
      <label class="block">
        <span class="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Notes</span>
        <textarea
          v-model="entry.notes"
          rows="2"
          placeholder="Anything worth remembering…"
          class="field-sizing-content min-h-16 w-full resize-y rounded-lg border border-transparent bg-zinc-800 px-3 py-2 text-sm leading-relaxed text-zinc-100 placeholder-zinc-500 transition-colors focus:border-zinc-600 focus:outline-none"
        />
      </label>
    </div>

    <!-- Inside the modal, so each counts as the dialog on top of it -->
    <WatchlistTitleDialogs
      v-model:entry="entry"
      :entries="entries"
      :open="dialog"
      @close="dialog = null"
      @delete="emit('delete')"
      @resume="(from) => emit('move', 'watching', from)"
    />
  </AppModal>
</template>
