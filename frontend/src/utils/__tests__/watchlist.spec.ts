import { describe, expect, it } from 'vitest'
import type { TitleDetails } from '@/types'
import {
  addEntry,
  adoptWatchlistIds,
  asksWhereToStart,
  awaitsNews,
  backdropSrc,
  backdropSrcset,
  cardAction,
  changeStatus,
  cleanGenres,
  countingOf,
  DEFAULT_TAB,
  entriesWithStatus,
  entryFromMatch,
  filterEntries,
  firstUnaired,
  foundElsewhere,
  isFullyWatched,
  isNotStarted,
  isYear,
  keepWatchTab,
  genreInUse,
  hasGenre,
  hasOwnEdits,
  inShownOrder,
  knownGenres,
  knownServices,
  makeEntry,
  matchesFilter,
  MAX_EPISODE,
  mergeWatchlists,
  nameTyped,
  needsLookup,
  nextProgress,
  nextStepShortLabel,
  parseEpisodeCounts,
  parseGenres,
  parseProgress,
  parseTitleLine,
  parseWatchlist,
  posterSrc,
  posterSrcset,
  progressSummary,
  putAtEnd,
  progressWords,
  quickAction,
  quickActionLabel,
  removeEntry,
  resumePoint,
  sameTitle,
  serializeWatchlist,
  statusDefinition,
  setCounting,
  setEpisode,
  setEpisodesInAll,
  setSeason,
  setSeasonLength,
  syncWithLookup,
  titleActions,
  titleFacts,
  titleNews,
  titleWithYear,
  tmdbReference,
  WATCH_STATUSES,
  watchNextEpisode,
  watchTabFrom,
  webAddress,
  withWatchTab,
  type TitleNews,
  type Watchlist,
  type WatchlistEntry,
  type WatchStatus,
} from '@/utils/watchlist'

const entryNamed = (list: Watchlist, title: string) => list.entries.find((entry) => entry.title === title)!

// An entry with the given details, without going through the parser.
function entryWith(details: Partial<WatchlistEntry>): WatchlistEntry {
  return { ...makeEntry('Show'), ...details }
}

// A title found by the search, once the lookup's details have come.
function entryFromLookup(details: TitleDetails, status?: WatchStatus): WatchlistEntry {
  const entry = entryFromMatch(details, status)
  syncWithLookup(entry, details)
  return entry
}

// Where a title is shown when news don't count.
const withoutNews = (entry: WatchlistEntry) => ({ news: null, pinned: entry.pinned })

const FULL_FILE = [
  '## Watching',
  '- Severance (2022)',
  '  genres: Drama, Mystery, Sci-Fi & Fantasy',
  '  where: Apple TV+',
  '  progress: S2 E5',
  '  episodes: 9, 10',
  '  pinned: yes',
  '  link: https://www.themoviedb.org/tv/95396',
  '  poster: https://image.tmdb.org/t/p/w342/poster.jpg',
  '  backdrop: https://image.tmdb.org/t/p/w780/wide.jpg',
  '  Rewatching before season 3.',
  '',
  '  Second paragraph.',
  '',
  '## Want to watch',
  '- Dune: Part Two (2024)',
  '- Something without a year',
  '',
  '## Completed',
  '- Dark (2017)',
  '',
].join('\n')

describe('parseWatchlist', () => {
  it('reads every detail of an entry', () => {
    const list = parseWatchlist(FULL_FILE)
    const severance = entryNamed(list, 'Severance')
    expect(severance).toMatchObject({
      status: 'watching',
      year: '2022',
      genres: ['Drama', 'Mystery', 'Sci-Fi & Fantasy'],
      where: 'Apple TV+',
      progress: 'S2 E5',
      episodes: [9, 10],
      pinned: true,
      link: 'https://www.themoviedb.org/tv/95396',
      poster: 'https://image.tmdb.org/t/p/w342/poster.jpg',
      backdrop: 'https://image.tmdb.org/t/p/w780/wide.jpg',
      notes: 'Rewatching before season 3.\n\nSecond paragraph.',
    })
  })

  it('puts entries in the state of their section', () => {
    const list = parseWatchlist(FULL_FILE)
    expect(list.entries.map((entry) => [entry.title, entry.status])).toEqual([
      ['Severance', 'watching'],
      ['Dune: Part Two', 'planned'],
      ['Something without a year', 'planned'],
      ['Dark', 'completed'],
    ])
    expect(entryNamed(list, 'Something without a year').year).toBe('')
  })

  it('understands other wordings of the states, whatever their case', () => {
    const list = parseWatchlist([
      '## REWATCHING', '- a',
      '## Caught up', '- b',
      '## Plan to watch', '- c',
      '## Finished', '- d',
      '## Abandoned', '- e',
      '## dropped', '- f',
    ].join('\n'))
    expect(list.entries.map((entry) => entry.status)).toEqual([
      'watching', 'waiting', 'planned', 'completed', 'dropped', 'dropped',
    ])
  })

  it('lists titles under an unknown heading, or under none, as wanted', () => {
    const list = parseWatchlist(['- Loose', '## Movies I like', '- Heat (1995)'].join('\n'))
    expect(list.preamble).toBe('')
    expect(list.entries.map((entry) => [entry.title, entry.status])).toEqual([
      ['Loose', 'planned'],
      ['Heat', 'planned'],
    ])
  })

  it('keeps the words of a heading that is no state, also through a save', () => {
    const list = parseWatchlist([
      '## Sci-fi', '- Severance (2022)', '  where: Apple TV+', '  Great.', '- Dark',
      '## Watching (2026)', '- Lost', '## On hold', '## Completed', '- Heat',
    ].join('\n'))
    const notesOf = (from: Watchlist) => from.entries.map((entry) => [entry.title, entry.status, entry.notes])
    expect(notesOf(list)).toEqual([
      ['Severance', 'planned', 'Great.\nSci-fi'],
      ['Dark', 'planned', 'Sci-fi'],
      // What is added to a state's name doesn't hide it.
      ['Lost', 'watching', 'Watching (2026)'],
      ['Heat', 'completed', ''],
    ])
    // One without titles has nowhere else to go.
    expect(list.preamble).toBe('On hold')
    const saved = parseWatchlist(serializeWatchlist(list))
    expect(saved.preamble).toBe('On hold')
    expect(new Set(notesOf(saved).map(String))).toEqual(new Set(notesOf(list).map(String)))
  })

  it('reads text before the first title the same after a save, whatever its indentation', () => {
    for (const content of ['  ## My list\nsome words\n- Lost\n', '\n\n  - bullet\nsome words\n- Lost\n', '  ## Just a heading, indented']) {
      const once = serializeWatchlist(parseWatchlist(content))
      expect(serializeWatchlist(parseWatchlist(once)), content).toBe(once)
      expect(once.trim(), content).not.toBe('')
      expect(parseWatchlist(once).preamble, content).toBe(parseWatchlist(content).preamble)
    }
  })

  it('reads a long run of spaces in no time', () => {
    const started = performance.now()
    parseWatchlist(`- a${' '.repeat(40_000)}b\n- c${' '.repeat(40_000)}(2022)`)
    expect(performance.now() - started).toBeLessThan(500)
  })

  it('keeps text before the first state or title as a preamble', () => {
    const list = parseWatchlist(['# My shows', '', 'Shared with Ann.', '', '## Watching', '- Lost'].join('\n'))
    expect(list.preamble).toBe('# My shows\n\nShared with Ann.')
    expect(list.entries).toHaveLength(1)
    expect(serializeWatchlist(list)).toBe('# My shows\n\nShared with Ann.\n\n## Watching\n- Lost\n')
  })

  it('keeps a stray line as a title', () => {
    const list = parseWatchlist(['## Watching', 'The Wire (2002)', '  progress: S1 E2'].join('\n'))
    expect(list.entries).toHaveLength(1)
    expect(list.entries[0]).toMatchObject({ title: 'The Wire', year: '2002', progress: 'S1 E2' })
  })

  it('turns details that are not valid into notes instead of dropping them', () => {
    const list = parseWatchlist([
      '## Watching',
      '- Lost',
      '  progress: Chapter 17',
      '  episodes: many',
      '  link: not a link',
      '  poster: also not',
      '  backdrop: javascript:alert(1)',
      '  where: Netflix',
      '  where: and a friend\'s place',
    ].join('\n'))
    const lost = list.entries[0]!
    expect(lost).toMatchObject({ progress: '', episodes: [], link: '', poster: '', backdrop: '', where: 'Netflix' })
    expect(lost.notes.split('\n')).toEqual([
      'progress: Chapter 17',
      'episodes: many',
      'link: not a link',
      'poster: also not',
      'backdrop: javascript:alert(1)',
      'where: and a friend\'s place',
    ])
    // … and they are still in the file after a save.
    expect(parseWatchlist(serializeWatchlist(list)).entries[0]!.notes).toBe(lost.notes)
  })

  it('reads details whatever their case, spacing or line endings', () => {
    const list = parseWatchlist('## Watching\r\n- Lost (2004)\r\n\tPROGRESS : s1e2\r\n  GENRES:  drama ,Mystery\r\n  where: https://example.com/lost\r\n')
    expect(list.entries[0]).toMatchObject({
      title: 'Lost', year: '2004', genres: ['drama', 'Mystery'], progress: 'S1 E2', where: 'https://example.com/lost',
    })
  })

  it('takes every kind of line break that pasted text can hold', () => {
    for (const lineBreak of ['\r\n', '\r', '\u2028', '\u2029', '\u0085']) {
      const list = parseWatchlist(['## Watching', '- Lost', '  where: Netflix', '- Dark'].join(lineBreak))
      expect(list.entries.map(({ title, where }) => [title, where])).toEqual([['Lost', 'Netflix'], ['Dark', '']])
      const pasted = entryWith({ title: `Two${lineBreak}lines`, where: `Apple${lineBreak}TV`, notes: `One.${lineBreak}Two.` })
      const [read, ...others] = parseWatchlist(serializeWatchlist({ preamble: '', entries: [pasted] })).entries
      expect(read).toMatchObject({ title: 'Two lines', where: 'Apple TV', notes: 'One.\nTwo.' })
      expect(others).toEqual([])
    }
  })

  it('skips details left blank', () => {
    const list = parseWatchlist(['- Lost', '  where:', '  progress:'].join('\n'))
    expect(list.entries[0]).toMatchObject({ where: '', progress: '', notes: '' })
  })

  it('reads only the details there are: any other "key: value" line is a note', () => {
    const lost = parseWatchlist(['## Watching', '- Lost', '  started: 2026-11-28', '  where: Netflix https://netflix.com/lost'].join('\n')).entries[0]!
    expect(lost).toMatchObject({ where: 'Netflix https://netflix.com/lost', notes: 'started: 2026-11-28' })
  })
})

describe('serializeWatchlist', () => {
  it('writes a file back exactly as it was read', () => {
    expect(serializeWatchlist(parseWatchlist(FULL_FILE))).toBe(FULL_FILE)
  })

  it('writes an empty list as an empty file', () => {
    expect(serializeWatchlist({ preamble: '', entries: [] })).toBe('')
  })

  it('writes the states in their fixed order and leaves empty ones out', () => {
    const list: Watchlist = {
      preamble: '',
      entries: [entryWith({ title: 'Old', status: 'dropped' }), entryWith({ title: 'Now', status: 'watching' })],
    }
    expect(serializeWatchlist(list)).toBe('## Watching\n- Now\n\n## Dropped\n- Old\n')
  })

  it('keeps titles and details on one line each', () => {
    const list: Watchlist = { preamble: '', entries: [entryWith({ title: 'Two\nlines', where: 'Net\nflix', status: 'watching' })] }
    expect(serializeWatchlist(list)).toBe('## Watching\n- Two lines\n  where: Net flix\n')
  })

  it('keeps a note a note, also when its lines look like details', () => {
    for (const notes of [
      'Where: borrowed DVD',
      'Link: https://www.imdb.com/title/tt0113277/',
      'Where:\nat my sister’s\nLink:\nhttps://example.com/review',
      'Good so far.\nprogress: S1 E4',
      'One.\n\nepisodes: 12',
      'pinned: yes\n\n\nTwo.',
    ]) {
      for (const details of [{}, { where: 'Netflix', progress: 'S2 E5' }]) {
        const before = entryWith({ ...details, notes })
        const written = serializeWatchlist({ preamble: '', entries: [before, makeEntry('Next')] })
        const [read, next] = parseWatchlist(written).entries
        expect({ ...read, id: 0 }, written).toEqual({ ...before, id: 0 })
        expect(next, written).toMatchObject({ title: 'Next', notes: '' })
      }
    }
    // Nothing is added where a note can't be mistaken.
    expect(serializeWatchlist({ preamble: '', entries: [entryWith({ where: 'Netflix', notes: 'Great.' })] }))
      .toBe('## Want to watch\n- Show\n  where: Netflix\n  Great.\n')
  })

  it('leaves out a year or an address that is only half typed', () => {
    const typing = entryWith({ title: 'Lost', status: 'watching', year: '200', where: 'Netflix', link: 'www.imdb', poster: 'htt', backdrop: 'image.tmdb' })
    expect(serializeWatchlist({ preamble: '', entries: [typing] })).toBe('## Watching\n- Lost\n  where: Netflix\n')
    Object.assign(typing, { year: '2004', link: 'https://www.imdb.com/title/tt0411008/', poster: 'https://example.com/lost.jpg', backdrop: 'https://example.com/lost-wide.jpg' })
    expect(serializeWatchlist({ preamble: '', entries: [typing] })).toBe([
      '## Watching',
      '- Lost (2004)',
      '  where: Netflix',
      '  link: https://www.imdb.com/title/tt0411008/',
      '  poster: https://example.com/lost.jpg',
      '  backdrop: https://example.com/lost-wide.jpg',
      '',
    ].join('\n'))
  })
})

