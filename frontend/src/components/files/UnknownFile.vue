<script setup lang="ts">
import { ref } from 'vue'
import type { FileEntry } from '@/types'
import { FILE_CONTENT_SIZE_LIMIT } from '@/composables/useFileContent'
import FileFallback from '@/components/files/FileFallback.vue'
import TextViewer from '@/components/files/TextViewer.vue'

// A file whose name doesn't say what it is (realmlist.wtf): what is in it does. A text
// is shown and edited as any other; for anything else there is the download, and a look
// at it as text for who wants one.
const props = defineProps<{ entry: FileEntry }>()
const emit = defineEmits<{ viewAsText: [] }>()

// As it was when it was opened: a text that grows doesn't go away while it's edited.
const isTooLarge = props.entry.size > FILE_CONTENT_SIZE_LIMIT
const isText = ref(!isTooLarge) // until the server says it isn't
</script>

<template>
  <TextViewer v-if="isText" :entry="entry" only-if-text @not-text="isText = false" />
  <FileFallback v-else :entry="entry" :can-view-as-text="!isTooLarge" @view-as-text="emit('viewAsText')" />
</template>
