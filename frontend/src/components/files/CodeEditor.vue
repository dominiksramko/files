<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { defaultKeymap, history, historyKeymap, indentWithTab, selectAll } from '@codemirror/commands'
import { bracketMatching, forceParsing, indentUnit, language as languageFacet, syntaxTree } from '@codemirror/language'
import { closeSearchPanel, findNext, findPrevious, openSearchPanel, search, SearchQuery, setSearchQuery } from '@codemirror/search'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import { EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers } from '@codemirror/view'
import AppIcon from '@/components/ui/AppIcon.vue'
import AppSearchInput from '@/components/ui/AppSearchInput.vue'
import { indentUnitOf, languageOf } from '@/utils/codeLanguage'
import { debounce } from '@/utils/debounce'
import { codeTheme } from '@/utils/codeTheme'
import { isModalOpen, isTypingTarget } from '@/utils/keyboard'
import { smallestChange } from '@/utils/text'

// A text with line numbers, in the colours of its language, to read or to edit. Only
// what can be seen of it is on the page, so a large one is as quick as a small one —
// but the browser's own search and "select all" know no more than that: Ctrl+F and
// Ctrl+A are the editor's, also while the focus is elsewhere in the preview.
//
// text: what to show; every line ends with \n. What is typed isn't handed out with every
// key: currentText() has it. setText() puts another text in its place, keeping the
// cursor and the undo history. It's loaded when it's needed (TextViewer).
const props = defineProps<{ text: string; name: string; editable?: boolean }>()
const emit = defineEmits<{ save: [] }>()

const host = ref<HTMLElement | null>(null)
const view = shallowRef<EditorView | null>(null)
const mode = new Compartment()
const language = new Compartment()

function modeExtensions(editable: boolean): Extension {
  if (!editable) {
    // Focusable, so that its text can be selected and copied as a whole.
    return [EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.contentAttributes.of({ tabindex: '0' })]
  }
  return [
    history(),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    bracketMatching(),
    // Tab indents; Escape and then Tab leaves the editor (CodeMirror's own way out).
    keymap.of([{ key: 'Mod-s', run: () => { emit('save'); return true }, preventDefault: true }, indentWithTab, ...historyKeymap, ...defaultKeymap]),
  ]
}

onMounted(() => {
  view.value = new EditorView({
    parent: host.value!,
    state: EditorState.create({
      doc: props.text,
      extensions: [
        mode.of(modeExtensions(props.editable)),
        language.of([]),
        indentUnit.of(indentUnitOf(props.text)),
        lineNumbers(),
        highlightSpecialChars(),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ 'aria-label': props.name }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged || update.selectionSet) countMatches()
          if (update.viewportChanged) colourInSight()
        }),
        search({ createPanel: () => ({ dom: document.createElement('div') }), scrollToMatch: (range) => EditorView.scrollIntoView(range, { y: 'center' }) }),
        codeTheme,
      ],
    }),
  })
  if (props.editable) view.value.focus()
  loadLanguage()
  window.addEventListener('keydown', onWindowKey, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKey, true)
  colourInSight.cancel()
  view.value?.destroy()
  view.value = null
})

async function loadLanguage() {
  try {
    const support = await languageOf(props.name)?.load()
    if (support) view.value?.dispatch({ effects: language.reconfigure(support) })
  } catch {
    // Without its colours, then.
  }
}

// Far down in a large text the colours depend on everything before. The editor gives up
// on that after three seconds of work: from there on it's done for what is in sight, a
// bit at a time, so that it can be scrolled on meanwhile.
const COLOURING_MS = 50
const colourInSight = debounce(() => {
  const editor = view.value
  if (!editor?.state.facet(languageFacet) || syntaxTree(editor.state).length >= editor.viewport.to) return
  if (!forceParsing(editor, editor.viewport.to, COLOURING_MS)) colourInSight()
}, 20)

watch(() => props.editable, (editable) => {
  view.value?.dispatch({ effects: mode.reconfigure(modeExtensions(editable)) })
  if (editable) view.value?.focus()
})

function setText(text: string) {
  const change = view.value && smallestChange(view.value.state.doc.toString(), text)
  if (change) view.value!.dispatch({ changes: change })
}
watch(() => props.text, setText)

const currentText = () => view.value?.state.doc.toString() ?? props.text

// ── Find ─────────────────────────────────────────────────────────────────────
// More than that aren't counted.
const MAX_MATCHES = 9_999

const finding = ref(false)
const query = ref('')
const findField = ref<InstanceType<typeof AppSearchInput> | null>(null)
const matches = ref({ total: 0, current: 0 })
let findFrom = 0 // where the search started