describe('episode counts typed by hand', () => {
  it('sets the length of a season there is, or of the next one', () => {
    const entry = entryWith({ episodes: [9, 10] })
    setSeasonLength(entry, 1, 8)
    setSeasonLength(entry, 3, 12)
    expect(entry.episodes).toEqual([8, 10, 12])
    // Nothing that would leave a gap, and nothing that is no length.
    setSeasonLength(entry, 5, 10)
    setSeasonLength(entry, 0, 10)
    for (const length of [0, -1, 2.5, Number.NaN, 100000]) setSeasonLength(entry, 2, length)
    expect(entry.episodes).toEqual([8, 10, 12])
  })

  it('removes only the last season', () => {
    const entry = entryWith({ episodes: [9, 10] })
    setSeasonLength(entry, 1, null)
    expect(entry.episodes).toEqual([9, 10])
    setSeasonLength(entry, 2, null)
    setSeasonLength(entry, 1, null)
    expect(entry.episodes).toEqual([])
    setSeasonLength(entry, 1, null)
    expect(entry.episodes).toEqual([])
  })

  it('sets how many there are in all', () => {
    const entry = entryWith({ progress: 'E3', episodes: [9, 10] })
    setEpisodesInAll(entry, 24)
    expect(entry.episodes).toEqual([24])
    setEpisodesInAll(entry, 0)
    expect(entry.episodes).toEqual([24])
    setEpisodesInAll(entry, null)
    expect(entry.episodes).toEqual([])
  })
})

describe('a completed title whose length is typed in', () => {
  it('stays at its end', () => {
    const seen = entryWith({ status: 'completed' })
    setCounting(seen, 'seasons')
    setSeasonLength(seen, 1, 9)
    expect(seen.progress).toBe('S1 E9')
    setSeasonLength(seen, 2, 10)
    expect(seen.progress).toBe('S2 E10')
    setCounting(seen, 'episodes')
    expect(seen.progress).toBe('E19')
    setEpisodesInAll(seen, 24)
    expect(seen.progress).toBe('E24')
  })

  it('stopped nowhere any more when its end comes before that', () => {
    const seen = entryWith({ status: 'completed', progress: 'E12', episodes: [12], stopped: 'E9' })
    setEpisodesInAll(seen, 10)
    expect(seen).toMatchObject({ progress: 'E10', stopped: 'E9' })
    setEpisodesInAll(seen, 5)
    expect(seen).toMatchObject({ progress: 'E5', stopped: '' })
  })

  it('is left where it is when that is not its end, or it is not completed', () => {
    const past = entryWith({ status: 'completed', progress: 'S2 E5', episodes: [9] })
    setSeasonLength(past, 2, 10)
    expect(past.progress).toBe('S2 E5')
    const watching = entryWith({ status: 'watching', progress: 'S1 E9', episodes: [9] })
    setSeasonLength(watching, 1, 12)
    expect(watching.progress).toBe('S1 E9')
  })
})

describe('the order titles are shown in', () => {
  const news: Record<string, TitleNews> = {
    Later: { kind: 'upcoming', text: 'S3 from Jan 17', date: '2027-01-17' },
    Sooner: { kind: 'upcoming', text: 'Next episode Dec 6', date: '2026-12-06' },
    Out: { kind: 'out', text: 'New episodes' },
    'Also out': { kind: 'out', text: 'New episodes' },
  }
  const newsFor = (entry: WatchlistEntry) => news[entry.title] ?? null
  const titles = (entries: WatchlistEntry[]) => entries.map((entry) => entry.title)

  it('is news, then pinned, then the rest, each from A to Z', () => {
    const entries = [
      entryWith({ title: 'Zodiac' }), entryWith({ title: 'Later', pinned: true }), entryWith({ title: 'Pinned Z', pinned: true }), entryWith({ title: 'Out' }),
      entryWith({ title: 'Sooner' }), entryWith({ title: 'Alien' }), entryWith({ title: 'Pinned A', pinned: true }), entryWith({ title: 'Also out' }),
    ]
    const before = titles(entries)
    expect(titles(inShownOrder(entries, (entry) => ({ news: newsFor(entry), pinned: entry.pinned })))).toEqual(['Also out', 'Out', 'Sooner', 'Later', 'Pinned A', 'Pinned Z', 'Alien', 'Zodiac'])
    // Where news don't count, a title with some is one like any other.
    expect(titles(inShownOrder(entries, withoutNews))).toEqual(['Later', 'Pinned A', 'Pinned Z', 'Alien', 'Also out', 'Out', 'Sooner', 'Zodiac'])
    expect(titles(entries)).toEqual(before) // the list itself stays as it is
  })

  it('is the one a person expects: no matter the case and accents, numbers by their size, a remake by its year', () => {
    const entries = [['Rocky 10', ''], ['élite', ''], ['Dune', '2021'], ['Rocky 2', ''], ['Dune', '1984'], ['Ekaterina', ''], ['alien', '']]
      .map(([title, year]) => entryWith({ title, year }))
    expect(inShownOrder(entries, withoutNews).map((entry) => [entry.title, entry.year].filter(Boolean).join(' ')))
      .toEqual(['alien', 'Dune 1984', 'Dune 2021', 'Ekaterina', 'élite', 'Rocky 2', 'Rocky 10'])
  })
})

describe('sorting by name', () => {
  const sorted = (...names: string[]) => inShownOrder(names.map((title) => entryWith({ title })), withoutNews).map((entry) => entry.title)

  it('skips "The", "A" and "An" at the start', () => {
    expect(sorted('The Wire', 'A Quiet Place', 'Zodiac', 'the daily show', 'An Education', 'Dark', 'Fargo'))
      .toEqual(['the daily show', 'Dark', 'An Education', 'Fargo', 'A Quiet Place', 'The Wire', 'Zodiac'])
  })

  it('skips nothing that only looks like one', () => {
    expect(sorted('Theodosia', 'Anne', 'Die Hard', 'A', 'The', 'A.I.', 'Up')).toEqual(['A', 'A.I.', 'Anne', 'Die Hard', 'The', 'Theodosia', 'Up'])
  })

  it('keeps one order for two that are the same without it', () => {
    expect(sorted('The Office', 'Office')).toEqual(sorted('Office', 'The Office'))
  })
})

describe('sameTitle', () => {
  const severance = entryWith({ title: 'Severance', year: '2022', link: 'https://www.themoviedb.org/tv/95396' })
  const byHand = entryWith({ title: 'Pat & Mat', year: '1976' })
  const noYear = entryWith({ title: 'Élite' })
  const entries = [severance, byHand, noYear]

  it('knows a title of TMDB’s by its id, whatever it is called', () => {
    expect(sameTitle(entries, { title: 'Severance: Renamed', year: '2030', tmdb: { media: 'tv', id: 95396 } })).toBe(severance)
    // Another one of the same name, and a movie that has the same number.
    expect(sameTitle(entries, { title: 'Severance', year: '2022', tmdb: { media: 'tv', id: 1 } })).toBeNull()
    expect(sameTitle(entries, { title: 'Other', year: '2022', tmdb: { media: 'movie', id: 95396 } })).toBeNull()
  })

  it('goes by name and year where one of the two is not TMDB’s', () => {
    expect(sameTitle(entries, { title: ' severance ', year: '' })).toBe(severance)
    expect(sameTitle(entries, { title: 'pat & mat', year: '1976', tmdb: { media: 'tv', id: 7 } })).toBe(byHand)
    expect(sameTitle(entries, { title: 'elite', year: '2018' })).toBe(noYear)
    expect(sameTitle(entries, { title: 'Pat & Mat', year: '2018' })).toBeNull()
    expect(sameTitle(entries, { title: 'Pat', year: '' })).toBeNull()
  })
})

describe('titleActions', () => {
  const offered = (details: Partial<WatchlistEntry>, lookedUp: boolean) => titleActions(entryWith(details), lookedUp).map(({ action }) => action)

  it('are all there for a title typed by hand, and only what makes sense for one of TMDB’s', () => {
    expect(offered({}, false)).toEqual(['pin', 'name', 'progress', 'remove'])
    expect(offered({ progress: 'S1 E0' }, true)).toEqual(['pin', 'progress', 'remove'])
    expect(offered({}, true)).toEqual(['pin', 'remove'])
  })

  it('say what pinning does now, and set removing apart', () => {
    expect(titleActions(entryWith({}), true)[0]!.label).toBe('Pin to the top')
    expect(titleActions(entryWith({ pinned: true }), true)[0]!.label).toBe('Unpin')
    expect(titleActions(entryWith({}), false).filter(({ danger }) => danger).map(({ action }) => action)).toEqual(['remove'])
  })
})

describe('pinning', () => {
  it('is written as a line of its own, only for a pinned title', () => {
    const written = serializeWatchlist({ preamble: '', entries: [entryWith({ title: 'A', status: 'watching', pinned: true }), entryWith({ title: 'B', status: 'watching' })] })
    expect(written).toBe('## Watching\n- A\n  pinned: yes\n- B\n')
    expect(parseWatchlist(written).entries.map((entry) => entry.pinned)).toEqual([true, false])
    // Anything but "yes" is a note.
    expect(parseWatchlist('- A\n  pinned: maybe').entries[0]).toMatchObject({ pinned: false, notes: 'pinned: maybe' })
  })

  it('lasts until the title is completed or dropped', () => {
    for (const [status, stays] of [['waiting', true], ['planned', true], ['completed', false], ['dropped', false]] as const) {
      const list = parseWatchlist('## Watching\n- Lost\n  pinned: yes')
      changeStatus(list, list.entries[0]!, status)
      expect(list.entries[0]!.pinned, status).toBe(stays)
    }
  })
})

describe('nameTyped', () => {
  it('takes a name and a year', () => {
    expect(nameTyped({ title: ' Pat  & Mat ', year: '1976' })).toEqual({ title: 'Pat  & Mat', year: '1976' })
    expect(nameTyped({ title: 'Lost', year: '' })).toEqual({ title: 'Lost', year: '' })
  })

  it('takes nothing that can’t be called anything: no name, a year alone, half a year', () => {
    for (const [title, year] of [['', ''], ['  ', '2004'], ['(1984)', ''], ['Lost', '20'], ['Lost', '0123']]) {
      expect(nameTyped({ title: title!, year: year! }), `${title}|${year}`).toBeNull()
    }
  })

  it('calls a title what it will be called when the file is read again', () => {
    expect(nameTyped({ title: 'Dune (2021)', year: '' })).toEqual({ title: 'Dune', year: '2021' })
    expect(nameTyped({ title: 'Dune (2021)', year: '1984' })).toEqual({ title: 'Dune (2021)', year: '1984' })
    expect(nameTyped({ title: '1984 (1984)', year: '' })).toEqual({ title: '1984', year: '1984' })
  })
})

describe('titleWithYear', () => {
  it('puts both on one line, as the file has them', () => {
    expect(titleWithYear({ title: 'Dune', year: '2021' })).toBe('Dune (2021)')
    expect(titleWithYear({ title: ' Dune ', year: '' })).toBe('Dune')
    expect(titleWithYear({ title: 'Dune', year: '20' })).toBe('Dune')
  })
})

