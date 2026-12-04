// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, nextTick, onMounted, ref, type Ref } from 'vue'
import type { FileEntry } from '@/types'
import { RETRY_SAVE_MS, SAVED_SHOWN_MS, useEditableFile } from '@/composables/useFileContent'
import { useToast } from '@/composables/useToast'
import { EditConflictError, files as filesApi, type VersionedContent } from '@/utils/api'

const AUTO_SAVE_MS = 800
const SAVED = { version: 'v2', mod_time: '2026-01-01T00:00:01Z' } as Awaited<ReturnType<typeof filesApi.writeContent>>
const readAs = (content: string, version: string, exact = true): VersionedContent => ({ content, version, encoding: 'utf-8', exact })
const cleanups: (() => void)[] = []

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// An editor over a file that says "first", loaded and ready.
async function openEditor(options: Partial<Parameters<typeof useEditableFile<string>>[1]> = {}) {
  const entry = { path: 'notes.todo', name: 'notes.todo', size: 5, mod_time: '2026-01-01T00:00:00Z' } as FileEntry
  vi.spyOn(filesApi, 'readContent').mockResolvedValue(readAs('first', 'v1'))
  const state = ref('')
  let saveLabel!: Readonly<Ref<string>>
  let ready!: Readonly<Ref<boolean>>
  const app = createApp(defineComponent({
    setup() {
      ({ saveLabel, ready } = useEditableFile(entry, { state, parse: (content) => content, serialize: (text) => text, ...options }))
      return () => null
    },
  }))
  app.mount(document.createElement('div'))
  cleanups.push(() => app.unmount())
  const readyAtFirst = ready.value
  await vi.advanceTimersByTimeAsync(0)
  return { state, saveLabel, ready, readyAtFirst }
}

