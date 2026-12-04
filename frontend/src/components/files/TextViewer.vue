<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { FileEntry } from '@/types'
import { EditConflictError, files as filesApi, type VersionedContent } from '@/utils/api'
import { useFileContent } from '@/composables/useFileContent'
import { useToast } from '@/composables/useToast'
import { isMarkdownFile } from '@/utils/formatters'
import { highlightFile } from '@/utils/highlight'
import { mergeText } from '@/utils/merge'
import { queryString } from '@/utils/query'
import { renderMarkdown } from '@/utils/markdown'
import { lineBreakOf, withLineBreaks } from '@/utils/text'
import { encodingLabel, encodingOptions, tellsItself, textEncodingFrom, withTextEncoding } from '@/utils/textEncoding'
import AppSelect from '@/components/ui/AppSelect.vue'
import EditableFileState from '@/components/files/EditableFileState.vue'

// onlyIfText: for a file whose name doesn't say what it is; notText: it isn't text.
// readOnly: it's known not to be, and shown all the same.
const props = defineProps<{ entry: FileEntry; initialEdit?: boolean; onlyIfText?: boolean; readOnly?: boolean }>()
const emit = defineEmits<{ notText: [] }>()

const { show: showToast } = useToast()
const route = useRoute()
const router = useRouter()

// The encoding it's read in, when a person chose one; otherwise the server tells. The
// URL is about the file on show, not about the ones beside it in the preview.
const chosenEncoding = computed(() =>
  queryString(route.query.preview) === props.entry.path ? textEncodingFrom(route.query) : undefined)

function readAs(encoding: string | undefined) {
  router.replace({ query: withTextEncoding(route.query, encoding) })
}

// The file as last read or saved: what the viewer shows.
const synced = shallowRef<VersionedContent | null>(null)
const textContent = computed(() => synced.value?.content ?? null)

// Set when the file changes elsewhere during an edit; saving then merges.
const changedElsewhere = ref(false)

const {
  loading: textLoading,
  loadError: textError,
  tooLarge: textTooLarge,
  notText,
  fetchContent,
  noteWritten,
} = useFileContent(
  () => props.entry,
  (file) => {
    synced.value = file
    if (props.initialEdit) startEdit()
  },
  () => {
    if (editing.value) changedElsewhere.value = true
    else reloadContent()
  },
  () => ({ encoding: chosenEncoding.value, onlyText: props.onlyIfText }),
)
watch(notText, () => emit('notText'))

let reloads = 0
async function reloadContent() {
  const reload = ++reloads
  try {
    const file = await fetchContent()
    // Another encoding was chosen meanwhile, or it's being edited by now.
    if (reload === reloads && !editing.value) synced.value = file
  } catch (err) {
    showToast((err as Error).message, 'error')
  }
}

watch(chosenEncoding, () => { if (synced.value && !editing.value) reloadContent() })

// ── Edit mode ─────────────────────────────────────────────────────────────
const editing     = ref(false)
const editContent = ref('') // with \n for every line break, as a text box has it
const saving      = ref(false)
const saveError   = ref('')
const textareaRef = ref<HTMLTextAreaElement | null>(null)
const editBase    = shallowRef<VersionedContent | null>(null) // the version the edit started from

// Saved in the encoding the file is in, unless another one is chosen.
const chosenSaveEncoding = ref<string | null>(null)
const saveEncoding = computed(() => chosenSaveEncoding.value ?? editBase.value?.encoding ?? 'utf-8')

async function startEdit() {
  const file = synced.value
  if (!file?.exact || props.readOnly) return
  editBase.value = file
  editContent.value = withLineBreaks(file.content, '\n')
  chosenSaveEncoding.value = null
  saveError.value = ''
  changedElsewhere.value = false
  editing.value = true
  await nextTick()
  textareaRef.value?.focus()
}

function cancelEdit() {
  editing.value = false
  saveError.value = ''
  if (changedElsewhere.value) reloadContent()
  changedElsewhere.value = false
}

// Saves against the version the edit started from, with that one's line breaks. If
// the file changed elsewhere since, the edit is merged with it: cleanly merged changes
// are saved straight away; where both changed the same lines, both versions go into
// the editor between conflict markers for the user to resolve and save again.
async function save() {
  if (!editBase.value) return
  saving.value = true
  saveError.value = ''
  let edited = editContent.value
  let merged = false
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const base: VersionedContent = editBase.value
      const content = withLineBreaks(edited, lineBreakOf(base.content))
      const encoding = saveEncoding.value
      try {
        const saved = await filesApi.writeContent(props.entry.path, content, base.version, { encoding, readAs: chosenEncoding.value })
        noteWritten(saved.mod_time)
        synced.value = { content, version: saved.version, encoding, exact: true }
        editing.value = false
        changedElsewhere.value = false
        // In another encoding than before, it has to be read as that from now on.
        if (encoding !== base.encoding) readAs(tellsItself(encoding) ? undefined : encoding)
        if (merged) showToast('Merged with changes made elsewhere', 'info')
        return
      } catch (err) {
        if (!(err instanceof EditConflictError)) throw err
        if (!err.current.exact) throw new Error('The file was changed elsewhere, and some of it can’t be read any more')
        const result = mergeText(withLineBreaks(base.content, '\n'), edited, withLineBreaks(err.current.content, '\n'), 'markers')
        editBase.value = err.current
        changedElsewhere.value = false
        if (result.conflicts) {
          editContent.value = result.text
          showToast('This file was changed elsewhere in the same places — keep what you want between the markers, then save again', 'error')
          return
        }
        edited = result.text
        merged = true
      }
    }
    saveError.value = 'The file keeps changing elsewhere — try saving again'
  } catch (err) {
    saveError.value = (err as Error).message
  } finally {
    saving.value = false
  }
}

