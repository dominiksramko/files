// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { EditorView } from '@codemirror/view'
import type { FileEntry } from '@/types'
import TextViewer from '@/components/files/TextViewer.vue'
import { EditConflictError, files as filesApi, type VersionedContent } from '@/utils/api'

// The editor measures its text, which jsdom doesn't lay out.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList
Range.prototype.getBoundingClientRect = () => new DOMRect()

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.restoreAllMocks()
})

// The viewer over a file that reads as this, or as the given text in another encoding.
async function openFile(file: Partial<VersionedContent>, { inOther = {}, url = '/?preview=old.txt', initialEdit = false }: { inOther?: Record<string, string>; url?: string; initialEdit?: boolean } = {}) {
  const asDetected: VersionedContent = { content: '', version: 'v1', encoding: 'utf-8', exact: true, ...file }
  const read = vi.spyOn(filesApi, 'readContent').mockImplementation(async (_path, { encoding } = {}) =>
    encoding ? { ...asDetected, encoding, content: inOther[encoding] ?? asDetected.content } : asDetected)
  const write = vi.spyOn(filesApi, 'writeContent').mockResolvedValue({ version: 'v2', mod_time: 'later' })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { render: () => null } }] })
  await router.push(url)
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(TextViewer, { initialEdit, entry: { name: 'old.txt', path: 'old.txt', size: 9, mod_time: 'now', mime: 'text/plain' } as FileEntry }) })
  app.use(router)
  app.mount(root)
  cleanups.push(() => { app.unmount(); root.remove() })
  await vi.waitFor(() => expect(root.querySelector('.cm-content')).not.toBeNull())

  const button = (label: string) => [...root.querySelectorAll('button')].find((candidate) => candidate.textContent!.trim() === label)!
  const editor = () => EditorView.findFromDOM(root.querySelector<HTMLElement>('.cm-editor')!)!
  const select = (label: string) => root.querySelector<HTMLButtonElement>(`[role="combobox"][aria-label="${label}"]`)
  return {
    root, read, write, router, button, select,
    shown: () => editor().state.doc.toString(),
    isEditing: () => editor().state.facet(EditorView.editable),
    click: async (label: string) => { button(label).click(); await nextTick() },
    // In place of what is there.
    type: (text: string) => editor().dispatch({ changes: { from: 0, to: editor().state.doc.length, insert: text } }),
    pick: async (label: string, option: string) => {
      select(label)!.click()
      await nextTick()
      ;[...document.querySelectorAll<HTMLElement>('[role="option"]')].find((candidate) => candidate.textContent!.trim() === option)!.click()
      await nextTick()
    },
  }
}