const findLabel = computed(() => {
  if (!query.value) return ''
  const { total, current } = matches.value
  if (!total) return 'None'
  return `${current || '–'} / ${total === MAX_MATCHES ? `${MAX_MATCHES}+` : total}`
})

const searchQuery = () => new SearchQuery({ search: query.value, literal: true })

async function openFind() {
  const editor = view.value
  if (!editor) return
  const { main } = editor.state.selection
  findFrom = main.from
  const selected = editor.state.sliceDoc(main.from, Math.min(main.to, main.from + 200))
  finding.value = true
  openSearchPanel(editor)
  if (selected && !selected.includes('\n')) query.value = selected
  find()
  await nextTick()
  findField.value?.select()
}

function closeFind() {
  finding.value = false
  query.value = ''
  if (view.value) {
    closeSearchPanel(view.value)
    view.value.focus()
  }
}

// Marks all of them and goes to the first from where the search started.
function find() {
  const editor = view.value
  if (!editor || !finding.value) return
  const wanted = searchQuery()
  editor.dispatch({ effects: setSearchQuery.of(wanted) })
  if (wanted.valid) {
    let match = wanted.getCursor(editor.state, findFrom).next()
    if (match.done) match = wanted.getCursor(editor.state).next()
    if (!match.done) {
      const { from, to } = match.value
      editor.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) })
    }
  }
  countMatches()
}
watch(query, find)

function countMatches() {
  const editor = view.value
  if (!editor || !finding.value) return
  const wanted = searchQuery()
  const counted = { total: 0, current: 0 }
  if (wanted.valid) {
    const { main } = editor.state.selection
    const cursor = wanted.getCursor(editor.state)
    for (let match = cursor.next(); !match.done && counted.total < MAX_MATCHES; match = cursor.next()) {
      counted.total++
      if (match.value.from === main.from && match.value.to === main.to) counted.current = counted.total
    }
  }
  matches.value = counted
}

function step(backwards: boolean) {
  if (view.value && query.value) (backwards ? findPrevious : findNext)(view.value)
}

// ── Keys that are the editor's wherever the focus is ─────────────────────────
function onWindowKey(event: KeyboardEvent) {
  const editor = view.value
  // Not of a file beside the one on show, nor behind a dialog.
  if (!editor || isModalOpen() || host.value?.closest('[inert]')) return
  const isCommand = (event.ctrlKey || event.metaKey) && !event.altKey
  const key = event.key.toLowerCase()
  if (isCommand && !event.shiftKey && key === 'f') openFind()
  else if (finding.value && (event.key === 'F3' || (isCommand && key === 'g'))) step(event.shiftKey)
  else if (isCommand && key === 'a' && !isTypingTarget(event.target)) {
    editor.focus()
    selectAll(editor)
  } else return
  event.preventDefault()
  event.stopPropagation()
}

defineExpose({ currentText, setText, openFind, view })
</script>

<template>
  <div class="relative flex min-h-0 flex-1 flex-col bg-zinc-900">
    <!-- Over the text, which doesn't move for it — but on a phone above it, where it would
         hide the first lines -->
    <div
      v-if="finding"
      role="search"
      class="m-2 flex items-center gap-1 rounded-xl border border-zinc-700 bg-zinc-900 p-1.5 shadow-xl sm:absolute sm:right-5 sm:top-2 sm:z-10 sm:m-0 sm:w-96"
    >
      <AppSearchInput
        ref="findField"
        v-model="query"
        label="Find in this file"
        placeholder="Find…"
        class="min-w-0 flex-1"
        @clear="closeFind"
        @keydown.enter.prevent="step(($event as KeyboardEvent).shiftKey)"
      />
      <span class="w-20 shrink-0 text-center text-xs tabular-nums text-zinc-400" aria-live="polite">{{ findLabel }}</span>
      <button
        v-for="{ label, icon, action } in [
          { label: 'Previous match', icon: 'chevronUp' as const, action: () => step(true) },
          { label: 'Next match', icon: 'chevronDown' as const, action: () => step(false) },
          { label: 'Close', icon: 'x' as const, action: closeFind },
        ]"
        :key="label"
        type="button"
        class="shrink-0 rounded-md p-1.5 text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white focus-visible:outline-2 focus-visible:outline-blue-500"
        :aria-label="label"
        :title="label"
        @click="action"
      >
        <AppIcon :name="icon" class="size-4" />
      </button>
    </div>
    <div ref="host" class="min-h-0 flex-1" />
  </div>
</template>