describe('useEditableFile', () => {
  it('says that it saves and that it has, for a moment each', async () => {
    let finishSave!: () => void
    const write = vi.spyOn(filesApi, 'writeContent').mockImplementation(() => new Promise((resolve) => {
      finishSave = () => resolve({ version: 'v2', mod_time: '2026-01-01T00:00:01Z' } as Awaited<ReturnType<typeof filesApi.writeContent>>)
    }))
    const { state, saveLabel } = await openEditor()
    expect(saveLabel.value).toBe('')

    state.value = 'second'
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_MS)
    expect(write).toHaveBeenCalledWith('notes.todo', 'second', 'v1')
    expect(saveLabel.value).toBe('Saving…')
    finishSave()
    await vi.advanceTimersByTimeAsync(0)
    expect(saveLabel.value).toBe('Saved')
    await vi.advanceTimersByTimeAsync(SAVED_SHOWN_MS)
    expect(saveLabel.value).toBe('')
  })

  it('does not cut the next save short with the end of the last one', async () => {
    vi.spyOn(filesApi, 'writeContent').mockResolvedValue({ version: 'v2', mod_time: '2026-01-01T00:00:01Z' } as Awaited<ReturnType<typeof filesApi.writeContent>>)
    const { state, saveLabel } = await openEditor()
    state.value = 'second'
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_MS)
    expect(saveLabel.value).toBe('Saved')
    await vi.advanceTimersByTimeAsync(SAVED_SHOWN_MS - AUTO_SAVE_MS - 100)
    state.value = 'third'
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_MS)
    // The first save's two seconds end now; the second one's have only begun.
    await vi.advanceTimersByTimeAsync(200)
    expect(saveLabel.value).toBe('Saved')
    await vi.advanceTimersByTimeAsync(SAVED_SHOWN_MS)
    expect(saveLabel.value).toBe('')
  })

  it('tries a save that failed again by itself, saying so once and that it is not saved until it is', async () => {
    const write = vi.spyOn(filesApi, 'writeContent').mockRejectedValue(new Error('Failed to fetch'))
    const { toast } = useToast()
    const { state, saveLabel } = await openEditor()
    state.value = 'second'
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_MS)
    expect(saveLabel.value).toBe('Not saved')
    expect(toast.value).toMatchObject({ message: 'Failed to fetch' })

    toast.value = null
    await vi.advanceTimersByTimeAsync(RETRY_SAVE_MS)
    expect(write).toHaveBeenCalledTimes(2)
    expect(toast.value).toBeNull()

    write.mockResolvedValue(SAVED)
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(0)
    expect(write).toHaveBeenLastCalledWith('notes.todo', 'second', 'v1')
    expect(saveLabel.value).toBe('Saved')
    await vi.advanceTimersByTimeAsync(RETRY_SAVE_MS * 2)
    expect(write).toHaveBeenCalledTimes(3)
  })

  it('is saved again once an edit that could not be saved is undone', async () => {
    vi.spyOn(filesApi, 'writeContent').mockRejectedValue(new Error('Failed to fetch'))
    const { state, saveLabel } = await openEditor()
    state.value = 'second'
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_MS)
    state.value = 'first'
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_MS)
    expect(saveLabel.value).toBe('')
  })

  it('saves at once when the page is left, and not again after it', async () => {
    const leaving: [string, () => void][] = [
      ['closed', () => window.dispatchEvent(new Event('pagehide'))],
      ['another tab or app', () => {
        vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
        document.dispatchEvent(new Event('visibilitychange'))
      }],
      ['the editor goes', () => cleanups.pop()!()],
    ]
    for (const [how, leave] of leaving) {
      const write = vi.spyOn(filesApi, 'writeContent').mockClear().mockResolvedValue(SAVED)
      const { state } = await openEditor()
      state.value = 'second'
      await nextTick()
      leave()
      await vi.advanceTimersByTimeAsync(0)
      expect(write, how).toHaveBeenCalledOnce()
      await vi.advanceTimersByTimeAsync(AUTO_SAVE_MS * 2)
      expect(write, how).toHaveBeenCalledOnce()
    }
  })

  it('tries a last time to save what failed when the editor goes, and then stops', async () => {
    const write = vi.spyOn(filesApi, 'writeContent').mockRejectedValue(new Error('Failed to fetch'))
    const { state } = await openEditor()
    state.value = 'second'
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_MS)
    const { toast } = useToast()
    toast.value = null
    cleanups.pop()!()
    await vi.advanceTimersByTimeAsync(0)
    expect(toast.value).toMatchObject({ message: 'Failed to fetch' }) // now it's lost
    await vi.advanceTimersByTimeAsync(RETRY_SAVE_MS * 3)
    expect(write).toHaveBeenCalledTimes(2)
  })

  it('is ready once the content is in the editor, and never for a file that could not be read', async () => {
    const { ready, readyAtFirst } = await openEditor()
    expect([readyAtFirst, ready.value]).toEqual([false, true])
    vi.spyOn(filesApi, 'readContent').mockRejectedValue(new Error('gone'))
    const app = createApp(defineComponent({
      setup() {
        const editor = useEditableFile({ path: 'x', name: 'x', size: 1, mod_time: '' } as FileEntry, { state: ref(''), parse: String, serialize: String })
        onMounted(() => { failed = editor })
        return () => null
      },
    }))
    let failed!: ReturnType<typeof useEditableFile>
    app.mount(document.createElement('div'))
    cleanups.push(() => app.unmount())
    await vi.advanceTimersByTimeAsync(0)
    expect([failed.loadError.value, failed.ready.value]).toEqual([true, false])
  })

  it('saves nothing over what it can’t read completely', async () => {
    const { toast } = useToast()
    const { state, saveLabel } = await openEditor()
    const write = vi.spyOn(filesApi, 'writeContent').mockRejectedValue(new EditConflictError(readAs('first \uFFFD', 'v2', false)))
    state.value = 'mine'
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_MS)
    expect(write).toHaveBeenCalledExactlyOnceWith('notes.todo', 'mine', 'v1')
    expect([state.value, saveLabel.value]).toEqual(['mine', 'Not saved'])
    expect(toast.value!.message).toContain('can’t be read')

    vi.spyOn(filesApi, 'readContent').mockResolvedValue(readAs('\uFFFD', 'v1', false))
    let editor!: ReturnType<typeof useEditableFile>
    const app = createApp(defineComponent({
      setup() {
        editor = useEditableFile({ path: 'x', name: 'x', size: 1, mod_time: '' } as FileEntry, { state: ref(''), parse: String, serialize: String })
        return () => null
      },
    }))
    app.mount(document.createElement('div'))
    cleanups.push(() => app.unmount())
    await vi.advanceTimersByTimeAsync(0)
    expect([editor.loadError.value, editor.ready.value]).toEqual([true, false])
  })

  it('puts two edits together the way its format asks for', async () => {
    const merge = vi.fn((base: string, mine: string, theirs: string) => ({ text: `${base}+${mine}+${theirs}`, conflicts: 0 }))
    const { state } = await openEditor({ merge })
    const write = vi.spyOn(filesApi, 'writeContent')
      .mockRejectedValueOnce(new EditConflictError(readAs('theirs', 'v2')))
      .mockResolvedValue({ version: 'v3', mod_time: '2026-01-01T00:00:01Z' } as Awaited<ReturnType<typeof filesApi.writeContent>>)
    state.value = 'mine'
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_MS)
    expect(merge).toHaveBeenCalledWith('first', 'mine', 'theirs')
    expect(write).toHaveBeenLastCalledWith('notes.todo', 'first+mine+theirs', 'v2')
  })

  it('reports a save that failed only when a person had changed something', async () => {
    vi.spyOn(filesApi, 'writeContent').mockRejectedValue(new Error('disk full'))
    const { toast } = useToast()
    toast.value = null
    const { state } = await openEditor({ hasOwnEdits: (saved, current) => saved === 'first' && !current.startsWith('looked up') })
    state.value = 'looked up'
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_MS)
    expect(toast.value).toBeNull()
    state.value = 'typed'
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_MS)
    expect(toast.value).toMatchObject({ message: 'disk full' })
  })
})