describe('isYear', () => {
  it('takes a whole year, and nothing half typed or that can’t be one', () => {
    for (const year of ['1888', '1999', '2026']) expect(isYear(year), year).toBe(true)
    for (const other of ['', '19', '202', '0123', '0000', '3000', '9999', '20221', '19x9', ' 1999']) expect(isYear(other), other).toBe(false)
  })

  it('leaves a number in brackets that is no year in the name', () => {
    expect(parseTitleLine('Agent (0070)')).toEqual({ title: 'Agent (0070)', year: '' })
    const written = serializeWatchlist({ preamble: '', entries: [entryWith({ title: 'Agent', year: '0070', status: 'watching' })] })
    expect(written).toBe('## Watching\n- Agent\n')
  })
})

describe('parseTitleLine', () => {
  it('lifts a year in brackets off the end', () => {
    expect(parseTitleLine('Blade Runner 2049 (2017)')).toEqual({ title: 'Blade Runner 2049', year: '2017' })
    expect(parseTitleLine('  2012  ')).toEqual({ title: '2012', year: '' })
    expect(parseTitleLine('(500) Days of Summer')).toEqual({ title: '(500) Days of Summer', year: '' })
  })

  it('keeps everything else as the title, a # included', () => {
    expect(parseTitleLine('Episode #12 (1999)')).toEqual({ title: 'Episode #12', year: '1999' })
    expect(parseTitleLine('Planet Earth #documentary')).toEqual({ title: 'Planet Earth #documentary', year: '' })
  })
})

describe('genres', () => {
  it('reads them from their line, each once whatever its case', () => {
    expect(parseGenres('Drama, Sci-Fi & Fantasy ,  mystery,DRAMA,,')).toEqual(['Drama', 'Sci-Fi & Fantasy', 'mystery'])
    expect(parseGenres('')).toEqual([])
  })

  it('keeps only names that can stand in that line', () => {
    expect(cleanGenres(['Action,  Adventure', 'Two\nlines', '  ', 'Drama', 'drama'])).toEqual(['Action Adventure', 'Two lines', 'Drama'])
  })

  it('writes them so that they read back the same', () => {
    const written = serializeWatchlist({ preamble: '', entries: [entryWith({ status: 'watching', genres: ['Anime', 'Action & Adventure'] })] })
    expect(written).toBe('## Watching\n- Show\n  genres: Anime, Action & Adventure\n')
    expect(parseWatchlist(written).entries[0]!.genres).toEqual(['Anime', 'Action & Adventure'])
  })

  it('tells whether a title is of a genre, whatever the case', () => {
    const entry = entryWith({ genres: ['Drama', 'Sci-Fi & Fantasy'] })
    expect(hasGenre(entry, 'drama')).toBe(true)
    expect(hasGenre(entry, 'Sci-Fi & Fantasy')).toBe(true)
    expect(hasGenre(entry, 'Sci-Fi')).toBe(false)
    expect(hasGenre(entryWith({}), 'Drama')).toBe(false)
  })
})

describe('progress', () => {
  it('reads the ways of writing a season and an episode', () => {
    for (const typed of ['S2 E5', 's02e05', 'S2E5', 'Season 2 Episode 5', 'S2, Ep. 5', '2x05', 'Series 2 Episode 5', 'series 2, ep 5']) {
      expect(parseProgress(typed), typed).toEqual({ kind: 'seasonal', season: 2, episode: 5 })
    }
    // Seasons named by year, and nothing seen yet.
    expect(parseProgress('S2019 E12')).toEqual({ kind: 'seasonal', season: 2019, episode: 12 })
    expect(parseProgress('S1 E0')).toEqual({ kind: 'seasonal', season: 1, episode: 0 })
  })

  it('reads a count that goes straight through', () => {
    for (const typed of ['E137', 'ep 137', 'Episode 137', '137']) {
      expect(parseProgress(typed), typed).toEqual({ kind: 'absolute', episode: 137 })
    }
    expect(parseProgress('E0')).toEqual({ kind: 'absolute', episode: 0 })
  })

  it('takes nothing else for a progress', () => {
    for (const typed of ['', '  ', 'S0 E3', 'Part 2, disc 1', 'Chapter 17', 'Part 2 E3', 'Book 2 Chapter 7', 'Vol. 2', '2024-03-12', 'E12.5', '12a', 'E1-E2', 'S1 E1-2', 'OVA 1', '1:10:00']) {
      expect(parseProgress(typed), typed).toEqual({ kind: 'none' })
    }
  })

  it('says how a title counts from its progress alone', () => {
    expect(countingOf(entryWith({ progress: 'S2 E5' }))).toBe('seasons')
    expect(countingOf(entryWith({ progress: 'S1 E0' }))).toBe('seasons')
    expect(countingOf(entryWith({ progress: 'E137' }))).toBe('episodes')
    expect(countingOf(entryWith({}))).toBe('none')
    // Episode counts alone don't make it count: the progress line does.
    expect(countingOf(entryWith({ episodes: [9, 10] }))).toBe('none')
  })

  it('reads episode counts, and refuses anything else', () => {
    expect(parseEpisodeCounts('9, 10')).toEqual([9, 10])
    expect(parseEpisodeCounts(' 9 10;8 ')).toEqual([9, 10, 8])
    expect(parseEpisodeCounts('')).toEqual([])
    expect(parseEpisodeCounts('9, ten')).toBeNull()
    expect(parseEpisodeCounts('9, 0')).toBeNull()
    expect(parseEpisodeCounts('9.5')).toBeNull()
    expect(parseEpisodeCounts('-3')).toBeNull()
  })

  it('moves on one episode, and into the next season when the season is over', () => {
    expect(nextProgress(entryWith({ progress: 's2e5', episodes: [9, 10] }))).toBe('S2 E6')
    expect(nextProgress(entryWith({ progress: 'S1 E9', episodes: [9, 10] }))).toBe('S2 E1')
    expect(nextProgress(entryWith({ progress: 'S1 E9' }))).toBe('S1 E10')
    expect(nextProgress(entryWith({ progress: 'E12', episodes: [28] }))).toBe('E13')
    expect(nextProgress(entryWith({ progress: '137' }))).toBe('E138')
  })

  it('starts from the first episode of the count', () => {
    expect(nextProgress(entryWith({ progress: 'S1 E0' }))).toBe('S1 E1')
    expect(nextProgress(entryWith({ progress: 'E0', episodes: [28] }))).toBe('E1')
    expect(nextProgress(entryWith({ progress: 'S3 E0', episodes: [9, 10, 8] }))).toBe('S3 E1')
  })

  it('has no next episode for a title that counts nothing, or after the last known one', () => {
    expect(nextProgress(entryWith({}))).toBeNull()
    expect(nextProgress(entryWith({ episodes: [9, 10] }))).toBeNull()
    expect(nextProgress(entryWith({ progress: 'S2 E10', episodes: [9, 10] }))).toBeNull()
    expect(nextProgress(entryWith({ progress: 'E28', episodes: [28] }))).toBeNull()
  })

  it('keeps counting when the progress is already past the known counts', () => {
    // A new season the counts don't know yet.
    expect(nextProgress(entryWith({ progress: 'S3 E1', episodes: [9, 10] }))).toBe('S3 E2')
    // A season that turned out longer than listed: no jump into the next one.
    expect(nextProgress(entryWith({ progress: 'S1 E10', episodes: [9, 10] }))).toBe('S1 E11')
    expect(nextProgress(entryWith({ progress: 'E40', episodes: [28] }))).toBe('E41')
    // Seasons named by year, counts listed season by season.
    const byYear = entryWith({ progress: 'S2019 E12', episodes: [11, 17, 20] })
    expect(nextProgress(byYear)).toBe('S2019 E13')
    expect(isFullyWatched(byYear)).toBe(false)
    expect(quickAction(byYear)).toBe('episode')
  })

  it('knows when everything known has been seen', () => {
    expect(isFullyWatched(entryWith({ progress: 'S2 E10', episodes: [9, 10] }))).toBe(true)
    expect(isFullyWatched(entryWith({ progress: 'S2 E9', episodes: [9, 10] }))).toBe(false)
    expect(isFullyWatched(entryWith({ progress: 'E19', episodes: [9, 10] }))).toBe(true)
    expect(isFullyWatched(entryWith({ progress: 'S2 E10' }))).toBe(false)
    expect(isFullyWatched(entryWith({ episodes: [9, 10] }))).toBe(false)
    // Past the counts: they're out of date, not proof that it's over.
    expect(isFullyWatched(entryWith({ progress: 'S3 E1', episodes: [9, 10] }))).toBe(false)
    expect(isFullyWatched(entryWith({ progress: 'S2 E11', episodes: [9, 10] }))).toBe(false)
    expect(isFullyWatched(entryWith({ progress: 'E40', episodes: [28] }))).toBe(false)
  })

  it('knows when nothing has been seen yet', () => {
    expect(isNotStarted(entryWith({ progress: 'S1 E0' }))).toBe(true)
    expect(isNotStarted(entryWith({ progress: 'E0' }))).toBe(true)
    expect(isNotStarted(entryWith({ progress: 'S2 E0' }))).toBe(false)
    expect(isNotStarted(entryWith({ progress: 'S1 E1' }))).toBe(false)
    // Nothing to count is not "not started".
    expect(isNotStarted(entryWith({}))).toBe(false)
  })

  it('summarises progress for a row', () => {
    expect(progressSummary(entryWith({ progress: 's2e5', episodes: [9, 10] }))).toEqual({ text: 'S2 E5', outOf: 'of 10', fraction: 14 / 19 })
    expect(progressSummary(entryWith({ progress: 'E7', episodes: [28] }))).toEqual({ text: 'E7', outOf: 'of 28', fraction: 0.25 })
    expect(progressSummary(entryWith({ progress: 'S3 E2', episodes: [9, 10] }))).toEqual({ text: 'S3 E2', outOf: '', fraction: null })
    expect(progressSummary(entryWith({ progress: 'S1 E4' }))).toEqual({ text: 'S1 E4', outOf: '', fraction: null })
    expect(progressSummary(entryWith({}))).toEqual({ text: '', outOf: '', fraction: null })
    // Nothing seen yet shows no progress, with the bar empty.
    expect(progressSummary(entryWith({ progress: 'S1 E0', episodes: [9, 10] }))).toEqual({ text: '', outOf: '', fraction: 0 })
    expect(progressSummary(entryWith({ progress: 'E0', episodes: [28] }))).toEqual({ text: '', outOf: '', fraction: 0 })
    // The start of a later season is somewhere.
    expect(progressSummary(entryWith({ progress: 'S2 E0', episodes: [9, 10] }))).toEqual({ text: 'S2 E0', outOf: 'of 10', fraction: 9 / 19 })
    // Further than the counts say (they're out of date): never more than all of it.
    expect(progressSummary(entryWith({ progress: 'E40', episodes: [28] })).fraction).toBe(1)
  })

  it('says the progress in words where there is room', () => {
    expect(progressWords(entryWith({ progress: 'S2 E5', episodes: [9, 10] }))).toEqual({ text: 'Season 2 · Episode 5', outOf: 'of 10' })
    expect(progressWords(entryWith({ progress: 'S3 E2', episodes: [9, 10] }))).toEqual({ text: 'Season 3 · Episode 2', outOf: '' })
    expect(progressWords(entryWith({ progress: 'E137', episodes: [500, 600] }))).toEqual({ text: 'Episode 137', outOf: 'of 1100' })
    expect(progressWords(entryWith({ progress: 'E7' }))).toEqual({ text: 'Episode 7', outOf: '' })
    // Nothing seen yet, the start of a later season, and a title that counts nothing.
    expect(progressWords(entryWith({ progress: 'S1 E0', episodes: [9] }))).toEqual({ text: 'Not started', outOf: '' })
    expect(progressWords(entryWith({ progress: 'E0' }))).toEqual({ text: 'Not started', outOf: '' })
    expect(progressWords(entryWith({ progress: 'S2 E0', episodes: [9, 10] }))).toEqual({ text: 'Season 2 · nothing seen yet', outOf: '' })
    expect(progressWords(entryWith({}))).toEqual({ text: '', outOf: '' })
  })
})