describe('TextViewer', () => {
  it('saves a file in its own encoding, with its own line breaks', async () => {
    const { click, type, write, shown } = await openFile({ content: 'name = André\r\nport = 1\r\n', encoding: 'windows-1252' })
    await click('Edit')
    type('name = André\nport = 2\n')
    await click('Save')
    expect(write).toHaveBeenCalledExactlyOnceWith('old.txt', 'name = André\r\nport = 2\r\n', 'v1', { encoding: 'windows-1252', readAs: undefined })
    await vi.waitFor(() => expect(shown()).toContain('port = 2'))
  })

  it('reads it in another encoding on demand, which the URL keeps', async () => {
    const { pick, shown, select, router, click, type, write } = await openFile({ content: 'èasto', encoding: 'windows-1252' }, { inOther: { 'windows-1250': 'často' } })
    expect(select('Read as')!.textContent).toBe('Windows 1252')
    await pick('Read as', 'Central European (Windows 1250)')
    await vi.waitFor(() => expect(shown()).toBe('často'))
    expect(router.currentRoute.value.query).toEqual({ preview: 'old.txt', encoding: 'windows-1250' })
    await click('Edit')
    type('často?')
    await click('Save')
    expect(write).toHaveBeenCalledWith('old.txt', 'často?', 'v1', { encoding: 'windows-1250', readAs: 'windows-1250' })
  })

  it('opens in the encoding the URL names, if that is about this file', async () => {
    const inOther = { 'windows-1250': 'často' }
    expect((await openFile({ content: 'èasto' }, { inOther, url: '/?preview=old.txt&encoding=windows-1250' })).shown()).toBe('často')
    expect((await openFile({ content: 'èasto' }, { inOther, url: '/?preview=other.txt&encoding=windows-1250' })).shown()).toBe('èasto')
  })

  it('can’t be edited while some of it can’t be read', async () => {
    const { root, button, isEditing, click } = await openFile({ content: 'Andr�', exact: false })
    expect(button('Edit').disabled).toBe(true)
    expect(root.textContent).toContain('Some of this can’t be read as UTF-8')
    await click('Edit')
    expect(isEditing()).toBe(false)
    const asNew = await openFile({ content: 'Andr\uFFFD', exact: false }, { initialEdit: true })
    expect(asNew.isEditing()).toBe(false)
  })

  it('saves it as another encoding, and reads it as that from then on', async () => {
    const { click, pick, write, router } = await openFile({ content: 'často' }, { inOther: { 'windows-1250': 'často' } })
    await click('Edit')
    await pick('Save as', 'Central European (Windows 1250)')
    await click('Save')
    expect(write).toHaveBeenCalledWith('old.txt', 'často', 'v1', { encoding: 'windows-1250', readAs: undefined })
    await vi.waitFor(() => expect(router.currentRoute.value.query.encoding).toBe('windows-1250'))
    await click('Edit')
    await pick('Save as', 'UTF-8')
    await click('Save')
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ preview: 'old.txt' }))
  })

  it('leaves Escape to the preview only while nothing is being typed', async () => {
    const { click, select } = await openFile({ content: 'one' })
    const closePreview = vi.fn()
    window.addEventListener('keydown', closePreview)
    cleanups.push(() => window.removeEventListener('keydown', closePreview))
    const escape = (target: HTMLElement) => target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    escape(select('Read as')!)
    expect(closePreview).toHaveBeenCalledOnce()
    await click('Edit')
    escape(select('Save as')!)
    expect(closePreview).toHaveBeenCalledOnce()
  })

  it('keeps what was typed when it can’t be saved', async () => {
    const { click, type, shown, isEditing, write, root } = await openFile({ content: 'André', encoding: 'windows-1252' })
    write.mockRejectedValue(new Error('“č” can’t be saved in this encoding.'))
    await click('Edit')
    type('často')
    await click('Save')
    await vi.waitFor(() => expect(root.textContent).toContain('“č” can’t be saved'))
    expect([shown(), isEditing()]).toEqual(['často', true])
  })

  it('merges with a change made elsewhere line by line, whatever the line breaks', async () => {
    const { click, type, write } = await openFile({ content: 'one\r\ntwo\r\nthree\r\n', encoding: 'windows-1252' })
    write.mockRejectedValueOnce(new EditConflictError({ content: 'ONE\ntwo\nthree\n', version: 'v2', encoding: 'utf-8', exact: true }))
    await click('Edit')
    type('one\ntwo\nTHREE\n')
    await click('Save')
    // In the encoding and with the line breaks it has by now.
    await vi.waitFor(() => expect(write).toHaveBeenLastCalledWith('old.txt', 'ONE\ntwo\nTHREE\n', 'v2', { encoding: 'utf-8', readAs: undefined }))
  })

  it('saves nothing over a change it can’t read', async () => {
    const { click, type, shown, isEditing, write, root } = await openFile({ content: 'one' })
    write.mockRejectedValue(new EditConflictError({ content: '�', version: 'v2', encoding: 'utf-8', exact: false }))
    await click('Edit')
    type('two')
    await click('Save')
    await vi.waitFor(() => expect(root.textContent).toContain('can’t be read any more'))
    expect(write).toHaveBeenCalledOnce()
    expect([shown(), isEditing()]).toEqual(['two', true])
  })
})
