// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive, type Component } from 'vue'
import WatchlistStateWhere from '@/components/files/WatchlistStateWhere.vue'
import WatchlistTitleDialogs from '@/components/files/WatchlistTitleDialogs.vue'
import { makeEntry, type WatchlistEntry, type WatchStatus } from '@/utils/watchlist'

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.restoreAllMocks()
})

// Mounts one of the small editors, open, over an entry with these details.
function mountEditor(editor: Component, details: Partial<WatchlistEntry> = {}, props: Record<string, unknown> = {}) {
  const entry = reactive<WatchlistEntry>({ ...makeEntry('Severance (2022)', 'watching'), ...details })
  const closes: number[] = []
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(editor, { open: true, entry, entries: [entry], onClose: () => closes.push(1), ...props }) })
  app.mount(root)
  cleanups.push(() => { app.unmount(); root.remove() })
  return { entry, closes, dialog: document.querySelector<HTMLElement>('[role="dialog"]')! }
}

const button = (dialog: HTMLElement, label: string) =>
  [...dialog.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => candidate.textContent!.trim() === label)!

async function type(input: HTMLInputElement, text: string) {
  input.value = text
  input.dispatchEvent(new Event('input'))
  await nextTick()
}

describe('WatchlistProgressDialog', () => {
  const stepper = (dialog: HTMLElement, name: string) => dialog.querySelector<HTMLElement>(`[role="group"][aria-label="${name}"]`)!
  const step = (dialog: HTMLElement, name: string, direction: 'more' | 'less') =>
    stepper(dialog, name).querySelector<HTMLButtonElement>(`button[title="${name}: one ${direction}"]`)!
  const TMDB_LINK = 'https://www.themoviedb.org/tv/95396'
  // The names of the dialog's rows, in order.
  const rowNames = (dialog: HTMLElement) =>
    [...dialog.querySelectorAll('.space-y-2 > *')].map((row) => row.firstElementChild!.textContent!.replace(/\s+/g, ' ').trim())

  // Mounts the editor on a server that looks titles up (or doesn't), once it has
  // said so. Whether it does is kept for the whole app, so each gets its own copy.
  async function mountProgress(details: Partial<WatchlistEntry>, lookupAvailable = true) {
    vi.resetModules()
    const api = await import('@/utils/api')
    const asked = vi.spyOn(api.titles, 'available').mockResolvedValue(lookupAvailable)
    const { default: FreshProgressDialog } = await import('@/components/files/WatchlistProgressDialog.vue')
    const mounted = mountEditor(FreshProgressDialog, details)
    await vi.waitFor(() => expect(asked).toHaveBeenCalled())
    await nextTick()
    await nextTick()
    return mounted
  }

  it('has one row per setting, each control on the right of its name', async () => {
    const { dialog } = await mountProgress({ progress: 'S2 E5', episodes: [9, 10], link: TMDB_LINK })
    expect(rowNames(dialog)).toEqual(['Season', 'Episode of 10'])
    for (const row of dialog.querySelectorAll('.space-y-2 > *')) {
      expect(row.className).toContain('justify-between')
      expect(row.children).toHaveLength(2)
    }
  })

  it('steps the season and the episode of a title counted by season', async () => {
    const { entry, dialog } = await mountProgress({ progress: 'S2 E5', episodes: [9, 10], link: TMDB_LINK })
    step(dialog, 'Episode', 'more').click()
    expect(entry.progress).toBe('S2 E6')
    // Going back a season puts it at that season's start.
    step(dialog, 'Season', 'less').click()
    expect(entry.progress).toBe('S1 E0')
    await nextTick()
    expect(dialog.textContent).toContain('of 9')
  })

  it('switches the way a title typed by hand counts, with only the rows that way has', async () => {
    const { entry, dialog } = await mountProgress({ progress: 'S2 E5', episodes: [9, 10] })
    expect(rowNames(dialog)).toEqual(['Counted by', 'Season', 'Episode of 10'])
    button(dialog, 'Episodes').click()
    await nextTick()
    expect(entry.progress).toBe('E14')
    expect(rowNames(dialog)).toEqual(['Counted by', 'Episode of 19', 'Episodes in all'])

    button(dialog, 'Nothing').click()
    await nextTick()
    expect(entry.progress).toBe('')
    expect(rowNames(dialog)).toEqual(['Counted by'])
    expect(dialog.textContent).toContain('Nothing to count')
  })

  it('is back where it was after a look at the other ways of counting', async () => {
    const { entry, dialog } = await mountProgress({ status: 'completed', progress: 'S3 E5', stopped: 'S3 E2' })
    for (const way of ['Episodes', 'Nothing', 'Seasons']) {
      button(dialog, way).click()
      await nextTick()
    }
    expect(entry).toMatchObject({ progress: 'S3 E5', stopped: 'S3 E2' })
    // Put somewhere else meanwhile, that is where it is.
    button(dialog, 'Episodes').click()
    await nextTick()
    step(dialog, 'Episode', 'more').click()
    button(dialog, 'Seasons').click()
    expect(entry).toMatchObject({ progress: 'S1 E6', stopped: '' })
  })

  it('carries over what was seen also by way of counting nothing', async () => {
    const { entry, dialog } = await mountProgress({ progress: 'S2 E5', episodes: [9, 10] })
    button(dialog, 'Nothing').click()
    await nextTick()
    button(dialog, 'Episodes').click()
    expect(entry.progress).toBe('E14')
  })

  it('leaves how a TMDB title counts, and its episode counts, to the lookup', async () => {
    for (const [progress, rows] of [['S2 E5', ['Season', 'Episode of 10']], ['E14', ['Episode of 19']]] as const) {
      const { dialog } = await mountProgress({ progress, episodes: [9, 10], link: TMDB_LINK })
      expect(rowNames(dialog), progress).toEqual(rows)
      expect(button(dialog, 'Nothing'), progress).toBeUndefined()
      cleanups.splice(0).forEach((cleanup) => cleanup())
    }
  })

  // The boxes for the seasons' lengths, and what they say.
  const seasonBoxes = (dialog: HTMLElement) => [...dialog.querySelectorAll<HTMLInputElement>('input[aria-label^="Episodes in season"]')]
  const lengths = (dialog: HTMLElement) => seasonBoxes(dialog).map((box) => box.value)
  const addButton = (dialog: HTMLElement) => [...dialog.querySelectorAll('button')].find((candidate) => /^Season \d+$/.test(candidate.textContent!.trim()))!
  const pressEnter = async (box: HTMLInputElement) => {
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await nextTick()
    await nextTick()
  }

  it('takes the length of each season of a title typed by hand, in a box each', async () => {
    const { entry, dialog } = await mountProgress({ progress: 'S1 E25' })
    expect(lengths(dialog)).toEqual([])
    expect(addButton(dialog).textContent!.trim()).toBe('Season 1')
    addButton(dialog).click()
    await nextTick()
    await nextTick()
    // The cursor is in the new box: only the number is left to type. Enter adds the next.
    expect(document.activeElement).toBe(seasonBoxes(dialog)[0])
    await type(seasonBoxes(dialog)[0]!, '25')
    expect(entry.episodes).toEqual([25])
    await pressEnter(seasonBoxes(dialog)[0]!)
    expect(document.activeElement).toBe(seasonBoxes(dialog)[1])
    await type(seasonBoxes(dialog)[1]!, '2x4')
    expect(entry.episodes).toEqual([25, 24])
    expect(rowNames(dialog)).toContain('Episode of 25')
    // Nobody is asked for a list with commas.
    expect(dialog.textContent).not.toMatch(/9, 10|per season/)
  })

  it('goes from box to box with Enter, and drops an added one that stays empty', async () => {
    const { entry, dialog } = await mountProgress({ progress: 'S1 E2', episodes: [9, 10] })
    seasonBoxes(dialog)[0]!.focus()
    await pressEnter(seasonBoxes(dialog)[0]!)
    expect(document.activeElement).toBe(seasonBoxes(dialog)[1])
    addButton(dialog).click()
    await nextTick()
    await nextTick()
    expect(lengths(dialog)).toEqual(['9', '10', ''])
    // The one after it has to wait for its number.
    expect(addButton(dialog).disabled).toBe(true)
    seasonBoxes(dialog)[2]!.blur()
    await nextTick()
    expect(lengths(dialog)).toEqual(['9', '10'])
    expect(addButton(dialog).disabled).toBe(false)
    expect(entry.episodes).toEqual([9, 10])
  })

  it('goes nowhere from an emptied box: that is the one to fill in', async () => {
    const { entry, dialog } = await mountProgress({ progress: 'S1 E2', episodes: [9, 10] })
    const box = seasonBoxes(dialog)[1]!
    box.focus()
    await type(box, '')
    await pressEnter(box)
    addButton(dialog).click()
    await nextTick()
    await nextTick()
    expect(document.activeElement).toBe(box)
    expect(lengths(dialog)).toEqual(['9', ''])
    expect(addButton(dialog).disabled).toBe(false)
    await type(box, '12')
    await pressEnter(box)
    expect(entry.episodes).toEqual([9, 12])
    expect(document.activeElement).toBe(seasonBoxes(dialog)[2])
  })

  it('removes the last season by emptying it, and puts any other back', async () => {
    const { entry, dialog } = await mountProgress({ progress: 'S1 E2', episodes: [9, 10] })
    for (const [index, left] of [[0, ['9', '10']], [1, ['9']]] as const) {
      const box = seasonBoxes(dialog)[index]!
      box.focus()
      await type(box, '')
      // Not while it's being typed into: the next digit may be on its way.
      expect(entry.episodes).toEqual([9, 10])
      box.blur()
      await nextTick()
      expect(lengths(dialog)).toEqual(left)
    }
    expect(entry.episodes).toEqual([9])
  })

  it('takes one number for a title counted straight through', async () => {
    const { entry, dialog } = await mountProgress({ progress: 'E5' })
    const inAll = dialog.querySelector<HTMLInputElement>('input[aria-label="Episodes in all"]')!
    expect(inAll.value).toBe('')
    await type(inAll, '24')
    expect(entry.episodes).toEqual([24])
    expect(rowNames(dialog)).toContain('Episode of 24')
    await type(inAll, '0')
    expect([inAll.value, entry.episodes]).toEqual(['', []])
    expect(seasonBoxes(dialog)).toHaveLength(0)
  })

  it('takes both for any title on a server that looks nothing up, and for none that is looked up', async () => {
    const byHand = await mountProgress({ progress: 'S2 E5', episodes: [9, 10], link: TMDB_LINK }, false)
    expect(rowNames(byHand.dialog)).toEqual(['Counted by', 'Season', 'Episode of 10'])
    expect(lengths(byHand.dialog)).toEqual(['9', '10'])
    cleanups.splice(0).forEach((cleanup) => cleanup())
    const lookedUp = await mountProgress({ progress: 'S2 E5', episodes: [9, 10], link: TMDB_LINK })
    expect(lengths(lookedUp.dialog)).toEqual([])
    expect(addButton(lookedUp.dialog)).toBeUndefined()
  })

  it('has no episode counts to give for a title that counts nothing', async () => {
    const { dialog } = await mountProgress({ progress: '' })
    expect(rowNames(dialog)).toEqual(['Counted by'])
  })
})