describe('setting where a title is at by hand', () => {
  const afterCounting = (details: Partial<WatchlistEntry>, counting: Parameters<typeof setCounting>[1]) => {
    const entry = entryWith(details)
    setCounting(entry, counting)
    return entry.progress
  }
  const afterSeason = (progress: string, season: number) => {
    const entry = entryWith({ progress })
    setSeason(entry, season)
    return entry.progress
  }
  const afterEpisode = (progress: string, episode: number) => {
    const entry = entryWith({ progress })
    setEpisode(entry, episode)
    return entry.progress
  }

  it('changes the way of counting, carrying over what was seen', () => {
    expect(afterCounting({ progress: 'S2 E5', episodes: [9, 10] }, 'episodes')).toBe('E14')
    expect(afterCounting({ progress: 'E14', episodes: [9, 10] }, 'seasons')).toBe('S2 E5')
    // The last episode of a season stays in that season.
    expect(afterCounting({ progress: 'E9', episodes: [9, 10] }, 'seasons')).toBe('S1 E9')
    // Past the known seasons: what's left over is in the one after them.
    expect(afterCounting({ progress: 'E25', episodes: [9, 10] }, 'seasons')).toBe('S3 E6')
  })

  it('goes by the episode number alone when the seasons’ lengths are not known', () => {
    expect(afterCounting({ progress: 'E25' }, 'seasons')).toBe('S1 E25')
    expect(afterCounting({ progress: 'S3 E4' }, 'episodes')).toBe('E4')
  })

  it('forgets where a completed title stopped once it is put somewhere by hand', () => {
    const stopped = () => entryWith({ status: 'completed', progress: 'S2 E10', episodes: [9, 10], stopped: 'S2 E5' })
    const inSeason = stopped()
    setSeason(inSeason, 1)
    expect(inSeason).toMatchObject({ progress: 'S1 E0', stopped: '' })
    const atEpisode = stopped()
    setEpisode(atEpisode, 7)
    expect(atEpisode).toMatchObject({ progress: 'S2 E7', stopped: '' })
    // Only counted another way, it still stopped there.
    const counted = stopped()
    setCounting(counted, 'seasons')
    expect(counted.stopped).toBe('S2 E5')
    setCounting(counted, 'episodes')
    expect(counted).toMatchObject({ progress: 'E19', stopped: 'E14' })
  })

  it('never counts past the largest number there is', () => {
    expect(nextProgress(entryWith({ progress: `E${MAX_EPISODE}` }))).toBeNull()
    expect(nextProgress(entryWith({ progress: `S1 E${MAX_EPISODE}` }))).toBeNull()
    expect(afterCounting({ progress: `S2 E${MAX_EPISODE}`, episodes: [9, 10] }, 'episodes')).toBe(`E${MAX_EPISODE}`)
  })

  it('starts a title that counted nothing at the beginning', () => {
    expect(afterCounting({}, 'seasons')).toBe('S1 E0')
    expect(afterCounting({}, 'episodes')).toBe('E0')
  })

  it('drops the progress of a title that is to count nothing, and keeps its episode counts', () => {
    const entry = entryWith({ progress: 'S2 E5', episodes: [9, 10] })
    setCounting(entry, 'none')
    expect(entry).toMatchObject({ progress: '', episodes: [9, 10] })
    expect(countingOf(entry)).toBe('none')
  })

  it('leaves the progress alone when the way of counting stays the same', () => {
    expect(afterCounting({ progress: 'S2 E5', episodes: [9, 10] }, 'seasons')).toBe('S2 E5')
    expect(afterCounting({ progress: 'E14' }, 'episodes')).toBe('E14')
    expect(afterCounting({}, 'none')).toBe('')
  })

  it('puts a title at the start of the season it is set to', () => {
    expect(afterSeason('S3 E4', 2)).toBe('S2 E0')
    expect(afterSeason('S3 E4', 4)).toBe('S4 E0')
    // The season it is already in: nothing changes.
    expect(afterSeason('S3 E4', 3)).toBe('S3 E4')
  })

  it('keeps the season within bounds, and ignores what is not a number', () => {
    expect(afterSeason('S3 E4', 0)).toBe('S1 E0')
    expect(afterSeason('S3 E4', -5)).toBe('S1 E0')
    expect(afterSeason('S3 E4', 123456)).toBe('S9999 E0')
    expect(afterSeason('S3 E4', 2.9)).toBe('S2 E0')
    expect(afterSeason('S3 E4', Number.NaN)).toBe('S3 E4')
  })

  it('has no season to set on titles that are not counted by season', () => {
    expect(afterSeason('E14', 2)).toBe('E14')
    expect(afterSeason('', 2)).toBe('')
  })

  it('sets the last episode seen, in its season or straight through', () => {
    expect(afterEpisode('S2 E5', 7)).toBe('S2 E7')
    expect(afterEpisode('E5', 1100)).toBe('E1100')
    expect(afterEpisode('S2 E5', 0)).toBe('S2 E0')
  })

  it('keeps the episode within bounds, and ignores what is not a number', () => {
    expect(afterEpisode('S2 E5', -3)).toBe('S2 E0')
    expect(afterEpisode('E5', 1e9)).toBe('E99999')
    expect(afterEpisode('E5', 6.8)).toBe('E6')
    expect(afterEpisode('E5', Number.NaN)).toBe('E5')
    expect(afterEpisode('E5', Number.POSITIVE_INFINITY)).toBe('E5')
  })

  it('has no episode to set on a title that counts nothing', () => {
    expect(afterEpisode('', 3)).toBe('')
  })

  it('writes what was set so that it reads back the same', () => {
    const entry = entryWith({ status: 'watching', title: 'Lost', progress: 'S3 E4' })
    setSeason(entry, 2)
    setEpisode(entry, 7)
    const written = serializeWatchlist({ preamble: '', entries: [entry] })
    expect(written).toBe('## Watching\n- Lost\n  progress: S2 E7\n')
    expect(parseWatchlist(written).entries[0]!.progress).toBe('S2 E7')
  })
})

describe('changing the state', () => {
  it('puts a completed title at the end of what is known of it, so that what comes later is new', () => {
    const list = parseWatchlist([
      '## Watching',
      '- By season',
      '  progress: S1 E4',
      '  episodes: 9, 10',
      '- Straight through',
      '  progress: E7',
      '  episodes: 12, 13',
      '- Of unknown length',
      '  progress: S6 E17',
      '- A movie',
    ].join('\n'))
    // Moving a title puts a new list in place: the one gone through here stays as it was.
    for (const entry of list.entries) changeStatus(list, entry, 'completed')
    expect(entryNamed(list, 'By season').progress).toBe('S2 E10')
    expect(entryNamed(list, 'Straight through').progress).toBe('E25')
    // Where it ended stays on record.
    expect(entryNamed(list, 'Of unknown length').progress).toBe('S6 E17')
    expect(entryNamed(list, 'A movie').progress).toBe('')
    expect(list.entries.every((entry) => entry.status === 'completed')).toBe(true)
  })

  it('puts a title that is completed while more is to come at the end of what has aired', () => {
    const nextToAir = { season: 3, episode: 1, date: '2027-01-17' }
    for (const [progress, end] of [['S2 E10', 'S2 E10'], ['S1 E4', 'S2 E10'], ['E19', 'E19'], ['E4', 'E19']]) {
      const list = parseWatchlist(`## Watching\n- Severance\n  progress: ${progress}\n  episodes: 9, 10, 8`)
      changeStatus(list, list.entries[0]!, 'completed', { nextToAir })
      expect(list.entries[0]!.progress, progress).toBe(end)
      // So the new season is new when it's out.
      expect(nextProgress(list.entries[0]!), progress).toBe(progress!.startsWith('S') ? 'S3 E1' : 'E20')
    }
    const midSeason = parseWatchlist('## Watching\n- The Simpsons\n  progress: S2 E3\n  episodes: 13, 22')
    changeStatus(midSeason, midSeason.entries[0]!, 'completed', { nextToAir: { season: 2, episode: 10, date: '2026-12-06' } })
    expect(midSeason.entries[0]).toMatchObject({ progress: 'S2 E9', stopped: 'S2 E3' })
  })

  describe('a title completed before its end', () => {
    const completedEarly = () => {
      const list = parseWatchlist('## Watching\n- Lost\n  progress: S2 E5\n  episodes: 9, 10')
      changeStatus(list, list.entries[0]!, 'completed')
      return { list, lost: list.entries[0]! }
    }

    it('remembers where it stopped, also in the file', () => {
      const { list, lost } = completedEarly()
      expect(lost).toMatchObject({ status: 'completed', progress: 'S2 E10', stopped: 'S2 E5' })
      expect(resumePoint(lost)).toBe('S2 E5')
      const written = serializeWatchlist(list)
      expect(written).toContain('  progress: S2 E10\n  episodes: 9, 10\n  stopped: S2 E5\n')
      expect(resumePoint(parseWatchlist(written).entries[0]!)).toBe('S2 E5')
    })

    it('goes on from there, or starts over, as asked — and forgets it then', () => {
      for (const [from, progress] of [['stopped', 'S2 E5'], ['start', 'S1 E0']] as const) {
        const { list, lost } = completedEarly()
        changeStatus(list, lost, 'watching', { from })
        expect(lost, from).toMatchObject({ status: 'watching', progress, stopped: '' })
      }
    })

    it('is back where it stopped when it is put under anything but Watching', () => {
      for (const status of ['waiting', 'planned', 'dropped'] as const) {
        const { list, lost } = completedEarly()
        changeStatus(list, lost, status)
        expect(lost, status).toMatchObject({ status, progress: 'S2 E5', stopped: '' })
      }
    })

    it('can still start over, or go on, once a new season is out', () => {
      for (const [from, progress] of [['stopped', 'S2 E5'], ['start', 'S1 E0'], [undefined, 'S2 E5']] as const) {
        const { list, lost } = completedEarly()
        lost.episodes = [9, 10, 8]
        changeStatus(list, lost, 'watching', { from })
        expect(lost.progress, from).toBe(progress)
      }
    })
  })

  it('has nothing to pick up of a title seen to its end, not at all, or that counts nothing', () => {
    for (const details of ['  progress: S2 E10\n  episodes: 9, 10', '  progress: S1 E0\n  episodes: 9, 10', '  progress: E0', '']) {
      const list = parseWatchlist(`## Watching\n- Lost\n${details}`)
      changeStatus(list, list.entries[0]!, 'completed')
      expect(resumePoint(list.entries[0]!), details).toBe('')
      expect(asksWhereToStart(list.entries[0]!, 'watching'), details).toBe(false)
    }
    // Only a completed title is picked up again.
    expect(resumePoint(entryWith({ status: 'watching', progress: 'S2 E5' }))).toBe('')
  })

  it('can pick up a title nobody knows the end of at the last episode seen', () => {
    const list = parseWatchlist('## Watching\n- Lost\n  progress: S2 E5')
    const lost = list.entries[0]!
    changeStatus(list, lost, 'completed')
    expect(lost).toMatchObject({ progress: 'S2 E5', stopped: '' })
    expect(resumePoint(lost)).toBe('S2 E5')
    changeStatus(list, lost, 'watching', { from: 'stopped' })
    expect(lost.progress).toBe('S2 E5')
  })

  it('is back at the start when a title nothing was seen of is not completed after all', () => {
    const list = parseWatchlist('## Want to watch\n- Lost\n  progress: S1 E0\n  episodes: 9, 10')
    const lost = list.entries[0]!
    changeStatus(list, lost, 'completed')
    expect(lost.progress).toBe('S2 E10')
    changeStatus(list, lost, 'planned')
    expect(lost).toMatchObject({ status: 'planned', progress: 'S1 E0', stopped: '' })
    // Seen elsewhere, and then there is a new season: it goes on at its end.
    changeStatus(list, lost, 'completed')
    lost.episodes = [9, 10, 8]
    expect(resumePoint(lost)).toBe('S2 E10')
  })

  it('never starts over a title past its known counts without asking', () => {
    const list = parseWatchlist('## Watching\n- Daily Show\n  progress: S2026 E101\n  episodes: 9, 10')
    const show = list.entries[0]!
    changeStatus(list, show, 'completed')
    expect(resumePoint(show)).toBe('S2026 E101')
    expect(asksWhereToStart(show, 'watching')).toBe(true)
    expect(asksWhereToStart(show, 'waiting')).toBe(false)
  })

  it('takes a season that is only listed for nothing to go on with', () => {
    const nextToAir = { season: 3, episode: 1, date: '2027-01-17' }
    const seen = entryWith({ status: 'completed', progress: 'S2 E10', episodes: [9, 10, 8] })
    expect(quickAction(seen, nextToAir)).toBe('rewatch')
    expect(asksWhereToStart(seen, 'watching', nextToAir)).toBe(false)
    expect(quickAction(seen)).toBe('episode')
    expect(asksWhereToStart(seen, 'watching')).toBe(true)
    const list: Watchlist = { preamble: '', entries: [seen] }
    changeStatus(list, seen, 'watching', { nextToAir })
    expect(seen.progress).toBe('S1 E0')
  })

  it('moves a title completed before it was known what has aired to where it belongs', () => {
    const list = parseWatchlist('## Want to watch\n- Severance\n  progress: S1 E4\n  episodes: 9, 10, 8')
    const severance = list.entries[0]!
    changeStatus(list, severance, 'completed')
    expect(severance.progress).toBe('S3 E8')
    putAtEnd(severance, 'S1 E4', { season: 3, episode: 1, date: '2027-01-17' })
    expect(severance).toMatchObject({ progress: 'S2 E10', stopped: 'S1 E4' })
    // It was at the end of what has aired: nothing to keep.
    putAtEnd(severance, 'S2 E10', { season: 3, episode: 1, date: '2027-01-17' })
    expect(severance).toMatchObject({ progress: 'S2 E10', stopped: '' })
  })

  it('starts a completed title from the beginning of its own count when that is asked for', () => {
    const list = parseWatchlist('## Completed\n- Lost\n  progress: S6 E17\n- Frieren\n  progress: E28\n- Dune')
    for (const entry of list.entries) changeStatus(list, entry, 'watching', { from: 'start' })
    expect(entryNamed(list, 'Lost')).toMatchObject({ status: 'watching', progress: 'S1 E0' })
    expect(entryNamed(list, 'Frieren').progress).toBe('E0')
    // A movie still counts nothing.
    expect(entryNamed(list, 'Dune').progress).toBe('')
  })

  it('keeps the progress through a pause', () => {
    const list = parseWatchlist('## Watching\n- Lost\n  progress: S2 E3')
    const lost = list.entries[0]!
    changeStatus(list, lost, 'dropped')
    changeStatus(list, lost, 'watching')
    expect(lost).toMatchObject({ status: 'watching', progress: 'S2 E3' })
  })

  it('does nothing when the state is the one it already has', () => {
    const list = parseWatchlist('## Completed\n- Lost\n  progress: S1 E2\n  episodes: 25\n- Other')
    changeStatus(list, list.entries[1]!, 'completed')
    changeStatus(list, list.entries[0]!, 'completed')
    expect(list.entries[0]!.progress).toBe('S1 E2')
    expect(list.entries.map((entry) => entry.title)).toEqual(['Lost', 'Other'])
  })

  it('carries on with a completed title that got more to watch, instead of starting it again', () => {
    const list = parseWatchlist('## Completed\n- Severance\n  progress: S2 E10\n  episodes: 9, 10, 8')
    const severance = list.entries[0]!
    changeStatus(list, severance, 'watching')
    expect(severance).toMatchObject({ status: 'watching', progress: 'S2 E10' })
    expect(nextProgress(severance)).toBe('S3 E1')
  })

  it('watches the next episode of a completed title that got more, straight from the list', () => {
    const list = parseWatchlist('## Completed\n- Severance\n  progress: S2 E10\n  episodes: 9, 10, 8')
    const severance = list.entries[0]!
    watchNextEpisode(list, severance)
    expect(severance).toMatchObject({ status: 'watching', progress: 'S3 E1' })
  })
})

