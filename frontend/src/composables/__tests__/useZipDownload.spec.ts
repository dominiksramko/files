// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import type { ZipCheck } from '@/types'
import IncompleteDownloadDialog from '@/components/files/IncompleteDownloadDialog.vue'
import { SLOW_CHECK_MS, useZipDownload } from '@/composables/useZipDownload'
import { fileops } from '@/utils/api'

const cleanups: (() => void)[] = []
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const COMPLETE: ZipCheck = { readable: true, unreadable: [], unreadable_count: 0 }
const INCOMPLETE: ZipCheck = { readable: true, unreadable: ['Games/Interface/libs', 'Games/Interface/maps'], unreadable_count: 5 }

// With its dialog, as the file browser has it, in the folder Games.
function mountDownloads(checkZip: () => Promise<ZipCheck>) {
  vi.spyOn(fileops, 'checkZip').mockImplementation(checkZip)
  const started = vi.spyOn(fileops, 'downloadZip').mockImplementation(() => {})
  let downloads!: ReturnType<typeof useZipDownload>
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    setup() {
      downloads = useZipDownload()
      return () => h(IncompleteDownloadDialog, { open: downloads.isAsking.value, check: downloads.question.value, folder: 'Games', onAnswer: downloads.answer })
    },
  })
  app.mount(root)
  cleanups.push(() => { app.unmount(); root.remove() })
  const press = (label: string) => [...document.querySelectorAll('button')].find((button) => button.textContent!.trim() === label)!.click()
  return { downloads, started, press, shown: () => document.querySelector('[aria-modal]')?.textContent ?? '' }
}

describe('useZipDownload', () => {
  it('hands it to the browser right away when all of it can be read', async () => {
    const { downloads, started, shown } = mountDownloads(async () => COMPLETE)
    const refused = vi.fn()
    expect(await downloads.downloadZip(['Games/Interface'], refused)).toBe(true)
    expect(started).toHaveBeenCalledExactlyOnceWith(['Games/Interface'], false, refused)
    expect([shown(), downloads.isBusy.value]).toEqual(['', false])
  })

  it('names what would be missing, and goes on without it only when told to', async () => {
    const { downloads, started, press, shown } = mountDownloads(async () => INCOMPLETE)
    for (const [label, goesOn] of [['Cancel', false], ['Download the rest', true]] as const) {
      const result = downloads.downloadZip(['Games/Interface'], vi.fn())
      await vi.advanceTimersByTimeAsync(0)
      expect(shown()).toContain('Interface/libsInterface/mapsand 3 more')
      expect(started).not.toHaveBeenCalled()
      press(label)
      expect(await result).toBe(goesOn)
      expect(downloads.isBusy.value).toBe(false)
    }
    expect(started).toHaveBeenCalledExactlyOnceWith(['Games/Interface'], true, expect.any(Function))
  })

  it('downloads nothing when there is nothing it can read, or the check fails', async () => {
    const { downloads, started } = mountDownloads(async () => ({ ...INCOMPLETE, readable: false }))
    await expect(downloads.downloadZip(['a'], vi.fn())).rejects.toThrow('isn’t allowed to read')
    vi.mocked(fileops.checkZip).mockRejectedValue(new Error('not found: a'))
    await expect(downloads.downloadZip(['a'], vi.fn())).rejects.toThrow('not found: a')
    expect([started.mock.calls.length, downloads.isBusy.value, downloads.isSlow.value]).toEqual([0, false, false])
  })

  it('says that it’s at it only when that takes a while, and takes no second one meanwhile', async () => {
    let finish!: (check: ZipCheck) => void
    const { downloads, started } = mountDownloads(() => new Promise((resolve) => { finish = resolve }))
    const result = downloads.downloadZip(['a'], vi.fn())
    expect(downloads.isSlow.value).toBe(false)
    await vi.advanceTimersByTimeAsync(SLOW_CHECK_MS)
    expect(downloads.isSlow.value).toBe(true)
    expect(await downloads.downloadZip(['b'], vi.fn())).toBe(false)
    finish(COMPLETE)
    await result
    await nextTick()
    expect(downloads.isSlow.value).toBe(false)
    expect(started).toHaveBeenCalledOnce()
  })
})
