<script setup lang="ts">
import { computed } from 'vue'
import type { TitleDetails } from '@/types'
import { useImageState } from '@/composables/useImageState'
import AppIcon from '@/components/ui/AppIcon.vue'
import { labelColor } from '@/utils/labels'
import { backdropSrc, backdropSrcset, posterSrc, titleFacts, webAddress, type WatchlistEntry } from '@/utils/watchlist'

// The top of a title's details: a wide picture of it fading into the dialog,
// with its name and what it is on the fade. Without a wide picture its poster
// fills in, blurred (it's the wrong shape to show as it is); without either,
// a shorter band in the colour its name gets. Images come straight from the
// addresses given, https only. Made for AppModal's hero slot: its height is a
// flex basis, which a dialog that would otherwise have to scroll takes from.
const props = defineProps<{
  entry: WatchlistEntry
  lookedUp?: boolean // it's a title the lookup knows: its links have their place, also before they're here
  details?: TitleDetails | null // what the lookup says of it, once it has
}>()

const wide = computed(() => backdropSrc(props.entry.backdrop))
const poster = computed(() => posterSrc(props.entry.poster, 342))

// An address that doesn't answer is as good as none.
const wideState = useImageState(() => wide.value)
const posterState = useImageState(() => poster.value)
const showsWide = computed(() => wide.value !== '' && wideState.value !== 'failed')
const showsPoster = computed(() => poster.value !== '' && posterState.value !== 'failed')

// A wide picture is cut to the band's shape, and the wider the dialog, the
// more of it that costs: on a phone 240px shows nearly all of it, in the
// widest dialog less than half. So the band is taller in the wider dialogs —
// and there it is also the first thing to give: in a window too short for
// everything, the picture gets shorter (down to what its text needs) before
// the dialog has to scroll. On a phone the details scroll anyway, and the
// picture keeps its height.
const pictureHeight = 'shrink-0 basis-60 sm:shrink sm:basis-[18rem] xl:basis-[21.5rem]'
const plainHeight = 'shrink-0 basis-36'

const facts = computed(() => titleFacts(props.entry).join(' · '))

// Where there is more about it, as the lookup knows: TMDB (with its score),
// IMDb and the trailer. Asked for each time; none of it is in the file.
const links = computed(() => {
  if (!props.details) return []
  const { score, link, imdb, trailer } = props.details
  return [
    { name: 'TMDB', address: link, score: score > 0 ? score.toFixed(1) : '', title: score > 0 ? 'Its page on TMDB, and the score TMDB’s users give it, out of 10' : 'Its page on TMDB' },
    { name: 'IMDb', address: imdb, score: '', title: 'Its page on IMDb' },
    { name: 'Trailer', address: trailer, score: '', title: 'Its trailer on YouTube' },
  ].filter(({ address }) => webAddress(address) !== '')
})
</script>

<template>
  <!-- Never shorter than its text needs (it clips nothing itself, so that stays its least height);
       the text starts below the modal's close button -->
  <div
    class="relative flex flex-col justify-end bg-zinc-900 px-5 pb-3 pt-16"
    :class="showsWide || showsPoster ? pictureHeight : plainHeight"
  >
    <!-- The pictures stop short of the bottom edge, under the part of the fade that
         is already solid, so their edge can't show as a line at any zoom -->
    <div class="absolute inset-x-0 bottom-2 top-0 overflow-hidden">
      <img
        v-if="showsPoster"
        :src="poster"
        alt=""
        referrerpolicy="no-referrer"
        class="size-full scale-125 object-cover blur-xl"
        data-hero-poster
        @error="posterState = 'failed'"
      />
      <div v-else class="size-full" :class="labelColor(entry.title)" data-hero-plain />
      <!-- Over what's above until it has loaded, so the top never flashes empty. Where the
           band cuts the picture's height, it keeps more of the top than of the bottom
           (a quarter of what's cut comes off the top): faces are mostly in the upper
           half, and the band's own lower part is under the fade and the title anyway -->
      <img
        v-if="showsWide"
        :src="wide"
        :srcset="backdropSrcset(entry.backdrop)"
        sizes="(min-width: 1280px) 56rem, (min-width: 640px) 42rem, 100vw"
        alt=""
        referrerpolicy="no-referrer"
        class="absolute inset-0 size-full object-cover object-[center_25%] transition-opacity duration-300"
        :class="wideState === 'loaded' ? 'opacity-100' : 'opacity-0'"
        data-hero-backdrop
        @load="wideState = 'loaded'"
        @error="wideState = 'failed'"
      />
    </div>
    <div aria-hidden="true" class="hero-fade absolute inset-0" />

    <div class="relative">
      <h2
        class="line-clamp-2 text-2xl font-semibold leading-8 text-white [overflow-wrap:anywhere] sm:text-[1.75rem] sm:leading-[2.125rem]"
        :class="entry.title ? '' : 'italic text-zinc-400'"
      >{{ entry.title || 'Untitled' }}</h2>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
        <p v-if="facts" class="line-clamp-2 min-w-0 text-[13px] leading-5 text-zinc-200 [overflow-wrap:anywhere] sm:flex-1">{{ facts }}</p>
        <!-- On a phone a line of its own. It is as tall without the links, so their arrival moves nothing -->
        <div v-if="lookedUp" class="flex h-8 basis-full items-center gap-1.5 sm:ml-auto sm:basis-auto" data-hero-links>
          <a
            v-for="place in links"
            :key="place.name"
            :href="webAddress(place.address)"
            target="_blank"
            rel="noopener noreferrer"
            :title="place.title"
            class="flex h-8 items-center gap-1 rounded-full bg-zinc-800 px-3 text-xs font-medium text-zinc-100 transition-colors hover:bg-zinc-700 hover:text-white focus-visible:outline-2 focus-visible:outline-blue-500"
          >
            <AppIcon v-if="place.score" name="star" class="size-3.5 fill-current text-amber-300" />
            <AppIcon v-if="place.name === 'Trailer'" name="playCircle" class="size-4" />
            <span class="tabular-nums">{{ place.score ? `${place.score} ${place.name}` : place.name }}</span>
          </a>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* A slow fade: a little shade at the top for the close button, clear over
   the picture, then into the dialog's own colour well before the bottom edge. */
.hero-fade {
  background: linear-gradient(
    to bottom,
    color-mix(in srgb, var(--color-zinc-900) 35%, transparent) 0%,
    color-mix(in srgb, var(--color-zinc-900) 0%, transparent) 30%,
    color-mix(in srgb, var(--color-zinc-900) 85%, transparent) 74%,
    var(--color-zinc-900) 94%
  );
}
</style>
