// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import type { FileEntry } from '@/types'
import FileList from '@/components/files/FileList.vue'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()))

const file = (name: string): FileEntry => ({ name, path: name, is_dir: false, size: 1, mod_time: '2026-12-04T10:00:00Z', mime: 'text/plain', has_thumb: false })

describe('FileList', () => {
  it('marks the files an open context menu is about, and no others', async () => {
    const menuPaths = ref<string[]>([])
    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp({
      render: () => h(FileList, {
        entries: ['a.txt', 'b.txt', 'c.txt'].map(file), loading: false, currentPath: '', sortKey: 'name', sortDesc: false, selected: ['c.txt'],
        menuPaths: menuPaths.value,
        onContextMenu: (entry: FileEntry) => { menuPaths.value = [entry.path] },
      }),
    })
    app.mount(root)
    cleanups.push(() => { app.unmount(); root.remove() })
    const marked = () => [...root.querySelectorAll('tr.menu-target')].map((row) => row.textContent!.match(/\w\.txt/)![0])
    expect(marked()).toEqual([])
    root.querySelectorAll('tbody tr')[1]!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await nextTick()
    expect(marked()).toEqual(['b.txt'])
  })
})
