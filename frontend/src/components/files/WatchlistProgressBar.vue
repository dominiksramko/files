<script setup lang="ts">
// How far through a title is: green once all of it has been seen. Its height
// and what is behind it come with its class.
defineProps<{ fraction: number }>() // 0–1
</script>

<template>
  <div class="overflow-hidden">
    <div class="h-full transition-all" :class="fraction === 1 ? 'bg-emerald-500' : 'bg-blue-400'" :style="{ width: `${Math.round(fraction * 100)}%` }" />
  </div>
</template>