describe('quick actions', () => {
  it('offers the one next step that fits the entry', () => {
    // It has episodes to count: the next one.
    expect(quickAction(entryWith({ status: 'watching', progress: 'S1 E2' }))).toBe('episode')
    expect(quickAction(entryWith({ status: 'planned', progress: 'S1 E0', episodes: [9, 10] }))).toBe('episode')
    expect(quickAction(entryWith({ status: 'planned', progress: 'E0' }))).toBe('episode')
    // It counts nothing (a movie): watching it is watching all of it.
    expect(quickAction(entryWith({ status: 'planned' }))).toBe('complete')
    // The last known episode has been seen.
    expect(quickAction(entryWith({ status: 'watching', progress: 'S2 E10', episodes: [9, 10] }))).toBe('complete')
    expect(quickAction(entryWith({ status: 'completed' }))).toBe('rewatch')
    expect(quickAction(entryWith({ status: 'completed', progress: 'S2 E10', episodes: [9, 10] }))).toBe('rewatch')
    // Completed without its episode counts being known: nobody can tell there is more.
    expect(quickAction(entryWith({ status: 'completed', progress: 'S6 E17' }))).toBe('rewatch')
    // More of it came out since it was completed: its next episode, not all of it again.
    expect(quickAction(entryWith({ status: 'completed', progress: 'S2 E10', episodes: [9, 10, 8] }))).toBe('episode')
    expect(quickAction(entryWith({ status: 'completed', progress: 'E19', episodes: [9, 10, 8] }))).toBe('episode')
  })

  it('names a step by what it does', () => {
    expect(quickActionLabel(entryWith({ progress: 'S2 E5', episodes: [9, 10] }), 'episode')).toBe('Watched S2 E6')
    expect(quickActionLabel(entryWith({ progress: 'E0' }), 'episode')).toBe('Watched E1')
    expect(quickActionLabel(entryWith({}), 'episode')).toBe('Watched the next episode')
    expect(quickActionLabel(entryWith({}), 'complete')).toBe('Completed')
    expect(quickActionLabel(entryWith({ status: 'completed' }), 'rewatch')).toBe('Watch again')
  })

  it('names the step shortly, with the season only where a new one starts', () => {
    expect(nextStepShortLabel(entryWith({ progress: 'S2 E5', episodes: [9, 10] }))).toBe('E6')
    expect(nextStepShortLabel(entryWith({ progress: 'S1 E9', episodes: [9, 10] }))).toBe('S2 E1')
    expect(nextStepShortLabel(entryWith({ progress: 'S1 E0' }))).toBe('E1')
    expect(nextStepShortLabel(entryWith({ progress: 'E1121' }))).toBe('E1122')
    // A movie is seen; a series whose last episode has been seen is done.
    expect(nextStepShortLabel(entryWith({}))).toBe('Seen')
    expect(nextStepShortLabel(entryWith({ progress: 'S2 E10', episodes: [9, 10] }))).toBe('Done')
  })

  it('offers a step on a card only where there is something to watch now', () => {
    const out = { kind: 'out', text: 'New episodes' } as const
    const upcoming = { kind: 'upcoming', text: 'S3 from Jan 17', date: '2027-01-17' } as const
    const caughtUp = { progress: 'S2 E10', episodes: [9, 10] }
    expect(cardAction(entryWith({ status: 'watching', progress: 'S2 E5', episodes: [9, 10] }), null)).toBe('episode')
    expect(cardAction(entryWith({ status: 'watching', ...caughtUp }), null)).toBe('complete')
    expect(cardAction(entryWith({ status: 'planned' }), null)).toBe('complete') // a movie
    expect(cardAction(entryWith({ status: 'dropped', progress: 'S1 E3' }), null)).toBe('episode')
    // Put aside as seen: nothing, until more of it is out.
    for (const status of ['waiting', 'completed'] as const) {
      expect(cardAction(entryWith({ status, ...caughtUp }), null), status).toBeNull()
      expect(cardAction(entryWith({ status, ...caughtUp, episodes: [9, 10, 8] }), out), status).toBe('episode')
      // Announced, its episodes already listed — but not aired yet.
      expect(cardAction(entryWith({ status, ...caughtUp, episodes: [9, 10, 8] }), upcoming), status).toBeNull()
    }
  })

  it('goes by how the title counts, not by its genres', () => {
    expect(quickAction(entryWith({ genres: ['Documentary'], progress: 'E0' }))).toBe('episode')
    expect(quickAction(entryWith({ genres: ['Drama'] }))).toBe('complete')
  })

  it('moves a title to Watching when its next episode is watched', () => {
    const list = parseWatchlist('## Want to watch\n- First\n- Lost\n  progress: S1 E0\n  episodes: 25, 24')
    const lost = entryNamed(list, 'Lost')
    watchNextEpisode(list, lost)
    expect(lost).toMatchObject({ status: 'watching', progress: 'S1 E1' })
    watchNextEpisode(list, lost)
    expect(lost).toMatchObject({ status: 'watching', progress: 'S1 E2' })
    // Moved, so on top of its new state.
    expect(entriesWithStatus(list, 'watching').map((entry) => entry.title)).toEqual(['Lost'])
  })

  it('watches the very episode the step names, whatever state the title was in', () => {
    const list = parseWatchlist('## Completed\n- Lost\n  progress: S2 E10\n  episodes: 9, 10, 8\n  stopped: S1 E4')
    const lost = list.entries[0]!
    expect(quickActionLabel(lost, quickAction(lost))).toBe('Watched S3 E1')
    watchNextEpisode(list, lost)
    expect(lost).toMatchObject({ status: 'watching', progress: 'S3 E1', stopped: '' })
  })

  it('leaves a title alone when it has no next episode', () => {
    const list = parseWatchlist('## Dropped\n- Movie night\n- Seen it all\n  progress: E5\n  episodes: 5')
    watchNextEpisode(list, entryNamed(list, 'Movie night'))
    watchNextEpisode(list, entryNamed(list, 'Seen it all'))
    expect(entryNamed(list, 'Movie night')).toMatchObject({ status: 'dropped', progress: '' })
    expect(entryNamed(list, 'Seen it all')).toMatchObject({ status: 'dropped', progress: 'E5' })
  })
})

describe('tabs', () => {
  it('are the states, each with its own icon and a name short enough for a fifth of a phone', () => {
    expect(WATCH_STATUSES.map((definition) => definition.short)).toEqual(['Watching', 'Waiting', 'To watch', 'Completed', 'Dropped'])
    for (const definition of WATCH_STATUSES) expect(definition.short.length, definition.status).toBeLessThanOrEqual(9)
    expect(new Set(WATCH_STATUSES.map((definition) => definition.icon)).size).toBe(WATCH_STATUSES.length)
    expect(statusDefinition('planned')).toMatchObject({ label: 'Want to watch', short: 'To watch' })
  })

  it('are kept in the URL, the default one by leaving the key out', () => {
    expect(withWatchTab({ path: 'tv', preview: 'tv/shows.watchlist' }, 'planned')).toEqual({
      path: 'tv', preview: 'tv/shows.watchlist', watch_tab: 'planned',
    })
    expect(withWatchTab({ path: 'tv', watch_tab: 'completed' }, DEFAULT_TAB)).toEqual({ path: 'tv' })
    expect(withWatchTab({ path: 'tv', watch_tab: 'completed' }, null)).toEqual({ path: 'tv' })

    for (const { status } of WATCH_STATUSES) {
      expect(watchTabFrom(withWatchTab({}, status)), status).toBe(status)
    }
  })

  it('stay with the file they were opened in', () => {
    const current = { path: 'tv', preview: 'tv/shows.watchlist', watch_tab: 'completed' }
    // The same file is still in the preview (say, its raw text was toggled).
    expect(keepWatchTab({ path: 'tv', preview: 'tv/shows.watchlist', view: 'text' }, current)).toEqual({
      path: 'tv', preview: 'tv/shows.watchlist', view: 'text', watch_tab: 'completed',
    })
    // Another file, or none: the tab doesn't follow.
    expect(keepWatchTab({ path: 'tv', preview: 'tv/anime.watchlist' }, current)).toEqual({ path: 'tv', preview: 'tv/anime.watchlist' })
    expect(keepWatchTab({ path: 'tv' }, current)).toEqual({ path: 'tv' })
    expect(keepWatchTab({ path: 'tv' }, { path: 'tv', watch_tab: 'completed' })).toEqual({ path: 'tv' })
    // A stale key in the new query is dropped too.
    expect(keepWatchTab({ preview: 'a.watchlist', watch_tab: 'dropped' }, { preview: 'b.watchlist' })).toEqual({ preview: 'a.watchlist' })
  })

  it('fall back to the default for anything else in the URL', () => {
    expect(watchTabFrom({})).toBe(DEFAULT_TAB)
    expect(watchTabFrom({ watch_tab: 'everything' })).toBe(DEFAULT_TAB)
    expect(watchTabFrom({ watch_tab: null })).toBe(DEFAULT_TAB)
    expect(watchTabFrom({ watch_tab: ['completed', 'dropped'] })).toBe('completed')
  })
})

describe('changing the list', () => {
  const titlesIn = (list: Watchlist, status: Parameters<typeof entriesWithStatus>[1]) =>
    entriesWithStatus(list, status).map((entry) => entry.title)

  it('puts new and moved entries at the top of their state', () => {
    const list = parseWatchlist('## Watching\n- A\n- B\n\n## Want to watch\n- C\n- D')
    changeStatus(list, entryNamed(list, 'D'), 'watching')
    addEntry(list, makeEntry('E (2020)'))
    expect(titlesIn(list, 'watching')).toEqual(['D', 'A', 'B'])
    expect(titlesIn(list, 'planned')).toEqual(['E', 'C'])
  })

  it('removes an entry', () => {
    const list = parseWatchlist('- A\n- B')
    removeEntry(list, entryNamed(list, 'A'))
    expect(list.entries.map((entry) => entry.title)).toEqual(['B'])
  })
})