describe('WatchlistTitleDialogs', () => {
  // The dialogs on their own, as they open from a card: what they asked for, in order.
  function mountDialogs(open: string | null, details: Partial<WatchlistEntry> = {}) {
    const asked: string[] = []
    const { dialog } = mountEditor(WatchlistTitleDialogs, details, {
      open,
      onClose: () => asked.push('close'),
      onDelete: () => asked.push('delete'),
      onResume: (from: string) => asked.push(from),
    })
    return { asked, dialog }
  }

  it('open one at a time, without anything else around them', () => {
    for (const [open, heading] of [['name', 'Rename'], ['progress', 'Where I am'], ['remove', 'Remove from the list?'], ['resume', 'Where do you want to start?']]) {
      mountDialogs(open!, { status: 'completed', progress: 'S2 E10', stopped: 'S2 E5' })
      const dialogs = [...document.querySelectorAll('[role="dialog"]')]
      expect(dialogs.map((dialog) => dialog.querySelector('h3')!.textContent), open!).toEqual([heading])
      cleanups.splice(0).forEach((cleanup) => cleanup())
    }
    expect(mountDialogs(null).dialog).toBeNull()
  })

  describe('renaming', () => {
    function mountRename(details: Partial<WatchlistEntry> = {}) {
      const closed = vi.fn()
      const { entry, dialog } = mountEditor(WatchlistTitleDialogs, details, { open: 'name', onClose: closed })
      const [title, year] = [...dialog.querySelectorAll('input')] as [HTMLInputElement, HTMLInputElement]
      const pressEnter = (field: HTMLInputElement) => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      return { entry, dialog, title, year, closed, pressEnter }
    }

    it('starts with the name and the year there are, the cursor in the name', async () => {
      const { title, year } = mountRename()
      await nextTick()
      expect([title.value, year.value]).toEqual(['Severance', '2022'])
      expect(document.activeElement).toBe(title)
    })

    it('changes both when saved, with the button or Enter, and nothing before', async () => {
      for (const save of ['button', 'Enter']) {
        const { entry, dialog, title, year, closed, pressEnter } = mountRename()
        await type(title, 'Pat & Mat')
        await type(year, '1976')
        expect(entry.title).toBe('Severance')
        if (save === 'button') button(dialog, 'Save').click()
        else pressEnter(year)
        expect(entry, save).toMatchObject({ title: 'Pat & Mat', year: '1976' })
        expect(closed).toHaveBeenCalledOnce()
        cleanups.splice(0).forEach((cleanup) => cleanup())
      }
    })

    it('says what is wrong with a year, and marks it only when it won’t become one', async () => {
      const { dialog, year } = mountRename()
      const hint = () => dialog.querySelector('[role="status"]')!
      const isMarked = () => [year.getAttribute('aria-invalid'), hint().className.includes('red')]
      expect(hint().textContent!.trim()).toBe('Optional')
      year.focus()
      await type(year, '20')
      expect(hint().textContent!.trim()).toBe('Enter a full year, like 1999.')
      expect(isMarked()).toEqual(['false', false]) // still being typed
      await type(year, '3456')
      expect(isMarked()).toEqual(['true', true])
      await type(year, '20')
      year.blur()
      await nextTick()
      expect(isMarked()).toEqual(['true', true])
      await type(year, '2004')
      expect(isMarked()).toEqual(['false', false])
      expect(hint().textContent!.trim()).toBe('Optional')
    })

    it('leaves the title alone when cancelled', async () => {
      const { entry, dialog, title, closed } = mountRename()
      await type(title, 'Something else')
      button(dialog, 'Cancel').click()
      expect(entry.title).toBe('Severance')
      expect(closed).toHaveBeenCalledOnce()
    })

    it('saves no title without a name, and no half a year', async () => {
      const { entry, dialog, title, year, closed, pressEnter } = mountRename()
      for (const [name, when, allowed] of [['  ', '2022', false], ['Lost', '20', false], ['Lost', '3456', false], ['(1984)', '', false], ['Lost', '2004', true], ['Lost', '', true]] as const) {
        await type(title, name)
        await type(year, when)
        expect(button(dialog, 'Save').disabled, `${name}|${when}`).toBe(!allowed)
      }
      await type(year, '20')
      pressEnter(title)
      expect(closed).not.toHaveBeenCalled()
      expect(entry.title).toBe('Severance')
    })
  })

  it('rename no title to what another one on the list is called', async () => {
    const other = makeEntry('Dark (2017)', 'completed')
    const { entry, dialog } = mountEditor(WatchlistTitleDialogs, {}, { open: 'name', entries: [makeEntry('Severance (2022)'), other] })
    const [title, year] = [...dialog.querySelectorAll('input')] as [HTMLInputElement, HTMLInputElement]
    await type(title, 'dark')
    await type(year, '2017')
    expect(dialog.querySelector('[role="status"]')!.textContent).toBe('On your list already, in Completed.')
    expect(button(dialog, 'Save').disabled).toBe(true)
    // Another year is another title.
    await type(year, '2024')
    button(dialog, 'Save').click()
    expect(entry).toMatchObject({ title: 'dark', year: '2024' })
  })

  it('don’t take the Enter that picks a word for saving', async () => {
    const { entry, dialog, closes } = mountEditor(WatchlistTitleDialogs, {}, { open: 'name' })
    const title = dialog.querySelector('input')!
    await type(title, '千と千尋')
    title.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }))
    expect(closes).toEqual([])
    expect(entry.title).toBe('Severance')
  })

  it('remove only when told to', () => {
    const { asked, dialog } = mountDialogs('remove')
    expect(dialog.textContent).toContain('Severance')
    button(dialog, 'Cancel').click()
    expect(asked).toEqual(['close'])
    button(dialog, 'Remove').click()
    expect(asked).toEqual(['close', 'close', 'delete'])
  })

  it('ask where to start, naming the place it can go on from', () => {
    const { asked, dialog } = mountDialogs('resume', { status: 'completed', progress: 'S2 E10', stopped: 'S2 E5' })
    button(dialog, 'Start over').click()
    button(dialog, 'Continue from S2 E5').click()
    expect(asked).toEqual(['close', 'start', 'close', 'stopped'])
  })
})

