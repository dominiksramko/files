import { onUnmounted, ref, shallowRef } from 'vue'
import type { ZipCheck } from '@/types'
import { fileops } from '@/utils/api'
import { debounce } from '@/utils/debounce'

// A check that takes longer than this is said to run; most take a blink.
export const SLOW_CHECK_MS = 400

// Downloads several files, or folders, as a zip. What the server can't read of them is
// found out first: the zip is made while it's sent, when it's too late to ask.
// Render <IncompleteDownloadDialog> with question, isAsking and answer.
export function useZipDownload() {
  const isBusy = ref(false) // checking, or waiting for the answer
  const isSlow = ref(false)
  const isAsking = ref(false)
  const question = shallowRef<ZipCheck | null>(null)
  let decide: ((goOn: boolean) => void) | null = null

  const sayItRuns = debounce(() => { isSlow.value = true }, SLOW_CHECK_MS)
  onUnmounted(sayItRuns.cancel)

  async function check(paths: string[]): Promise<ZipCheck> {
    sayItRuns()
    try {
      return await fileops.checkZip(paths)
    } finally {
      sayItRuns.cancel()
      isSlow.value = false
    }
  }

  function ask(checked: ZipCheck): Promise<boolean> {
    question.value = checked
    isAsking.value = true
    return new Promise((resolve) => { decide = resolve })
  }

  function answer(goOn: boolean) {
    isAsking.value = false
    decide?.(goOn)
    decide = null
  }

  // Whether the browser has been given the download: from then on it shows how that
  // goes. onRefused: the server said no after all.
  async function downloadZip(paths: string[], onRefused: (message: string) => void): Promise<boolean> {
    if (isBusy.value) return false
    isBusy.value = true
    try {
      const checked = await check(paths)
      if (!checked.readable) throw new Error('The server isn’t allowed to read this')
      const isIncomplete = checked.unreadable_count > 0
      if (isIncomplete && !(await ask(checked))) return false
      fileops.downloadZip(paths, isIncomplete, onRefused)
      return true
    } finally {
      isBusy.value = false
    }
  }

  return { isBusy, isSlow, isAsking, question, answer, downloadZip }
}
