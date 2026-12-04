import { computed, nextTick, onBeforeUnmount, onMounted, ref, toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue'
import type { FileEntry } from '@/types'
import { EditConflictError, files as filesApi, NotTextError, type VersionedContent } from '@/utils/api'
import { useToast } from '@/composables/useToast'
import { debounce } from '@/utils/debounce'
import { mergeText, type MergeResult } from '@/utils/merge'

// Files larger than this aren't loaded into the browser for viewing or editing.
export const FILE_CONTENT_SIZE_LIMIT = 2 * 1024 * 1024 // 2 MB

// Loads a file's text content and version on mount (aborted on unmount) and
// hands it to onLoaded. When the file's mod_time changes afterwards (reported by
// the folder watch stream) and the change isn't one of ours (see noteWritten),
// onChangedElsewhere runs; fetchContent gets the new content.
// how: the encoding to read it in, when that isn't left to the server; onlyText: a file
// that isn't text isn't loaded, and notText says so.
// Pair with <EditableFileState> to render the loading/error/too-large states.
export function useFileContent(
  entry: MaybeRefOrGetter<FileEntry>,
  onLoaded: (file: VersionedContent) => void,
  onChangedElsewhere?: () => void,
  how: () => { encoding?: string; onlyText?: boolean } = () => ({}),
) {
  const loading   = ref(false)
  const loadError = ref(false)
  const notText   = ref(false)
  const tooLarge  = ref(false)
  let loaded = false
  let knownModTime = toValue(entry).mod_time
  let fetchController: AbortController | null = null

  onMounted(async () => {
    const file = toValue(entry)
    if (file.size > FILE_CONTENT_SIZE_LIMIT) {
      tooLarge.value = true
      return
    }
    loading.value = true
    fetchController = new AbortController()
    try {
      onLoaded(await filesApi.readContent(file.path, { ...how(), signal: fetchController.signal }))
      loaded = true
    } catch (err) {
      if (err instanceof NotTextError) notText.value = true
      else if ((err as Error).name !== 'AbortError') loadError.value = true
    } finally {
      loading.value = false
    }
  })

  onBeforeUnmount(() => fetchController?.abort())

  watch(() => toValue(entry).mod_time, (modTime) => {
    if (modTime === knownModTime) return
    knownModTime = modTime
    if (loaded) onChangedElsewhere?.()
  })

  function fetchContent(): Promise<VersionedContent> {
    return filesApi.readContent(toValue(entry).path, { encoding: how().encoding })
  }

  // Records the mod_time of our own save, so its echo from the watch stream
  // isn't mistaken for a change made elsewhere.
  function noteWritten(modTime: string) {
    knownModTime = modTime
  }

  return { loading, loadError, tooLarge, notText, fetchContent, noteWritten }
}

// How long "Saved" is said before saveLabel is empty again.
export const SAVED_SHOWN_MS = 2000
// How long after a failed save it's tried again, if nothing calls for it sooner.
export const RETRY_SAVE_MS = 15_000

interface EditableFileOptions<T> {
  // Editor state; deep-watched, and every change after the initial load is auto-saved.
  state: Ref<T>
  parse: (content: string) => T
  serialize: (state: T) => string
  // Runs right after content is parsed into `state` (on load, and on reload after
  // a change made elsewhere) — changes made here (e.g. seeding an empty file)
  // don't count as edits and aren't saved on their own.
  onLoaded?: () => void
  // Gives entries of a freshly parsed state the ids of the same entries in the
  // previous state (see adoptIds in utils/merge.ts), so a reload or merge
  // doesn't close dialogs or move focus.
  carryOverIds?: (previous: T, next: T) => void
  // Puts two edits of the same file together; line by line unless the format
  // needs to know more (a title that moved is still the same title).
  merge?: (base: string, mine: string, theirs: string) => MergeResult
  // Whether a person changed something, for an editor that also changes its file
  // by itself: a save that fails without that is not reported.
  hasOwnEdits?: (saved: string, current: string) => boolean
}

// Structured editor over a text file: parses the content into `state` on load,
// then auto-saves the serialized state 800 ms after each change — at once when
// the editor goes, the page is closed or another tab or app comes to the front.
// A save that fails (no connection) is tried again by itself: every now and then,
// and as soon as the connection is back. saveLabel says so: "Saving…", then
// "Saved" for a moment, "Not saved" while it fails, otherwise ''. It comes and
// goes, so show it where that moves nothing.
//
// Several people (or devices) can edit the same file: each save is based on the
// version last seen, and changes saved elsewhere — reported by the watch stream,
// or by a refused save — are merged into the editor (options.merge). Where both
// sides changed the same thing, the local version wins. ready: the content is in
// the editor; before that (and when it couldn't be read) nothing is saved.
//
// The file is saved as UTF-8, whatever it was in: anything can be typed here.
export function useEditableFile<T>(entry: MaybeRefOrGetter<FileEntry>, options: EditableFileOptions<T>) {
  const { show: showToast } = useToast()
  const merge = options.merge ?? ((base, mine, theirs) => mergeText(base, mine, theirs, 'mine'))

  const ready     = ref(false) // gates auto-save until the initial content is loaded
  const saveState = ref<'idle' | 'saving' | 'saved' | 'failed'>('idle')
  const saveLabel = computed(() => ({ idle: '', saving: 'Saving…', saved: 'Saved', failed: 'Not saved' })[saveState.value])
  const forgetSaved = debounce(() => { saveState.value = 'idle' }, SAVED_SHOWN_MS)

  // The version on disk the editor is based on, and the editor's serialization
  // of it: the merge base, and what "no local changes" is measured against.
  let syncedVersion = ''
  let syncedSerialized = ''

  const serializeState = () => options.serialize(options.state.value)
  const hasLocalChanges = () => serializeState() !== syncedSerialized

  function showContent(content: string) {
    const next = options.parse(content)
    options.carryOverIds?.(options.state.value, next)
    options.state.value = next
  }

  // Saved from here, a file that can't be read completely would lose the rest.
  function refuseUnreadable(file: VersionedContent) {
    if (!file.exact) throw new Error('Some of this file can’t be read, so it can’t be edited here')
  }

  function load(file: VersionedContent) {
    refuseUnreadable(file)
    showContent(file.content)
    options.onLoaded?.()
    syncedVersion = file.version
    syncedSerialized = serializeState()
  }

  // Moves the editor onto `remote`, merging in unsaved local edits (the deep
  // watcher then saves the merged result).
  function applyRemote(remote: VersionedContent) {
    if (remote.version === syncedVersion) return
    refuseUnreadable(remote)
    if (!hasLocalChanges()) {
      load(remote)
      return
    }
    const theirs = options.serialize(options.parse(remote.content))
    const merged = merge(syncedSerialized, serializeState(), theirs)
    showContent(merged.text)
    syncedVersion = remote.version
    syncedSerialized = theirs
    if (merged.conflicts) showToast('Merged with changes made elsewhere — where you both edited the same item, yours was kept', 'info')
  }

  const { loading, loadError, tooLarge, fetchContent, noteWritten } = useFileContent(
    entry,
    (file) => {
      load(file)
      nextTick(() => { ready.value = true })
    },
    () => enqueue(async () => applyRemote(await fetchContent())),
  )

  // Saves and pulls run one at a time, so a pull never lands between a save's
  // request and its bookkeeping.
  let syncQueue = Promise.resolve()
  function enqueue(task: () => Promise<void>) {
    syncQueue = syncQueue.then(task).catch((err) => {
      showToast((err as Error).message, 'error')
    })
  }

  let pendingSave = false

  async function saveNow() {
    pendingSave = false
    debouncedSave.cancel()
    retrySave.cancel()
    if (!hasLocalChanges()) {
      if (saveState.value === 'failed') saveState.value = 'idle'
      return
    }
    const isRetry = saveState.value === 'failed'
    forgetSaved.cancel()
    saveState.value = 'saving'
    try {
      // A refused save is merged with the newer version and retried.
      for (let attempt = 0; attempt < 3 && hasLocalChanges(); attempt++) {
        const content = serializeState()
        try {
          const saved = await filesApi.writeContent(toValue(entry).path, content, syncedVersion)
          syncedVersion = saved.version
          syncedSerialized = content
          noteWritten(saved.mod_time)
          break
        } catch (err) {
          if (!(err instanceof EditConflictError)) throw err
          applyRemote(err.current)
        }
      }
      saveState.value = 'saved'
      forgetSaved()
    } catch (err) {
      pendingSave = true
      if (mounted) retrySave()
      const isMine = options.hasOwnEdits?.(syncedSerialized, serializeState()) ?? true
      saveState.value = isMine ? 'failed' : 'idle'
      // Said once, not with every try — and at the end, when it's lost.
      if (isMine && (!isRetry || !mounted)) throw err
    }
  }
  const debouncedSave = debounce(() => enqueue(saveNow), 800)
  const retrySave = debounce(() => enqueue(saveNow), RETRY_SAVE_MS)

  let mounted = true
  function saveWhatIsLeft() {
    if (pendingSave) enqueue(saveNow)
  }
  const saveWhenHidden = () => { if (document.visibilityState === 'hidden') saveWhatIsLeft() }
  window.addEventListener('online', saveWhatIsLeft)
  window.addEventListener('pagehide', saveWhatIsLeft)
  document.addEventListener('visibilitychange', saveWhenHidden)

  watch(
    options.state,
    () => {
      if (!ready.value) return
      pendingSave = true
      debouncedSave()
    },
    { deep: true },
  )

  onBeforeUnmount(() => {
    mounted = false
    window.removeEventListener('online', saveWhatIsLeft)
    window.removeEventListener('pagehide', saveWhatIsLeft)
    document.removeEventListener('visibilitychange', saveWhenHidden)
    debouncedSave.cancel()
    retrySave.cancel()
    saveWhatIsLeft()
    forgetSaved.cancel()
  })

  return { loading, loadError, tooLarge, ready, saveLabel }
}
