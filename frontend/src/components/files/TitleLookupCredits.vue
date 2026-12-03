<script setup lang="ts">
import { useTitleLookup } from '@/composables/useTitleLookup'

// Where the title data of .watchlist files comes from, as TMDB's terms ask
// to be said where an app credits its sources. Shown only on a server that
// looks titles up.
const { available } = useTitleLookup()

const linkClass = 'underline hover:text-zinc-300'
</script>

<template>
  <p v-if="available" class="text-xs leading-relaxed text-zinc-500">
    Watchlists look titles up on
    <a href="https://www.themoviedb.org/" target="_blank" rel="noopener noreferrer" :class="linkClass">TMDB</a>.
    This product uses the TMDB API but is not endorsed or certified by TMDB.
  </p>
</template>
