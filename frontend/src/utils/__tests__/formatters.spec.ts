import { describe, expect, it } from 'vitest'
import {
  catBg,
  catIconColor,
  catIconName,
  customViewName,
  entryCategory,
  fileCategory,
  formatDiskProgress,
  formatDuration,
  formatSizeProgress,
  formatTimeAgo,
  isKanbanFile,
  isTodoFile,
  isWatchlistFile,
} from '@/utils/formatters'
import { icons } from '@/utils/icons'

describe('formatDuration', () => {
  it('shows minutes and seconds, hours from an hour on', () => {
    expect(formatDuration(0)).toBe('0:00')
    expect(formatDuration(65.9)).toBe('1:05')
    expect(formatDuration(3600 + 2 * 60 + 3)).toBe('1:02:03')
  })
})

describe('formatSizeProgress', () => {
  const progress = { files: 3, dirs: 1, bytes: 2048, disk: 12288, done: false }

  it('says it is still scanning', () => {
    expect(formatSizeProgress(progress)).toBe('2.0 KB (scanning… 3 files, 1 folder)')
    expect(formatSizeProgress({ files: 0, dirs: 0, bytes: 0, disk: 0, done: false })).toBe('(scanning…)')
  })

  it('shows the totals once done', () => {
    expect(formatSizeProgress({ ...progress, done: true })).toBe('2.0 KB (3 files, 1 folder)')
    expect(formatSizeProgress({ files: 1, dirs: 0, bytes: 0, disk: 0, done: true })).toBe('0 B (1 file)')
    expect(formatSizeProgress({ files: 0, dirs: 0, bytes: 0, disk: 4096, done: true })).toBe('Empty')
  })

  it('says a scan that stopped early is incomplete', () => {
    expect(formatSizeProgress({ ...progress, failed: true })).toBe('2.0 KB (incomplete: 3 files, 1 folder)')
    expect(formatSizeProgress({ files: 0, dirs: 0, bytes: 0, disk: 0, done: false, failed: true })).toBe("Couldn't measure")
  })
})

describe('formatDiskProgress', () => {
  const progress = { files: 3, dirs: 1, bytes: 2048, disk: 12288, done: false }

  it('shows the space on disk, marked while still scanning', () => {
    expect(formatDiskProgress(progress)).toBe('12.0 KB…')
    expect(formatDiskProgress({ ...progress, disk: 0 })).toBe('scanning…')
    expect(formatDiskProgress({ ...progress, done: true })).toBe('12.0 KB')
    expect(formatDiskProgress({ ...progress, disk: 0, done: true })).toBe('0 B')
  })

  it('says a scan that stopped early is incomplete', () => {
    expect(formatDiskProgress({ ...progress, failed: true })).toBe('12.0 KB (incomplete)')
    expect(formatDiskProgress({ ...progress, disk: 0, failed: true })).toBe("Couldn't measure")
  })
})

describe('formatTimeAgo', () => {
  const now = Date.parse('2026-10-20T12:00:00Z')
  it('says how long ago', () => {
    expect(formatTimeAgo('2026-10-20T11:59:40Z', now)).toBe('just now')
    expect(formatTimeAgo('2026-10-20T11:55:00Z', now)).toBe('5 min ago')
    expect(formatTimeAgo('2026-10-20T09:00:00Z', now)).toBe('3 h ago')
    expect(formatTimeAgo('2026-10-19T12:00:00Z', now)).toBe('1 day ago')
    expect(formatTimeAgo('2026-10-17T11:00:00Z', now)).toBe('3 days ago')
  })
})

describe('file types with their own editor', () => {
  it('are recognised by their extension, whatever its case', () => {
    expect(isWatchlistFile('shows.watchlist')).toBe(true)
    expect(isWatchlistFile('Shows.WATCHLIST')).toBe(true)
    expect(isTodoFile('shopping.todo')).toBe(true)
    expect(isKanbanFile('project.kanban')).toBe(true)
    // The extension, not the name.
    for (const name of ['watchlist', 'watchlist.txt', 'shows.watchlist.bak', 'my watchlist']) {
      expect(isWatchlistFile(name), name).toBe(false)
    }
  })

  it('name the view they open in, which the raw-text toggle offers to go back to', () => {
    expect(customViewName('shows.watchlist')).toBe('watchlist')
    expect(customViewName('shopping.todo')).toBe('checklist')
    expect(customViewName('project.kanban')).toBe('board')
    expect(customViewName('notes.txt')).toBeNull()
    expect(customViewName('watchlist')).toBeNull()
  })

  it('are classified by extension, whatever mime the server reports', () => {
    for (const mime of ['text/plain', '', 'application/octet-stream', 'video/mp4']) {
      expect(fileCategory(mime, 'shows.watchlist'), mime).toBe('watchlist')
      expect(fileCategory(mime, 'shopping.todo'), mime).toBe('todo')
      expect(fileCategory(mime, 'project.kanban'), mime).toBe('kanban')
    }
    expect(fileCategory('text/plain', 'notes.txt')).toBe('text')
    // A folder is a folder, whatever it's called.
    expect(entryCategory('', 'shows.watchlist', true)).toBe('folder')
  })

  it('have a background, a colour and an icon of their own', () => {
    for (const category of ['watchlist', 'todo', 'kanban'] as const) {
      expect(catBg[category], category).toMatch(/^bg-/)
      expect(catIconColor[category], category).toMatch(/^text-/)
      expect(icons[catIconName[category]], category).toBeDefined()
    }
    expect(new Set([catIconName.watchlist, catIconName.todo, catIconName.kanban, catIconName.text]).size).toBe(4)
  })
})
