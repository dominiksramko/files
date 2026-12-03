<script setup lang="ts">
import { computed } from 'vue'
import { useImageState } from '@/composables/useImageState'
import AppIcon from '@/components/ui/AppIcon.vue'
import { labelColor } from '@/utils/labels'
import { posterSrc, posterSrcset } from '@/utils/watchlist'

// A title's cover image, or a placeholder of the same size when it has none
// or the image doesn't load (so rows with and without one line up). The image
// comes straight from the address saved in the file, https only. 'fill' takes
// the size of the box it is put in (a card's 2:3 cover); its placeholder is
// the title itself, wrapped and clamped, so a title typed by hand still has a
// cover that can be read.
const props = defineProps<{
  poster: string
  size: 'small' | 'fill'
  title?: string // drawn on the 'fill' placeholder
}>()

// failed: the image's address didn't answer — once per address.
const emit = defineEmits<{ failed: [] }>()

const sizes = {
  small: { frame: 'h-[54px] w-9 rounded', icon: 'size-4', load: 92 },
  fill:  { frame: 'h-full w-full', icon: 'size-8', load: 342 },
} as const

const source = computed(() => posterSrc(props.poster, sizes[props.size].load))
// A card's cover is large enough to look soft at 342px on a high-density screen.
const sourceSet = computed(() => (props.size === 'fill' ? posterSrcset(props.poster) : undefined))
const frame = computed(() => sizes[props.size].frame)

// An address that no longer answers (a removed poster, no connection) falls
// back to the placeholder.
const state = useImageState(() => source.value)

const named = computed(() => props.size === 'fill' && (props.title ?? '').trim() !== '')
</script>

<template>
  <img
    v-if="source && state !== 'failed'"
    :src="source"
    :srcset="sourceSet"
    :sizes="sourceSet && '(min-width: 640px) 16rem, 50vw'"
    alt=""
    loading="lazy"
    referrerpolicy="no-referrer"
    class="shrink-0 bg-zinc-800 object-cover"
    :class="frame"
    @error="state = 'failed'; emit('failed')"
  />
  <!-- Its colour comes from its name, like a label's, so covers without art still
       differ; the room left at the bottom is where a card puts its next step -->
  <span
    v-else-if="named"
    aria-hidden="true"
    class="flex shrink-0 items-center justify-center px-2 pb-13 pt-2 text-center"
    :class="[frame, labelColor(title!)]"
  >
    <span class="line-clamp-6 text-[13px] font-semibold leading-[1.125rem] [overflow-wrap:anywhere]">{{ title }}</span>
  </span>
  <span v-else class="flex shrink-0 items-center justify-center bg-zinc-700/50 text-zinc-500" :class="frame">
    <AppIcon name="tv" :class="sizes[size].icon" />
  </span>
</template>