describe('WatchlistStateWhere', () => {
  // Mounts the control over an entry with these details; returns the entry, its two halves and the moves asked for.
  function mountControl(details: Partial<WatchlistEntry> = {}, serviceSuggestions: string[] = []) {
    const entry = reactive<WatchlistEntry>({ ...makeEntry('Severance (2022)', 'watching'), ...details })
    const moves: WatchStatus[] = []
    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp({ render: () => h(WatchlistStateWhere, { entry, serviceSuggestions, onMove: (status: WatchStatus) => moves.push(status) }) })
    app.mount(root)
    cleanups.push(() => { app.unmount(); root.remove() })
    return { entry, moves, root, state: root.querySelector<HTMLButtonElement>('[role="combobox"]')!, where: root.querySelector('input')! }
  }
  const stateOptions = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')]

  it('is two halves of one control: the state, and where it is watched', () => {
    const { root, state, where } = mountControl({ where: 'Apple TV' })
    expect(root.firstElementChild!.classList).toContain('grid-cols-2')
    expect(state.getAttribute('aria-label')).toBe('State')
    expect(state.textContent!.trim()).toBe('Watching')
    expect(where.getAttribute('aria-label')).toBe('Where I watch it')
    expect(where.value).toBe('Apple TV')
    expect(root.querySelector('label')!.textContent!.trim()).toBe('on')
  })

  it('names the states shortly, so the longest fits half a phone', async () => {
    const { state } = mountControl({ status: 'waiting' })
    expect(state.textContent!.trim()).toBe('Waiting')
    state.click()
    await nextTick()
    expect(stateOptions().map((option) => option.textContent!.trim())).toEqual(['Watching', 'Waiting', 'To watch', 'Completed', 'Dropped'])
  })

  it('asks for the move instead of making it', async () => {
    const { entry, moves, state } = mountControl()
    state.click()
    await nextTick()
    stateOptions().find((option) => option.textContent!.trim() === 'Dropped')!.click()
    expect(moves).toEqual(['dropped'])
    // The viewer moves it: the list is reordered with it.
    expect(entry.status).toBe('watching')
  })

  it('takes the service as it is typed, offering the ones named in the list', async () => {
    const { entry, root, where } = mountControl({}, ['Netflix', 'Max'])
    expect([...root.querySelectorAll('datalist option')].map((option) => option.getAttribute('value'))).toEqual(['Netflix', 'Max'])
    expect(where.getAttribute('list')).toBe(root.querySelector('datalist')!.id)
    await type(where, 'Max')
    expect(entry.where).toBe('Max')
  })

  it('says "on" only when there is a service to go with it', async () => {
    const { root, where } = mountControl()
    expect(root.querySelector('label')!.textContent!.trim()).toBe('')
    expect(where.placeholder).toBe('Add where you watch it')
    await type(where, 'Apple TV')
    expect(root.querySelector('label')!.textContent!.trim()).toBe('on')
  })

  it('keeps a long name inside its half', () => {
    const { state, where } = mountControl({ where: 'A streaming service with a very long name indeed' })
    expect(state.parentElement!.classList).toContain('min-w-0')
    expect(state.querySelector('span')!.classList).toContain('truncate')
    expect(where.classList).toContain('truncate')
    expect(where.classList).toContain('min-w-0')
  })
})