describe('adoptWatchlistIds', () => {
  it('keeps the ids of entries that are still there', () => {
    const previous = parseWatchlist('## Watching\n- Lost (2004)\n  progress: S1 E1\n- Dark')
    const next = parseWatchlist('## Completed\n- New\n- Lost (2004)\n  progress: S6 E17')
    adoptWatchlistIds(previous, next)

    expect(entryNamed(next, 'Lost').id).toBe(entryNamed(previous, 'Lost').id)
    const ids = next.entries.map((entry) => entry.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(entryNamed(next, 'New').id).not.toBe(entryNamed(previous, 'Dark').id)
  })

  it('tells a remake from the original by its year', () => {
    const previous = parseWatchlist('- Dune (1984)\n- Dune (2021)')
    const next = parseWatchlist('- Dune (2021)\n- Dune (1984)')
    adoptWatchlistIds(previous, next)
    expect(next.entries.map((entry) => entry.id)).toEqual([previous.entries[1]!.id, previous.entries[0]!.id])
  })
})

describe('entryFromLookup', () => {
  const found: TitleDetails = {
    id: 95396,
    media: 'tv',
    title: 'Severance',
    year: '2022',
    poster: 'https://image.tmdb.org/t/p/w342/poster.jpg',
    backdrop: 'https://image.tmdb.org/t/p/w780/wide.jpg',
    overview: 'Mark leads a team of office workers…',
    link: 'https://www.themoviedb.org/tv/95396',
    genres: ['Drama', 'Mystery'],
    episodes: [9, 10],
    nextEpisode: null,
    score: 8.4,
    imdb: 'https://www.imdb.com/title/tt11280740/',
    trailer: '',
  }

  it('fills an entry in from what the lookup found', () => {
    expect(entryFromLookup(found, 'watching')).toMatchObject({
      status: 'watching',
      title: 'Severance',
      year: '2022',
      genres: ['Drama', 'Mystery'],
      episodes: [9, 10],
      link: 'https://www.themoviedb.org/tv/95396',
      poster: 'https://image.tmdb.org/t/p/w342/poster.jpg',
      backdrop: 'https://image.tmdb.org/t/p/w780/wide.jpg',
      where: '',
      progress: 'S1 E0',
    })
  })

  it('counts a series by season, a single-season one straight through, and a movie not at all', () => {
    expect(countingOf(entryFromLookup(found))).toBe('seasons')
    expect(entryFromLookup({ ...found, episodes: [38] })).toMatchObject({ progress: 'E0', episodes: [38] })
    // No counts known yet (an announced show): by season, like most.
    expect(entryFromLookup({ ...found, episodes: [] }).progress).toBe('S1 E0')
    const movie = entryFromLookup({ ...found, media: 'movie', episodes: [] })
    expect(movie.progress).toBe('')
    expect(countingOf(movie)).toBe('none')
  })

  it('puts a series added as already seen at its end, and any other at its start', () => {
    for (const status of ['completed', 'waiting'] as const) {
      expect(entryFromLookup(found, status).progress, status).toBe('S2 E10')
      expect(entryFromLookup({ ...found, episodes: [38] }, status).progress, status).toBe('E38')
      // A season that is listed but not out wasn't seen.
      expect(entryFromLookup({ ...found, episodes: [9, 10, 8], nextEpisode: { season: 3, episode: 1, date: '2999-01-17' } }, status).progress, status).toBe('S2 E10')
      // Nothing to be at the end of while its episodes aren't known.
      expect(entryFromLookup({ ...found, episodes: [] }, status).progress, status).toBe('S1 E0')
    }
    for (const status of ['watching', 'planned', 'dropped'] as const) {
      expect(entryFromLookup(found, status).progress, status).toBe('S1 E0')
    }
  })

  it('is there at once, with what the search says: the rest comes with the details', () => {
    const match = { id: 95396, media: 'tv', title: 'Severance', year: '2022', poster: found.poster, backdrop: found.backdrop, overview: '' } as const
    const entry = entryFromMatch(match, 'completed')
    expect(entry).toMatchObject({ title: 'Severance', year: '2022', status: 'completed', poster: found.poster, progress: '', genres: [] })
    // Its link is the one TMDB gives, so it is known for the same title, and is asked about.
    expect(entry.link).toBe(found.link)
    expect(needsLookup(entry)).toBe(true)
    syncWithLookup(entry, found)
    expect(entry).toMatchObject({ genres: ['Drama', 'Mystery'], episodes: [9, 10], progress: 'S2 E10' })
  })

  it('is called what it will be called when the file is read again', () => {
    const sequel = entryFromLookup({ ...found, title: 'Untitled Sequel (2027)', year: '' })
    expect(sequel).toMatchObject({ title: 'Untitled Sequel', year: '2027' })
    expect(parseTitleLine(titleWithYear(sequel))).toEqual({ title: sequel.title, year: sequel.year })
  })

  it('takes only what could be written to the file and read back', () => {
    const odd = entryFromLookup({
      ...found,
      title: 'Two\nlines',
      year: 'soon',
      genres: ['Anime', 'Sci-Fi, Fantasy', 'anime', ''],
      poster: 'javascript:alert(1)',
      backdrop: 'data:image/png;base64,AAAA',
      episodes: [9, 0, 2.5],
    })
    expect(odd).toMatchObject({ title: 'Two lines', year: '', genres: ['Anime', 'Sci-Fi Fantasy'], link: found.link, poster: '', backdrop: '', episodes: [9] })
    // … so what's shown is what a reload shows.
    const reloaded = parseWatchlist(serializeWatchlist({ preamble: '', entries: [odd] })).entries[0]!
    expect(reloaded).toMatchObject({ title: odd.title, year: odd.year, genres: odd.genres, episodes: odd.episodes })
  })

  describe('syncWithLookup', () => {
    const added = () => entryFromLookup(found, 'watching')

    it('changes nothing while the lookup knows what the entry has', () => {
      const entry = added()
      const before = { ...entry }
      expect(syncWithLookup(entry, found)).toBe(false)
      expect(entry).toEqual(before)
    })

    it('takes a new season’s episodes, which gives a finished title a next episode', () => {
      const entry = { ...added(), progress: 'S2 E10' }
      expect(nextProgress(entry)).toBeNull()
      expect(syncWithLookup(entry, { ...found, episodes: [9, 10, 8] })).toBe(true)
      expect(entry.episodes).toEqual([9, 10, 8])
      expect(nextProgress(entry)).toBe('S3 E1')
    })

    it('counts a series by season once it has a second one', () => {
      const single = entryFromLookup({ ...found, episodes: [9] }, 'watching')
      single.progress = 'E7'
      syncWithLookup(single, found)
      expect(single).toMatchObject({ progress: 'S1 E7', episodes: [9, 10] })
      // One of many seasons that is counted straight through stays that way.
      const onePiece = { ...added(), progress: 'E14' }
      syncWithLookup(onePiece, { ...found, episodes: [9, 10, 8] })
      expect(onePiece.progress).toBe('E14')
    })

    it('keeps its place in the show when a season got shorter or was split', () => {
      const at = (progress: string, episodes: number[], stopped = '') => {
        const entry = { ...added(), progress, stopped }
        syncWithLookup(entry, { ...found, episodes })
        return entry
      }
      // Season 2 was split after its sixth episode: its eighth is the second of season 3.
      expect(at('S2 E8', [9, 6, 4]).progress).toBe('S3 E2')
      expect(at('S2 E10', [9, 10, 8], 'S2 E5')).toMatchObject({ progress: 'S2 E10', stopped: 'S2 E5' })
      // It has fewer than were seen: all of it.
      expect(at('S2 E10', [9, 8]).progress).toBe('S2 E8')
      expect(at('E19', [9, 8]).progress).toBe('E17')
      // Still there, or never was within the counts: nothing to move.
      expect(at('S2 E5', [9, 8]).progress).toBe('S2 E5')
      expect(at('S2026 E101', [9, 8]).progress).toBe('S2026 E101')
      expect(at('E1121', [9, 8]).progress).toBe('E1121')
    })

    it('never replaces episode counts with none', () => {
      const entry = added()
      expect(syncWithLookup(entry, { ...found, episodes: [] })).toBe(false)
      expect(syncWithLookup(entry, { ...found, episodes: [0, 2.5] })).toBe(false)
      expect(entry.episodes).toEqual([9, 10])
    })

    it('makes a series count its episodes when it counts nothing, and never a movie', () => {
      const linkedLater = { ...added(), progress: '' }
      expect(syncWithLookup(linkedLater, found)).toBe(true)
      expect(linkedLater.progress).toBe('S1 E0')
      expect(syncWithLookup(linkedLater, found)).toBe(false)

      const movie = { ...added(), progress: '', episodes: [] }
      syncWithLookup(movie, { ...found, media: 'movie', episodes: [] })
      expect(movie.progress).toBe('')
    })

    it('leaves the way a series counts as it is', () => {
      const straightThrough = { ...added(), progress: 'E14' }
      expect(syncWithLookup(straightThrough, found)).toBe(false)
      expect(straightThrough.progress).toBe('E14')
    })

    it('takes a picture that was replaced, and drops one that is gone', () => {
      const entry = added()
      expect(syncWithLookup(entry, { ...found, poster: 'https://image.tmdb.org/t/p/w342/new.jpg', backdrop: '' })).toBe(true)
      expect(entry).toMatchObject({ poster: 'https://image.tmdb.org/t/p/w342/new.jpg', backdrop: '' })
    })

    it('gives a title added before it had pictures the ones the lookup has', () => {
      const entry = { ...added(), poster: '', backdrop: '' }
      expect(syncWithLookup(entry, found)).toBe(true)
      expect(entry).toMatchObject({ poster: found.poster, backdrop: found.backdrop })
    })

    it('takes the genres TMDB has now, and never replaces them with none', () => {
      const entry = { ...added(), genres: [] }
      expect(syncWithLookup(entry, found)).toBe(true)
      expect(entry.genres).toEqual(['Drama', 'Mystery'])
      expect(syncWithLookup(entry, { ...found, genres: ['Drama', 'Mystery', 'Sci-Fi & Fantasy'] })).toBe(true)
      expect(entry.genres).toEqual(['Drama', 'Mystery', 'Sci-Fi & Fantasy'])
      expect(syncWithLookup(entry, { ...found, genres: [] })).toBe(false)
      expect(entry.genres).toEqual(['Drama', 'Mystery', 'Sci-Fi & Fantasy'])
    })

    it('takes no address that is not a web address', () => {
      const entry = added()
      syncWithLookup(entry, { ...found, poster: 'javascript:alert(1)', backdrop: 'data:image/png;base64,AAAA' })
      expect(entry).toMatchObject({ poster: '', backdrop: '' })
    })

    it('leaves everything that is the user’s alone', () => {
      const entry = { ...added(), title: 'My name for it', where: 'Apple TV', notes: 'Mine', progress: 'S2 E5' }
      const mine = { title: entry.title, where: entry.where, notes: entry.notes, progress: entry.progress, link: entry.link }
      syncWithLookup(entry, { ...found, title: 'Severance: Renamed', year: '2030', link: 'https://www.themoviedb.org/tv/1', episodes: [9, 10, 8] })
      expect(entry).toMatchObject(mine)
    })
  })
})

describe('showing an entry', () => {
  it('links only to web addresses', () => {
    expect(webAddress(' https://example.com/a?b=c ')).toBe('https://example.com/a?b=c')
    expect(webAddress('HTTP://example.com')).toBe('HTTP://example.com')
    for (const unsafe of ['javascript:alert(1)', 'data:text/html,x', 'example.com', 'https://a b', '//example.com', '']) {
      expect(webAddress(unsafe), unsafe).toBe('')
    }
  })

  it('lists each genre once, whatever its case', () => {
    const list = parseWatchlist('- a\n  genres: Anime, Drama\n- b\n  genres: anime\n- c\n  genres: Comedy\n- d')
    expect(knownGenres(list.entries)).toEqual(['anime', 'Comedy', 'Drama'])
  })

  it('offers a tab only the genres of its own titles', () => {
    const list = parseWatchlist('## Watching\n- a\n  genres: Drama\n## Waiting for new episodes\n- b\n  genres: Anime\n## Completed\n- c\n  genres: Comedy, Drama')
    expect(knownGenres(entriesWithStatus(list, 'watching'))).toEqual(['Drama'])
    expect(knownGenres(entriesWithStatus(list, 'planned'))).toEqual([])
    expect(knownGenres(entriesWithStatus(list, 'completed'))).toEqual(['Comedy', 'Drama'])
  })

  it('filters by the picked genre only where there are titles with it', () => {
    expect(genreInUse(['Anime', 'Drama'], 'Drama')).toBe('Drama')
    expect(genreInUse(['anime', 'Drama'], 'Anime')).toBe('anime') // as this tab writes it
    expect(genreInUse(['Anime'], 'Drama')).toBe('')
    expect(genreInUse(['Anime'], '')).toBe('')
    expect(genreInUse([], 'Drama')).toBe('')
  })

  it('narrows a list by the words and the genre, where it has that genre', () => {
    const { entries } = parseWatchlist('- Dark\n  genres: Drama\n- Dune\n  genres: Sci-Fi\n- Lost\n  genres: Drama')
    const shown = (text: string, genre: string) => filterEntries(entries, { text, genre }).map((entry) => entry.title)
    expect(shown('', '')).toEqual(['Dark', 'Dune', 'Lost'])
    expect(shown('d', 'Drama')).toEqual(['Dark', 'Lost'])
    expect(shown('', 'Anime')).toEqual(['Dark', 'Dune', 'Lost'])
  })

  it('says which other states have what is typed, counting what they would show', () => {
    const list = parseWatchlist([
      '## Watching', '- Dark', '## Want to watch', '- Dune', '  genres: Sci-Fi', '- Dune: Part Two', '  genres: Drama',
      '## Completed', '- Dune', '  genres: Anime',
    ].join('\n'))
    expect(foundElsewhere(list, 'watching', { text: 'dune', genre: '' })).toEqual([{ status: 'planned', count: 2 }, { status: 'completed', count: 1 }])
    // The genre picked goes with it, where a state has such titles.
    expect(foundElsewhere(list, 'watching', { text: 'dune', genre: 'Drama' })).toEqual([{ status: 'planned', count: 1 }, { status: 'completed', count: 1 }])
    expect(foundElsewhere(list, 'planned', { text: 'dune', genre: '' })).toEqual([{ status: 'completed', count: 1 }])
    expect(foundElsewhere(list, 'watching', { text: '  ', genre: 'Drama' })).toEqual([])
  })

  it('lists each service once, whatever its case', () => {
    const list = parseWatchlist('- a\n  where: Netflix\n- b\n  where: netflix\n- c\n  where: Apple TV+\n- d')
    expect(knownServices(list.entries)).toEqual(['Apple TV+', 'netflix'])
  })

  it('loads posters only over https, at the size asked for where the host has sizes', () => {
    expect(posterSrc('https://image.tmdb.org/t/p/w342/poster.jpg', 92)).toBe('https://image.tmdb.org/t/p/w92/poster.jpg')
    expect(posterSrc('https://image.tmdb.org/t/p/original/poster.jpg', 342)).toBe('https://image.tmdb.org/t/p/w342/poster.jpg')
    expect(posterSrc('https://example.com/t/p/w342/poster.jpg', 92)).toBe('https://example.com/t/p/w342/poster.jpg')
    expect(posterSrc('http://image.tmdb.org/t/p/w342/poster.jpg', 92)).toBe('')
    expect(posterSrc('javascript:alert(1)', 92)).toBe('')
    expect(posterSrc('', 92)).toBe('')
  })

  it('loads wide pictures the same way, at their own size', () => {
    expect(backdropSrc('https://image.tmdb.org/t/p/original/wide.jpg')).toBe('https://image.tmdb.org/t/p/w780/wide.jpg')
    expect(backdropSrc('https://example.com/wide.jpg')).toBe('https://example.com/wide.jpg')
    for (const unsafe of ['http://image.tmdb.org/t/p/w780/wide.jpg', 'javascript:alert(1)', 'data:image/png;base64,AAAA', '']) {
      expect(backdropSrc(unsafe), unsafe).toBe('')
    }
  })

  it('offers the browser a larger image only where the host has sizes', () => {
    expect(posterSrcset('https://image.tmdb.org/t/p/w342/poster.jpg'))
      .toBe('https://image.tmdb.org/t/p/w342/poster.jpg 342w, https://image.tmdb.org/t/p/w500/poster.jpg 500w')
    expect(backdropSrcset('https://image.tmdb.org/t/p/original/wide.jpg'))
      .toBe('https://image.tmdb.org/t/p/w780/wide.jpg 780w, https://image.tmdb.org/t/p/w1280/wide.jpg 1280w')
    for (const without of ['https://example.com/t/p/w342/poster.jpg', 'http://image.tmdb.org/t/p/w342/poster.jpg', 'javascript:alert(1)', '']) {
      expect(posterSrcset(without), without).toBeUndefined()
      expect(backdropSrcset(without), without).toBeUndefined()
    }
  })

  it('says what a title is from its year and its first two genres, whichever it has', () => {
    // Where it's watched has its own place, right under: it isn't said here.
    expect(titleFacts(entryWith({ year: '2022', genres: ['Drama', 'Mystery', 'Sci-Fi & Fantasy'], where: 'Apple TV' }))).toEqual(['2022', 'Drama', 'Mystery'])
    expect(titleFacts(entryWith({ genres: ['Anime'] }))).toEqual(['Anime'])
    // A year that is still being typed isn't one yet.
    expect(titleFacts(entryWith({ year: '202' }))).toEqual([])
  })

  it('finds the TMDB title a link points at', () => {
    expect(tmdbReference('https://www.themoviedb.org/tv/95396')).toEqual({ media: 'tv', id: 95396 })
    expect(tmdbReference('https://www.themoviedb.org/movie/693134-dune-part-two')).toEqual({ media: 'movie', id: 693134 })
    expect(tmdbReference('https://themoviedb.org/tv/95396/season/1')).toEqual({ media: 'tv', id: 95396 })
    expect(tmdbReference('https://www.imdb.com/title/tt11280740/')).toBeNull()
    expect(tmdbReference('https://evil.example/www.themoviedb.org/tv/1')).toBeNull()
    expect(tmdbReference('https://www.themoviedb.org/person/95396')).toBeNull()
    expect(tmdbReference('')).toBeNull()
  })

  it('filters by every word typed, across title, year, genres, service and notes', () => {
    const entry = entryWith({ title: 'Severance', year: '2022', genres: ['series'], where: 'Apple TV+', notes: 'office thriller' })
    expect(matchesFilter(entry, '')).toBe(true)
    expect(matchesFilter(entry, 'SEVER')).toBe(true)
    expect(matchesFilter(entry, 'apple 2022')).toBe(true)
    expect(matchesFilter(entry, 'series thriller')).toBe(true)
    expect(matchesFilter(entry, 'severance netflix')).toBe(false)
  })
})

describe('what’s new', () => {
  const TODAY = '2026-12-02'
  const tmdb = 'https://www.themoviedb.org/tv/95396'
  const said = (details: Partial<TitleDetails>): TitleDetails => ({
    id: 95396, media: 'tv', title: 'Severance', year: '2022', poster: '', backdrop: '', overview: '',
    link: tmdb, genres: [], episodes: [], nextEpisode: null, score: 0, imdb: '', trailer: '', ...details,
  })
  // A title of TMDB's that is caught up with: all 19 known episodes seen.
  const caughtUp = (details: Partial<WatchlistEntry> = {}) =>
    entryWith({ status: 'waiting', link: tmdb, progress: 'S2 E10', episodes: [9, 10], ...details })

  it('asks only about titles that are watched or were, count episodes and are TMDB’s', () => {
    for (const status of ['watching', 'waiting', 'completed'] as const) {
      expect(awaitsNews(caughtUp({ status })), status).toBe(true)
    }
    for (const status of ['planned', 'dropped'] as const) {
      expect(awaitsNews(caughtUp({ status })), status).toBe(false)
    }
    // A movie gets no more episodes; a title typed by hand, or linked elsewhere, can't be asked about.
    expect(awaitsNews(caughtUp({ status: 'completed', progress: '', episodes: [] }))).toBe(false)
    expect(awaitsNews(caughtUp({ link: '' }))).toBe(false)
    expect(awaitsNews(caughtUp({ link: 'https://www.imdb.com/title/tt11280740/' }))).toBe(false)
  })

  it('also asks, when a list is opened, about TMDB titles that have no genres yet', () => {
    const planned = caughtUp({ status: 'planned' })
    expect(needsLookup(planned)).toBe(true)
    expect(needsLookup({ ...planned, genres: ['Drama'] })).toBe(false)
    // One that awaits news is asked about whatever it has.
    expect(needsLookup(caughtUp({ genres: ['Drama'] }))).toBe(true)
    // A title typed by hand has nobody to ask.
    expect(needsLookup({ ...planned, link: '' })).toBe(false)
  })

  it('has nothing to say while nothing is out and nothing is scheduled', () => {
    expect(titleNews(caughtUp(), said({ episodes: [9, 10] }), TODAY)).toBeNull()
  })

  it('names the day a new season starts', () => {
    const next = { season: 3, episode: 1, date: '2026-12-17' }
    expect(titleNews(caughtUp(), said({ nextEpisode: next }), TODAY, 'en-US')).toMatchObject({ kind: 'upcoming', text: 'S3 from Dec 17' })
    // TMDB may already list the season's episodes: they are still to come.
    expect(titleNews(caughtUp({ episodes: [9, 10, 8] }), said({ nextEpisode: next }), TODAY, 'en-US')).toMatchObject({ kind: 'upcoming', text: 'S3 from Dec 17' })
    // Another year is said.
    expect(titleNews(caughtUp(), said({ nextEpisode: { ...next, date: '2027-01-17' } }), TODAY, 'en-US')!.text).toBe('S3 from Jan 17, 2027')
  })

  it('names the day of the next episode of a season that is running', () => {
    const midSeason = caughtUp({ progress: 'S2 E5' })
    const news = titleNews(midSeason, said({ nextEpisode: { season: 2, episode: 6, date: '2026-12-09' } }), TODAY, 'en-US')
    expect(news).toMatchObject({ kind: 'upcoming', text: 'Next episode Dec 9' })
  })

  it('says so once episodes that were not seen are out', () => {
    const out = { kind: 'out', text: 'New episodes' }
    // A new season has finished airing (nothing more is scheduled).
    expect(titleNews(caughtUp({ episodes: [9, 10, 8] }), said({}), TODAY)).toEqual(out)
    // It started: the episode to air next is no longer the first unseen one.
    expect(titleNews(caughtUp({ episodes: [9, 10, 8] }), said({ nextEpisode: { season: 3, episode: 3, date: '2026-12-09' } }), TODAY)).toEqual(out)
    // The one that was coming airs today.
    expect(titleNews(caughtUp({ episodes: [9, 10, 8] }), said({ nextEpisode: { season: 3, episode: 1, date: TODAY } }), TODAY)).toEqual(out)
    // Two episodes of a running season came out since.
    expect(titleNews(caughtUp({ progress: 'S2 E5' }), said({ nextEpisode: { season: 2, episode: 8, date: '2026-12-09' } }), TODAY)).toEqual(out)
  })

  it('takes the first episode nobody can have seen from its day on for the one after it', () => {
    const next = { season: 2, episode: 6, date: '2026-12-03' }
    expect(firstUnaired(said({ episodes: [9, 10], nextEpisode: next }), TODAY)).toEqual(next)
    expect(firstUnaired(said({ episodes: [9, 10], nextEpisode: next }), next.date)).toMatchObject({ season: 2, episode: 7 })
    expect(firstUnaired(said({ episodes: [9, 10], nextEpisode: { ...next, episode: 10 } }), next.date)).toMatchObject({ season: 3, episode: 1 })
    expect(firstUnaired(said({}), TODAY)).toBeNull()
  })

  it('takes only the episode that airs today for out, not what is listed after it', () => {
    const today = { season: 3, episode: 1, date: TODAY }
    const listed = { episodes: [9, 10, 8] }
    expect(titleNews(caughtUp(listed), said({ ...listed, nextEpisode: today }), TODAY)).toMatchObject({ kind: 'out' })
    const seenToday = caughtUp({ ...listed, progress: 'S3 E1' })
    expect(titleNews(seenToday, said({ ...listed, nextEpisode: today }), TODAY)).toMatchObject({ kind: 'upcoming', text: 'No new episode yet' })
    // The last one listed: nothing more to wait for.
    const single = { episodes: [9, 10, 1] }
    expect(titleNews(caughtUp({ ...single, progress: 'S3 E1' }), said({ ...single, nextEpisode: today }), TODAY)).toBeNull()
  })

  it('claims no new episodes where nobody can tell', () => {
    // Its counts aren't known, or it is past them.
    expect(titleNews(caughtUp({ episodes: [] }), said({}), TODAY)).toBeNull()
    expect(titleNews(caughtUp({ progress: 'S2026 E101' }), said({ episodes: [9, 10] }), TODAY)).toBeNull()
  })

  it('takes no one for behind who counted past the end of their season', () => {
    const news = titleNews(caughtUp({ progress: 'S1 E10', episodes: [8, 3] }), said({ nextEpisode: { season: 2, episode: 1, date: '2026-12-17' } }), TODAY, 'en-US')
    expect(news).toMatchObject({ kind: 'upcoming', text: 'S2 from Dec 17' })
    const oneIsOut = said({ nextEpisode: { season: 2, episode: 2, date: '2026-12-17' } })
    expect(titleNews(caughtUp({ progress: 'S1 E10', episodes: [8, 3] }), oneIsOut, TODAY)).toMatchObject({ kind: 'out' })
  })

  it('holds nobody back who is already past the next episode to air', () => {
    const next = { season: 2, episode: 6, date: '2026-12-09' }
    const ahead = caughtUp({ status: 'watching', progress: 'S2 E6' })
    expect(titleNews(ahead, said({ nextEpisode: next }), TODAY)).toBeNull()
    expect(cardAction(ahead, null)).toBe('episode')
  })

  it('works for a title counted straight through', () => {
    const straight = caughtUp({ progress: 'E19' })
    expect(titleNews(straight, said({ nextEpisode: { season: 3, episode: 1, date: '2026-12-17' } }), TODAY, 'en-US')).toMatchObject({ kind: 'upcoming', text: 'Next episode Dec 17' })
    // Episode 20 is out (S3 E1), 21 airs next.
    const further = caughtUp({ progress: 'E19', episodes: [9, 10, 8] })
    expect(titleNews(further, said({ nextEpisode: { season: 3, episode: 2, date: '2026-12-17' } }), TODAY)).toEqual({ kind: 'out', text: 'New episodes' })
    expect(titleNews(caughtUp({ progress: 'E20', episodes: [9, 10, 8] }), said({ nextEpisode: { season: 3, episode: 2, date: '2026-12-17' } }), TODAY, 'en-US'))
      .toMatchObject({ kind: 'upcoming', text: 'Next episode Dec 17' })
  })

  it('says nothing about a title that is not one to ask about', () => {
    const next = { season: 3, episode: 1, date: '2026-12-17' }
    expect(titleNews(caughtUp({ status: 'planned' }), said({ nextEpisode: next }), TODAY)).toBeNull()
    expect(titleNews(caughtUp({ status: 'dropped', episodes: [9, 10, 8] }), said({}), TODAY)).toBeNull()
  })

  it('says of a title being watched only when it has to wait', () => {
    const watching = (details: Partial<WatchlistEntry> = {}) => caughtUp({ status: 'watching', ...details })
    const next = { season: 3, episode: 1, date: '2026-12-17' }
    // Caught up, with a day for what comes: the card then offers nothing to tick off.
    const news = titleNews(watching({ episodes: [9, 10, 8] }), said({ nextEpisode: next }), TODAY, 'en-US')
    expect(news).toMatchObject({ kind: 'upcoming', text: 'S3 from Dec 17' })
    expect(cardAction(watching({ episodes: [9, 10, 8] }), news)).toBeNull()
    // Episodes to watch are no news: its next step says so.
    expect(titleNews(watching({ progress: 'S2 E5' }), said({ nextEpisode: next }), TODAY)).toBeNull()
    expect(titleNews(watching({ episodes: [9, 10, 8] }), said({}), TODAY)).toBeNull()
    // Seen it all, and nothing announced: it can be completed.
    expect(titleNews(watching(), said({}), TODAY)).toBeNull()
    expect(cardAction(watching(), null)).toBe('complete')
  })

  it('knows the day of what is coming', () => {
    expect(titleNews(caughtUp(), said({ nextEpisode: { season: 3, episode: 1, date: '2027-01-17' } }), TODAY)).toMatchObject({ kind: 'upcoming', date: '2027-01-17' })
  })

  it('finds a completed title new again when a season comes out after it', () => {
    const list = parseWatchlist(`## Watching\n- Severance\n  progress: S2 E3\n  episodes: 9, 10\n  link: ${tmdb}`)
    const severance = list.entries[0]!
    changeStatus(list, severance, 'completed')
    expect(titleNews(severance, said({ episodes: [9, 10] }), TODAY)).toBeNull()
    // Later: TMDB lists a third season, which syncWithLookup brings in.
    syncWithLookup(severance, said({ episodes: [9, 10, 8] }))
    expect(titleNews(severance, said({ episodes: [9, 10, 8] }), TODAY)).toEqual({ kind: 'out', text: 'New episodes' })
    // … and the step it offers is the first of them, not watching it all again.
    expect(quickAction(severance)).toBe('episode')
    expect(quickActionLabel(severance, 'episode')).toBe('Watched S3 E1')
  })
})

describe('hasOwnEdits', () => {
  const file = '## Watching\n- Lost\n  progress: S1 E4\n  episodes: 25\n'

  it('tells what a person changed from what the lookup keeps', () => {
    expect(hasOwnEdits(file, file)).toBe(false)
    expect(hasOwnEdits(file, '## Watching\n- Lost\n  genres: Drama\n  progress: S1 E4\n  episodes: 25, 24\n  poster: https://example.com/p.jpg\n')).toBe(false)
    for (const changed of [
      file.replace('S1 E4', 'S1 E5'), file.replace('Watching', 'Dropped'), file + '  Great.\n', file + '- Dark\n', 'Ours.\n\n' + file, '', file.replace('Lost', 'Last'),
    ]) {
      expect(hasOwnEdits(file, changed), changed).toBe(true)
    }
  })
})

describe('mergeWatchlists', () => {
  // The titles of a merged file, each with its state and the details asked for.
  const merged = (base: string[], mine: string[], theirs: string[]) => {
    const file = (lines: string[]) => lines.join('\n') + '\n'
    const { text, conflicts } = mergeWatchlists(file(base), file(mine), file(theirs))
    const { entries, preamble } = parseWatchlist(text)
    const titles = Object.fromEntries(entries.map(({ title, status, progress, stopped, where, notes }) => [title, { status, progress, stopped, where, notes }]))
    expect(entries, 'no title twice').toHaveLength(Object.keys(titles).length)
    return { titles, conflicts, preamble, text }
  }

  it('keeps a title added elsewhere where the last one of its state was moved away here, and the other way round', () => {
    const base = ['## Watching', '- Severance (2022)', '', '## Completed', '- Dark']
    const moved = ['## Completed', '- Severance (2022)', '- Dark']
    const added = ['## Watching', '- The Bear', '- Severance (2022)', '', '## Completed', '- Dark']
    for (const result of [merged(base, moved, added), merged(base, added, moved)]) {
      expect(result.titles).toMatchObject({ 'The Bear': { status: 'watching' }, Severance: { status: 'completed' }, Dark: { status: 'completed' } })
      expect(result.conflicts).toBe(0)
    }
  })

  it('takes where a title is at as one thing: the local one, when both moved it on', () => {
    const base = ['## Watching', '- Lost', '  progress: S2 E5', '  episodes: 9, 10']
    const ticked = ['## Watching', '- Lost', '  progress: S2 E6', '  episodes: 9, 10']
    const completed = ['## Completed', '- Lost', '  progress: S2 E10', '  episodes: 9, 10', '  stopped: S2 E5']
    expect(merged(base, ticked, completed)).toMatchObject({ conflicts: 1, titles: { Lost: { status: 'watching', progress: 'S2 E6', stopped: '' } } })
    expect(merged(base, completed, ticked)).toMatchObject({ conflicts: 1, titles: { Lost: { status: 'completed', progress: 'S2 E10', stopped: 'S2 E5' } } })
  })

  it('keeps a note with its title, wherever that went', () => {
    const base = ['## Watching', '- Severance', '- Slow Horses', '', '## Want to watch', '- Dune', '- Heat']
    const noted = ['## Watching', '- Severance', '- Slow Horses', '  Gets good in season 2.', '', '## Want to watch', '- Dune', '  where: Cinema', '  Watch in IMAX.', '- Heat']
    const moved = ['## Watching', '- Severance', '', '## Want to watch', '- Heat', '', '## Dropped', '- Slow Horses', '- Dune']
    for (const result of [merged(base, noted, moved), merged(base, moved, noted)]) {
      expect(result.conflicts).toBe(0)
      expect(result.titles).toMatchObject({
        Severance: { notes: '' },
        'Slow Horses': { status: 'dropped', notes: 'Gets good in season 2.' },
        Dune: { status: 'dropped', where: 'Cinema', notes: 'Watch in IMAX.' },
      })
    }
  })

  it('keeps one value of a detail both set, and what each wrote into the note', () => {
    const base = ['## Watching', '- Lost', '  First.', '  Last.']
    const mine = ['## Watching', '- Lost', '  where: Apple TV+', '  First, mine.', '  Last.']
    const theirs = ['## Watching', '- Lost', '  where: Netflix', '  First.', '  Last.', '  More, theirs.']
    expect(merged(base, mine, theirs)).toMatchObject({ conflicts: 1, titles: { Lost: { where: 'Apple TV+', notes: 'First, mine.\nLast.\nMore, theirs.' } } })
  })

  it('removes what one side removed, unless the other edited it', () => {
    const base = ['## Watching', '- Lost', '  progress: S1 E4', '- Dark', '  progress: S1 E4']
    const removed = ['## Watching', '- Dark', '  progress: S1 E4']
    const ticked = ['## Watching', '- Lost', '  progress: S1 E5', '- Dark', '  progress: S1 E4']
    for (const [mine, theirs] of [[removed, base], [base, removed]] as const) {
      expect(Object.keys(merged(base, mine, theirs).titles)).toEqual(['Dark'])
    }
    // With something else changed on the other side.
    const otherTicked = ['## Watching', '- Lost', '  progress: S1 E4', '- Dark', '  progress: S1 E5']
    for (const [mine, theirs] of [[removed, otherTicked], [otherTicked, removed]] as const) {
      expect(merged(base, mine, theirs)).toMatchObject({ conflicts: 0, titles: { Dark: { progress: 'S1 E5' } } })
      expect(merged(base, mine, theirs).titles).not.toHaveProperty('Lost')
    }
    for (const [mine, theirs] of [[removed, ticked], [ticked, removed]] as const) {
      expect(merged(base, mine, theirs)).toMatchObject({ conflicts: 1, titles: { Lost: { progress: 'S1 E5' } } })
    }
  })

  it('knows a title of TMDB’s by its id, and two by one name apart', () => {
    const link = '  link: https://www.themoviedb.org/tv/1398'
    const base = ['## Watching', '- The Sopranos', link]
    const { titles, text } = merged(base, ['## Watching', '- Sopranos', link], ['## Completed', '- The Sopranos', link])
    expect(titles).toMatchObject({ Sopranos: { status: 'completed' } })
    expect(text.match(/Sopranos/g)).toHaveLength(1)

    const twins = '## Watching\n- Dune\n- Dune\n'
    expect(mergeWatchlists(twins, twins + '\n## Dropped\n- Heat\n', twins + '\n## Dropped\n- Dark\n').text.match(/- Dune/g)).toHaveLength(2)
  })

  it('takes what the lookup brought in on either side, without calling it a conflict', () => {
    const base = '## Watching\n- Lost\n  progress: S1 E4\n'
    const mine = '## Watching\n- Lost\n  progress: S1 E4\n  episodes: 25\n'
    const theirs = '## Watching\n- Lost\n  progress: S1 E5\n  episodes: 25, 24\n'
    const result = mergeWatchlists(base, mine, theirs)
    expect(result.conflicts).toBe(0)
    expect(result.text).toContain('progress: S1 E5')
  })

  it('merges the text before the first state', () => {
    expect(merged(['Ours.', '', '## Watching', '- Lost'], ['Ours, mine.', '', '## Watching', '- Lost'], ['Ours.', '', '## Watching', '- Lost', '- Dark']))
      .toMatchObject({ preamble: 'Ours, mine.', titles: { Dark: {} } })
  })

  it('gives back the one that changed when only one did', () => {
    expect(mergeWatchlists('a', 'a', 'b')).toEqual({ text: 'b', conflicts: 0 })
    expect(mergeWatchlists('a', 'b', 'a')).toEqual({ text: 'b', conflicts: 0 })
    expect(mergeWatchlists('a', 'b', 'b')).toEqual({ text: 'b', conflicts: 0 })
  })
})