// ── Markdown + syntax highlighting ────────────────────────────────────────
const isMarkdown = computed(() => isMarkdownFile(props.entry.mime, props.entry.name))

const renderedMarkdown = computed(() => {
  if (!isMarkdown.value || textContent.value === null) return ''
  return renderMarkdown(textContent.value, props.entry.path)
})

const highlighted = computed(() => highlightFile(props.entry.name, textContent.value ?? ''))
</script>

<template>
  <!-- Escape doesn't close the preview over what is being typed, wherever the focus is -->
  <div
    class="self-stretch w-full min-w-0 flex flex-col"
    @click.stop
    @keydown.escape="editing && $event.stopPropagation()"
  >
    <!-- Toolbar: only shown when content is ready -->
    <div
      v-if="synced && !textTooLarge"
      class="shrink-0 flex items-center flex-wrap gap-x-2 gap-y-1 px-4 py-1.5 border-b border-zinc-800/60"
      @click.stop
    >
      <template v-if="editing">
        <button
          :disabled="saving"
          class="px-3 py-1.5 text-xs bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-lg transition-colors"
          @click="save"
        >{{ saving ? 'Saving…' : 'Save' }}</button>
        <button
          class="px-3 py-1.5 text-xs text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 transition-colors"
          @click="cancelEdit"
        >Cancel</button>
      </template>
      <button
        v-else
        class="px-3 py-1.5 text-xs text-zinc-400 rounded-lg transition-colors enabled:hover:text-white enabled:hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed"
        :disabled="!synced.exact || readOnly"
        @click="startEdit"
      >Edit</button>
      <!-- On a phone in a line of its own -->
      <p class="order-last min-w-0 basis-full text-xs sm:order-none sm:flex-1 sm:basis-0">
        <span v-if="saveError" class="text-red-400">{{ saveError }}</span>
        <span v-else-if="editing && changedElsewhere" class="text-amber-400">Changed elsewhere — saving will merge your edits with it</span>
        <span v-else-if="readOnly" class="text-zinc-400">This isn’t a text file, so it can’t be edited</span>
        <span v-else-if="!editing && !synced.exact" class="text-amber-400">Some of this can’t be read as {{ encodingLabel(synced.encoding) }}, so it can’t be edited. Try another encoding.</span>
      </p>
      <!-- One place for both: what it's read as and, while it's edited, saved as -->
      <div class="ml-auto flex shrink-0 items-center gap-2">
        <span class="hidden text-xs text-zinc-400 sm:block">{{ editing ? 'Save as' : 'Read as' }}</span>
        <div class="w-40 sm:w-72">
          <AppSelect
            v-if="editing"
            key="save"
            :model-value="saveEncoding"
            :options="encodingOptions('save', saveEncoding)"
            :disabled="saving"
            align="right"
            aria-label="Save as"
            @update:model-value="chosenSaveEncoding = String($event)"
          />
          <AppSelect
            v-else
            key="read"
            :model-value="synced.encoding"
            :options="encodingOptions('read', synced.encoding)"
            align="right"
            aria-label="Read as"
            @update:model-value="readAs(String($event))"
          />
        </div>
      </div>
    </div>

    <!-- Content area -->
    <div class="flex-1 min-h-0 flex flex-col">
      <EditableFileState
        :entry="entry"
        :loading="textLoading"
        :load-error="textError"
        :too-large="textTooLarge"
      >
        <textarea
          v-if="editing"
          ref="textareaRef"
          v-model="editContent"
          class="flex-1 w-full bg-zinc-900 text-zinc-100 font-mono text-sm leading-relaxed p-6 resize-none focus:outline-none"
          spellcheck="false"
        />
        <article
          v-else-if="isMarkdown && textContent !== null"
          class="flex-1 overflow-y-auto min-h-0 markdown-body px-8 py-6 w-full bg-zinc-900"
          v-html="renderedMarkdown"
        />
        <pre
          v-else-if="textContent !== null"
          class="flex-1 overflow-auto min-h-0 text-sm leading-relaxed p-6 bg-zinc-900"
        ><code class="hljs block" v-html="highlighted" /></pre>
      </EditableFileState>
    </div>
  </div>
</template>
