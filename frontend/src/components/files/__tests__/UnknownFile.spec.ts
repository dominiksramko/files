// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { FileEntry } from '@/types'
import FilePreview from '@/components/files/FilePreview.vue'
import { FILE_CONTENT_SIZE_LIMIT } from '@/composables/useFileContent'
import { files as filesApi, NotTextError } from '@/utils/api'

// The video player asks a media query as it's imported, which jsdom doesn't have.
vi.hoisted(() => {
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList
})

// The editor measures its text, which jsdom doesn't lay out.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.restoreAllMocks()
})

// The preview over a file of an unknown type, as the server has it.
async function openPreview({ isText, size = 32 }: { isText: boolean; size?: number }) {
  const read = vi.spyOn(filesApi, 'readContent').mockImplementation(async (_path, { onlyText } = {}) => {
    if (onlyText && !isText) throw new NotTextError()
    return { content: isText ? 'set realmlist example' : 'MZ\u0090', version: 'v1', encoding: 'windows-1252', exact: true }
  })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { render: () => null } }] })
  await router.push('/')
  const rawText = ref(false)
  const entry = { name: 'realmlist.wtf', path: 'realmlist.wtf', is_dir: false, size, mod_time: 'now', mime: 'application/octet-stream', has_thumb: false } as FileEntry
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(FilePreview, { entry, hasPrev: false, hasNext: false, index: 0, total: 1, rawText: rawText.value, onToggleRawText: () => { rawText.value = !rawText.value } }),
  })
  app.use(router)
  app.mount(root)
  cleanups.push(() => { app.unmount(); root.remove() })
  const button = (label: string) => [...document.querySelectorAll('button')].find((candidate) => candidate.textContent!.trim() === label)
  return { read, button, shown: () => document.querySelector('.cm-content')?.textContent }
}

describe('a file of an unknown type', () => {
  it('is shown and edited as any text when it is one', async () => {
    const { button, shown } = await openPreview({ isText: true })
    await vi.waitFor(() => expect(shown()).toBe('set realmlist example'))
    expect(button('Edit')!.disabled).toBe(false)
  })

  it('is offered for download when it isn’t, and shown as text on demand, not to be edited', async () => {
    const { button, shown } = await openPreview({ isText: false })
    await vi.waitFor(() => expect(button('View as text')).toBeDefined())
    expect(shown()).toBeUndefined()
    button('View as text')!.click()
    await vi.waitFor(() => expect(shown()).toBe('MZ•')) // a dot for what can't be shown
    expect(button('Edit')!.disabled).toBe(true)
    expect(document.body.textContent).toContain('This isn’t a text file')
  })

  it('isn’t even asked about when it’s too large to show', async () => {
    const { read, button } = await openPreview({ isText: true, size: FILE_CONTENT_SIZE_LIMIT + 1 })
    await vi.waitFor(() => expect(document.body.textContent).toContain('Download'))
    expect(button('View as text')).toBeUndefined()
    expect(read).not.toHaveBeenCalled()
  })
})
