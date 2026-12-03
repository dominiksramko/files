import type { LocationQuery } from 'vue-router'
import type { TitleDetails, TitleMatch } from '@/types'
import type { IconName } from '@/utils/icons'
import { todayIso } from '@/utils/dates'
import { collectLabels, hasLabel } from '@/utils/labels'
import { adoptIds, mergeText, type MergeResult } from '@/utils/merge'
import { queryString, withKeys } from '@/utils/query'
import { normalizeLineBreaks, singleLine } from '@/utils/text'

// .watchlist files are plain text, so they stay readable and editable by hand:
//
//   ## Watching
//   - Severance (2022)
//     genres: Drama, Mystery
//     where: Apple TV+
//     progress: S2 E5
//     episodes: 9, 10
//     pinned: yes
//     link: https://www.themoviedb.org/tv/95396
//     poster: https://image.tmdb.org/t/p/w342/poster.jpg
//     backdrop: https://image.tmdb.org/t/p/w780/wide.jpg
//     Anything else indented is a note.
//
// "## " starts a state (Watching, Want to watch, Completed, ...; other common
// wordings are understood too) and an unindented "- " starts a title, with its
// year in brackets. Indented "key: value" lines are its details:
//
//   genres    what kind of thing it is, by name, for filtering the list
//   where     the service it's watched on
//   progress  the last episode seen: "S2 E5", or "E137" for shows counted
//             straight through ("S1 E0" / "E0": none yet). A title without
//             this line counts nothing (a movie).
//   episodes  how many episodes each season has, in order
//   pinned    yes: shown before the others
//   stopped   where it was at when it was completed before its end: where to
//             go on when it's picked up again
//   link      its page on TMDB: what ties it to the lookup, which then keeps its
//             genres, episodes, poster and backdrop as TMDB has them
//             (syncWithLookup). Any other address is kept, but used for nothing.
//   poster    address of its cover image (tall)
//   backdrop  address of a wide picture of it, shown across the top of its details
//
// Details end at the first blank line: whatever is indented after it belongs to
// the note, also when it looks like a detail ("Where: ...").
//
// Words in a hand-edited file are kept: text before the first state or title is
// a preamble, a stray line becomes a title, a detail that isn't valid goes into
// the note. Titles under a heading that isn't a known state are listed under
// "Want to watch", and the heading's words go into their notes.

// ── States ───────────────────────────────────────────────────────────────────
export type WatchStatus = 'watching' | 'waiting' | 'planned' | 'completed' | 'dropped'

interface StatusDefinition {
  status: WatchStatus
  label: string // its name, and its heading in the file
  short: string // its name where there's little room (a tab on a phone, half a phone's width)
  icon: IconName
  aliases: string[] // other headings read as this state
}

// In the order their tabs are shown and they are written.
export const WATCH_STATUSES: readonly StatusDefinition[] = [
  { status: 'watching',  label: 'Watching',                 short: 'Watching',  icon: 'playCircle',  aliases: ['rewatching', 'currently watching', 'in progress'] },
  { status: 'waiting',   label: 'Waiting for new episodes', short: 'Waiting',   icon: 'clock',       aliases: ['waiting', 'caught up', 'up to date'] },
  { status: 'planned',   label: 'Want to watch',            short: 'To watch',  icon: 'bookmark',    aliases: ['plan to watch', 'planned', 'to watch', 'up next', 'watchlist'] },
  { status: 'completed', label: 'Completed',                short: 'Completed', icon: 'checkCircle', aliases: ['finished', 'watched', 'done'] },
  { status: 'dropped',   label: 'Dropped',                  short: 'Dropped',   icon: 'xCircle',     aliases: ['abandoned'] },
]

// Where a title goes when nothing says otherwise.
const DEFAULT_STATUS: WatchStatus = 'planned'

export function statusDefinition(status: WatchStatus): StatusDefinition {
  return WATCH_STATUSES.find((definition) => definition.status === status)!
}

export function statusLabel(status: WatchStatus): string {
  return statusDefinition(status).label
}

// "Up-Next:" and "up next" are the same heading.
function normalizeName(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

// The state a heading names, and its words when they say more than that (or
// name none): "Sci-fi", "Watching (2026)".
function readHeading(heading: string): { status: WatchStatus; words: string } {
  const stateCalled = (text: string) => {
    const name = normalizeName(text)
    return WATCH_STATUSES.find((definition) => normalizeName(definition.label) === name || definition.aliases.includes(name))?.status
  }
  const status = stateCalled(heading)
  if (status) return { status, words: '' }
  return { status: stateCalled(heading.replace(/\([^()]*\)\s*$/, '')) ?? DEFAULT_STATUS, words: heading.trim() }
}

// ── Tabs ─────────────────────────────────────────────────────────────────────
// The viewer shows one state at a time, each on its own tab. The open one is
// kept in the URL (?watch_tab=), so a reload shows it again; the default tab
// leaves the key out.
export const DEFAULT_TAB: WatchStatus = 'watching'
const TAB_QUERY_KEY = 'watch_tab'

export function watchTabFrom(query: LocationQuery): WatchStatus {
  const value = queryString(query[TAB_QUERY_KEY])
  return WATCH_STATUSES.find((definition) => definition.status === value)?.status ?? DEFAULT_TAB
}

// query with the tab set; null (no watchlist is open) and the default tab drop the key.
export function withWatchTab(query: LocationQuery, tab: WatchStatus | null): LocationQuery {
  return withKeys(query, [TAB_QUERY_KEY], {
    [TAB_QUERY_KEY]: tab === null || tab === DEFAULT_TAB ? undefined : tab,
  })
}

// next with the tab that current has open, as long as both show the same file
// in the preview: the tab belongs to that file, and moving to another one (or
// closing the preview) starts from the default again.
export function keepWatchTab(next: LocationQuery, current: LocationQuery): LocationQuery {
  const previewed = queryString(next.preview)
  const sameFile = previewed !== undefined && previewed === queryString(current.preview)
  return withWatchTab(next, sameFile ? watchTabFrom(current) : null)
}

// ── Model ────────────────────────────────────────────────────────────────────
export interface WatchlistEntry {
  id: number
  status: WatchStatus
  title: string
  year: string // '' when not given
  genres: string[]
  where: string // the service it's watched on
  progress: string // the last episode seen: "S2 E5", "E137", or '' for a title that counts nothing
  episodes: number[] // episodes per season, in order; empty when not known
  pinned: boolean // shown before the others of its state
  stopped: string // a completed title's progress before that, when it wasn't at its end; '' otherwise
  link: string // a page about the title
  poster: string // address of its cover image
  backdrop: string // address of a wide picture of it
  notes: string
}

export interface Watchlist {
  preamble: string
  entries: WatchlistEntry[] // in the file's order within each state; shown by inShownOrder
}

// Ids only tell entries apart while the file is open; they're never written to it.
let nextId = 1

export function makeEntry(title: string, status: WatchStatus = DEFAULT_STATUS): WatchlistEntry {
  return {
    id: nextId++,
    status,
    ...parseTitleLine(title),
    genres: [],
    where: '',
    progress: '',
    episodes: [],
    pinned: false,
    stopped: '',
    link: '',
    poster: '',
    backdrop: '',
    notes: '',
  }
}

// A title found by the search, as a new entry. What the search doesn't say — its
// genres, its episodes — comes with the lookup's details (syncWithLookup).
export function entryFromMatch(match: TitleMatch, status: WatchStatus = DEFAULT_STATUS): WatchlistEntry {
  return {
    // Through the file's own form: called here what it's called when read again.
    ...makeEntry(titleWithYear(match), status),
    link: `https://www.themoviedb.org/${match.media}/${match.id}`,
    poster: webAddress(match.poster),
    backdrop: webAddress(match.backdrop),
  }
}

// Brings what the lookup keeps for a title — its genres, its episode counts
// and its two pictures — in line with what the lookup has now, and says
// whether anything changed. A picture the lookup no longer has is dropped;
// genres and episode counts are only ever replaced by some, never by none.
// A series that counts nothing yet starts to: by season, or straight through
// when it has just one (a movie counts nothing). Put aside as seen, it is at
// the end of what has aired; otherwise nothing of it has been seen. One that
// was counted straight through for having one season counts by season once
// there is a second. Only what could be written to the file and read back is taken.
export function syncWithLookup(entry: WatchlistEntry, details: TitleDetails, today = todayIso()): boolean {
  const genres = cleanGenres(details.genres)
  const episodes = details.episodes.filter(isEpisodeCount)
  const poster = isWebAddress(details.poster) ? details.poster : ''
  const backdrop = isWebAddress(details.backdrop) ? details.backdrop : ''
  const genresChanged = genres.length > 0 && formatGenres(genres) !== formatGenres(entry.genres)
  const episodesChanged = episodes.length > 0 && formatEpisodeCounts(episodes) !== formatEpisodeCounts(entry.episodes)
  const startsCounting = details.media === 'tv' && countingOf(entry) === 'none'
  const changed = genresChanged || episodesChanged || startsCounting || poster !== entry.poster || backdrop !== entry.backdrop
  if (genresChanged) entry.genres = genres
  if (episodesChanged) {
    const hadOneSeason = entry.episodes.length === 1
    entry.progress = movedToCounts(entry.progress, entry.episodes, episodes)
    entry.stopped = movedToCounts(entry.stopped, entry.episodes, episodes)
    entry.episodes = episodes
    if (hadOneSeason && episodes.length > 1 && countingOf(entry) === 'episodes') setCounting(entry, 'seasons')
    forgetPassedStop(entry)
  }
  if (startsCounting) {
    entry.progress = entry.episodes.length === 1 ? 'E0' : 'S1 E0'
    if (entry.status === 'completed' || entry.status === 'waiting') entry.progress = endOfCount(entry, firstUnaired(details, today)) ?? entry.progress
  }
  entry.poster = poster
  entry.backdrop = backdrop
  return changed
}

// ── Genres ───────────────────────────────────────────────────────────────────
// Names as they can stand in the file's comma-separated line: on one line,
// without commas, each once whatever its case.
export function cleanGenres(names: string[]): string[] {
  const unique = new Map<string, string>()
  for (const name of names) {
    const genre = singleLine(name.replace(/,/g, ' ')).replace(/\s+/g, ' ')
    if (genre && !unique.has(genre.toLowerCase())) unique.set(genre.toLowerCase(), genre)
  }
  return [...unique.values()]
}

// "Drama, Sci-Fi & Fantasy" → the genres.
export function parseGenres(text: string): string[] {
  return cleanGenres(text.split(','))
}

function formatGenres(genres: string[]): string {
  return genres.join(', ')
}

export function hasGenre(entry: WatchlistEntry, genre: string): boolean {
  return hasLabel(entry.genres, genre)
}

// ── Progress ─────────────────────────────────────────────────────────────────
// A title counts what's been seen in one of three fixed ways, and its progress
// line alone says which:
//
//   seasons   "S2 E5"  season 2, episode 5 was the last one seen
//   episodes  "E137"   straight through, whatever the seasons
//   none      no progress line: nothing to count (a movie)
//
// "S1 E0" / "E0" mean nothing has been seen yet; "S3 E0" is the start of
// season 3. Progress is never free text, so there is always exactly one thing
// to step on. It changes by watching the next episode (nextProgress) or by
// setting the season or the episode by hand (setSeason / setEpisode).
export type Counting = 'seasons' | 'episodes' | 'none'

export const COUNTINGS: readonly { counting: Counting; label: string }[] = [
  { counting: 'seasons',  label: 'Seasons' },
  { counting: 'episodes', label: 'Episodes' },
  { counting: 'none',     label: 'Nothing' },
]

export type Progress =
  | { kind: 'none' }
  | { kind: 'seasonal'; season: number; episode: number }
  | { kind: 'absolute'; episode: number }

export const MAX_SEASON = 9999
export const MAX_EPISODE = 99999

// "S2 E5", "Season 2 Episode 5", "Series 3, Ep. 2" (British), "S2019 E12"
// (seasons named by year).
const SEASONAL_RE = /^s(?:eason|eries)?\s*(\d{1,4})[\s,.·-]*e(?:p(?:isode)?)?\.?\s*(\d{1,5})$/i
const CROSS_RE = /^(\d{1,3})x(\d{1,5})$/i // 2x05
const ABSOLUTE_RE = /^(?:e(?:p(?:isode)?)?\.?\s*)?(\d{1,5})$/i

// Reads a progress as it may be written by hand; anything that isn't one of
// the two counts (or is empty) is no progress.
export function parseProgress(text: string): Progress {
  const typed = text.trim()
  const seasonal = SEASONAL_RE.exec(typed) ?? CROSS_RE.exec(typed)
  if (seasonal && Number(seasonal[1]) >= 1) {
    return { kind: 'seasonal', season: Number(seasonal[1]), episode: Number(seasonal[2]) }
  }
  const absolute = ABSOLUTE_RE.exec(typed)
  return absolute ? { kind: 'absolute', episode: Number(absolute[1]) } : { kind: 'none' }
}

// The one way a progress is written to the file and shown.
function formatProgress(progress: Progress): string {
  switch (progress.kind) {
    case 'seasonal': return `S${progress.season} E${progress.episode}`
    case 'absolute': return `E${progress.episode}`
    case 'none': return ''
  }
}

export function countingOf(entry: WatchlistEntry): Counting {
  const kind = parseProgress(entry.progress).kind
  return kind === 'seasonal' ? 'seasons' : kind === 'absolute' ? 'episodes' : 'none'
}

function isEpisodeCount(count: number): boolean {
  return Number.isInteger(count) && count >= 1 && count <= MAX_EPISODE
}

const sum = (counts: number[]) => counts.reduce((total, count) => total + count, 0)

export function totalEpisodes(entry: WatchlistEntry): number {
  return sum(entry.episodes)
}

// How many episodes the seasons before `season` have, as far as they're known.
function episodesBefore(entry: WatchlistEntry, season: number): number {
  return sum(entry.episodes.slice(0, season - 1))
}

// The episode that many into the show, by season: the 14th of 9, 10 is S2 E5.
// With the seasons' lengths used up (or not known) it counts on in the last one.
function seasonalAt(episodesSeen: number, counts: number[]): string {
  let season = 1
  let episode = episodesSeen
  while (season <= counts.length && episode > counts[season - 1]!) {
    episode -= counts[season - 1]!
    season++
  }
  return formatProgress({ kind: 'seasonal', season, episode: clamp(episode, 0, MAX_EPISODE) })
}

// A progress after the lookup changed how many episodes the seasons have. Where
// the season was shortened or split under it, it is moved to the episode that
// is as far into the show (or to its new end); otherwise it stays.
function movedToCounts(text: string, before: number[], after: number[]): string {
  const progress = parseProgress(text)
  if (progress.kind === 'absolute') {
    return progress.episode <= sum(before) && progress.episode > sum(after) ? formatProgress({ kind: 'absolute', episode: sum(after) }) : text
  }
  if (progress.kind === 'none') return text
  const wasWithin = progress.episode <= (before[progress.season - 1] ?? -1)
  if (!wasWithin || progress.episode <= (after[progress.season - 1] ?? -1)) return text
  return seasonalAt(Math.min(sum(before.slice(0, progress.season - 1)) + progress.episode, sum(after)), after)
}

// "9, 10" → [9, 10]; null when the text isn't a list of episode counts.
export function parseEpisodeCounts(text: string): number[] | null {
  const parts = text.split(/[\s,;]+/).filter(Boolean)
  const counts = parts.map(Number)
  return parts.every((part) => /^\d+$/.test(part)) && counts.every(isEpisodeCount) ? counts : null
}

function formatEpisodeCounts(counts: number[]): string {
  return counts.join(', ')
}

// Sets how many episodes a season has, as typed for a title that isn't looked
// up: one of the seasons there are, or the one after the last. null removes the
// last one; in the middle there can be no gap, so there it changes nothing.
export function setSeasonLength(entry: WatchlistEntry, season: number, length: number | null) {
  const seasons = entry.episodes.length
  if (length === null) {
    if (season === seasons) setCounts(entry, entry.episodes.slice(0, -1))
  } else if (isEpisodeCount(length) && season >= 1 && season <= seasons + 1) {
    setCounts(entry, [...entry.episodes.slice(0, season - 1), length, ...entry.episodes.slice(season)])
  }
}

// Sets how many episodes there are in all, for a title counted straight
// through; null when that isn't known.
export function setEpisodesInAll(entry: WatchlistEntry, count: number | null) {
  if (count === null) setCounts(entry, [])
  else if (isEpisodeCount(count)) setCounts(entry, [count])
}

// A completed title was seen to its end, wherever that turns out to be: it
// stays there when its length is typed in, or changed.
function setCounts(entry: WatchlistEntry, counts: number[]) {
  const isAtEnd = entry.status === 'completed' && (isNotStarted(entry) || isFullyWatched(entry))
  entry.episodes = counts
  if (isAtEnd) entry.progress = endOfCount(entry) ?? entry.progress
  forgetPassedStop(entry)
}

// Where a completed title stopped is kept only while that is before its end.
function forgetPassedStop(entry: WatchlistEntry) {
  if (entry.stopped && episodesSeen(entry, entry.stopped) >= episodesSeen(entry, entry.progress)) entry.stopped = ''
}

// The progress of a title nothing has been seen of yet, counted the way it is now.
function startOfCount(entry: WatchlistEntry): string {
  const counting = countingOf(entry)
  if (counting === 'none') return ''
  return formatProgress(counting === 'seasons' ? { kind: 'seasonal', season: 1, episode: 0 } : { kind: 'absolute', episode: 0 })
}

// The first episode of a title nobody can have seen, as far as that's known.
export type Airing = NonNullable<TitleDetails['nextEpisode']>

// TMDB's next episode to air — or, once its day has come, the one after it: what
// is listed behind it isn't out with it.
export function firstUnaired(details: TitleDetails, today: string): Airing | null {
  const next = details.nextEpisode
  if (!next || next.date > today) return next
  const isLastOfSeason = next.episode === details.episodes[next.season - 1]
  return { ...next, ...(isLastOfSeason ? { season: next.season + 1, episode: 1 } : { episode: next.episode + 1 }) }
}

// The progress of a title all of which has been seen; null when it counts
// nothing, or its episode counts aren't known. nextToAir: the first episode
// that isn't out, where that's known — the counts may take in more, as an
// announced season is listed before it airs.
function endOfCount(entry: WatchlistEntry, nextToAir: Airing | null = null): string | null {
  const counting = countingOf(entry)
  if (entry.episodes.length === 0 || counting === 'none') return null
  const aired = nextToAir && nextToAir.season <= entry.episodes.length
    ? Math.min(episodesBefore(entry, nextToAir.season) + nextToAir.episode - 1, totalEpisodes(entry))
    : totalEpisodes(entry)
  return counting === 'seasons' ? seasonalAt(aired, entry.episodes) : formatProgress({ kind: 'absolute', episode: aired })
}

// How many episodes have been seen at that point.
function episodesSeen(entry: WatchlistEntry, progressText: string): number {
  const progress = parseProgress(progressText)
  if (progress.kind === 'none') return 0
  return progress.kind === 'seasonal' ? episodesBefore(entry, progress.season) + progress.episode : progress.episode
}

// Whether its episode counts say that more has aired than was seen at that
// point. False while the counts aren't known: then nobody can tell.
function isBehind(entry: WatchlistEntry, progressText: string, nextToAir: Airing | null): boolean {
  const end = endOfCount(entry, nextToAir)
  return end !== null && episodesSeen(entry, progressText) < episodesSeen(entry, end)
}

// Where a completed title can be picked up again: where it stopped, when it
// was completed before its end; the last episode seen, when more has come out
// since, or when nobody knows where it ends (its counts aren't known, or it is
// already past them). '' when there is nothing to pick up: it was seen to the
// end, or none of it, or it counts nothing.
export function resumePoint(entry: WatchlistEntry, nextToAir: Airing | null = null): string {
  const point = entry.stopped && !isStart(entry.stopped) ? entry.stopped : entry.progress
  if (entry.status !== 'completed' || countingOf(entry) === 'none' || isStart(point)) return ''
  const endIsUnknown = entry.episodes.length === 0 || episodesSeen(entry, point) > totalEpisodes(entry)
  return endIsUnknown || isBehind(entry, point, nextToAir) ? point : ''
}

// Whether moving a title to a state needs an answer first: from where a
// completed one is to be watched, when it can be picked up.
export function asksWhereToStart(entry: WatchlistEntry, status: WatchStatus, nextToAir: Airing | null = null): boolean {
  return status === 'watching' && resumePoint(entry, nextToAir) !== ''
}

// Whether nothing has been seen yet of a title that has episodes to count.
export function isNotStarted(entry: WatchlistEntry): boolean {
  return isStart(entry.progress)
}

function isStart(progressText: string): boolean {
  const progress = parseProgress(progressText)
  return (progress.kind === 'seasonal' && progress.season === 1 && progress.episode === 0)
    || (progress.kind === 'absolute' && progress.episode === 0)
}

// Changes the way a title counts, carrying over what's been seen: "S2 E5" of a
// show with 9 episodes in season 1 is "E14" straight through, and back. With
// the lengths of the seasons unknown, the episode number is all there is to
// go by. Counting nothing drops the progress.
export function setCounting(entry: WatchlistEntry, counting: Counting) {
  if (counting === countingOf(entry)) return
  const counted = (text: string) => {
    if (counting === 'none') return ''
    const seen = clamp(episodesSeen(entry, text), 0, MAX_EPISODE)
    return counting === 'episodes' ? formatProgress({ kind: 'absolute', episode: seen }) : seasonalAt(seen, entry.episodes)
  }
  entry.stopped = entry.stopped && counted(entry.stopped)
  entry.progress = counted(entry.progress)
  if (entry.status === 'completed' && isNotStarted(entry)) entry.progress = endOfCount(entry) ?? entry.progress
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.trunc(value)))
}

// Puts a title counted by season at the start of a season ("S2 E0": none of
// season 2 seen yet) — the way to go back to an earlier season, or to skip
// ahead. Does nothing for other titles, or when it's the season it is in.
export function setSeason(entry: WatchlistEntry, season: number) {
  const progress = parseProgress(entry.progress)
  if (progress.kind !== 'seasonal' || !Number.isFinite(season)) return
  const target = clamp(season, 1, MAX_SEASON)
  if (target === progress.season) return
  entry.progress = formatProgress({ kind: 'seasonal', season: target, episode: 0 })
  entry.stopped = '' // it's wherever it was put now
}

// Sets the last episode seen (in the season it is in, or straight through).
// Does nothing for a title that counts nothing.
export function setEpisode(entry: WatchlistEntry, episode: number) {
  const progress = parseProgress(entry.progress)
  if (progress.kind === 'none' || !Number.isFinite(episode)) return
  entry.progress = formatProgress({ ...progress, episode: clamp(episode, 0, MAX_EPISODE) })
  entry.stopped = ''
}

// Whether the progress is exactly the last known episode. False while the
// counts aren't known — and when the progress is already past them: then the
// counts are out of date (a new season) or count differently (seasons named by
// year), and say nothing about where the show ends.
export function isFullyWatched(entry: WatchlistEntry): boolean {
  const progress = parseProgress(entry.progress)
  const seasons = entry.episodes.length
  if (seasons === 0) return false
  if (progress.kind === 'seasonal') {
    return progress.season === seasons && progress.episode === entry.episodes[seasons - 1]
  }
  return progress.kind === 'absolute' && progress.episode === totalEpisodes(entry)
}

// The progress after watching one more episode; null when there is none to
// watch: the title counts nothing, or the last known episode (or the largest
// number there is) has been seen.
// A season rolls over into the next exactly at its known last episode.
export function nextProgress(entry: WatchlistEntry): string | null {
  const progress = parseProgress(entry.progress)
  if (progress.kind === 'none' || isFullyWatched(entry) || progress.episode >= MAX_EPISODE) return null
  if (progress.kind === 'absolute') return formatProgress({ kind: 'absolute', episode: progress.episode + 1 })
  if (progress.episode === entry.episodes[progress.season - 1]) {
    return formatProgress({ kind: 'seasonal', season: progress.season + 1, episode: 1 })
  }
  return formatProgress({ kind: 'seasonal', season: progress.season, episode: progress.episode + 1 })
}

// What a card shows: the progress ('' when nothing has been seen, or nothing is
// counted), "of 10" where the length of the season (or of the whole show, when
// counted straight through) is known, and how much of the show that is (0–1;
// null when it can't be told).
export function progressSummary(entry: WatchlistEntry): { text: string; outOf: string; fraction: number | null } {
  const progress = parseProgress(entry.progress)
  const total = totalEpisodes(entry)
  const text = isNotStarted(entry) ? '' : formatProgress(progress)
  if (progress.kind === 'seasonal') {
    const seasonLength = entry.episodes[progress.season - 1]
    return {
      text,
      outOf: seasonLength === undefined || text === '' ? '' : `of ${seasonLength}`,
      fraction: seasonLength === undefined ? null : Math.min(1, (episodesBefore(entry, progress.season) + progress.episode) / total),
    }
  }
  if (progress.kind === 'absolute' && total > 0) {
    return { text, outOf: text === '' ? '' : `of ${total}`, fraction: Math.min(1, progress.episode / total) }
  }
  return { text, outOf: '', fraction: null }
}

// The same in words, for where there is room: "Season 2 · Episode 5" and
// "of 10". text is '' for a title that counts nothing.
export function progressWords(entry: WatchlistEntry): { text: string; outOf: string } {
  const progress = parseProgress(entry.progress)
  if (progress.kind === 'none') return { text: '', outOf: '' }
  if (isNotStarted(entry)) return { text: 'Not started', outOf: '' }
  if (progress.kind === 'absolute') {
    const total = totalEpisodes(entry)
    return { text: `Episode ${progress.episode}`, outOf: total > 0 ? `of ${total}` : '' }
  }
  // "S3 E0": at the start of season 3.
  if (progress.episode === 0) return { text: `Season ${progress.season} · nothing seen yet`, outOf: '' }
  const seasonLength = entry.episodes[progress.season - 1]
  return {
    text: `Season ${progress.season} · Episode ${progress.episode}`,
    outOf: seasonLength === undefined ? '' : `of ${seasonLength}`,
  }
}

// ── What's new ───────────────────────────────────────────────────────────────
// A title that is being watched, waits for new episodes or is completed may
// get more to watch: a new season, the next episode of a running one. The
// lookup knows (its episode counts, and the next episode to air with its day),
// so such titles are asked about and what's new is said on them.

// Whether a title is one to ask about: in one of those states, counting
// episodes (a movie gets no more), and one of TMDB's.
export function awaitsNews(entry: WatchlistEntry): boolean {
  return (entry.status === 'watching' || entry.status === 'waiting' || entry.status === 'completed')
    && countingOf(entry) !== 'none'
    && tmdbReference(entry.link) !== null
}

// Whether a title is asked about when its list is opened: one that may have
// news, and any title of TMDB's that has no genres yet (its link was added by
// hand, and it gets them this once).
export function needsLookup(entry: WatchlistEntry): boolean {
  return awaitsNews(entry) || (entry.genres.length === 0 && tmdbReference(entry.link) !== null)
}

// 'out': episodes it hasn't seen have aired. 'upcoming': the next one has a day.
export type TitleNews =
  | { kind: 'out'; text: string }
  | { kind: 'upcoming'; text: string; date: string } // YYYY-MM-DD

export const NEWS_COLORS: Record<TitleNews['kind'], string> = { out: 'text-emerald-300', upcoming: 'text-sky-300' }

// The one order titles are shown in: those with news first (what can be watched,
// then what has a day, soonest first), then the pinned ones, then the rest —
// each from A to Z. The order they have in the file is no matter. placeOf says
// what counts for a title: its news (null where they shouldn't) and its pin.
export interface ShownPlace {
  news: TitleNews | null
  pinned: boolean
}

export function inShownOrder(entries: WatchlistEntry[], placeOf: (entry: WatchlistEntry) => ShownPlace): WatchlistEntry[] {
  const rankOf = (entry: WatchlistEntry) => {
    const { news, pinned } = placeOf(entry)
    if (news) return news.kind === 'out' ? '1' : `2 ${news.date}`
    return pinned ? '3' : '4'
  }
  return entries
    .map((entry) => ({ entry, rank: rankOf(entry) }))
    .sort((first, second) =>
      (first.rank < second.rank ? -1 : first.rank > second.rank ? 1 : 0)
      || titleCollator.compare(sortName(first.entry.title), sortName(second.entry.title))
      || titleCollator.compare(first.entry.title, second.entry.title)
      || first.entry.year.localeCompare(second.entry.year))
    .map(({ entry }) => entry)
}

// What a title is sorted by: "The Daily Show" is found under D, as in any film
// library. Only English articles: "Die Hard" starts with none.
function sortName(title: string): string {
  return title.trim().replace(/^(?:the|an?)\s+(?=\S)/i, '')
}

// Whatever the case and the accents, and "Part 2" before "Part 10".
const titleCollator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

// "Jan 17", with the year when it isn't this one.
function formatAirDate(date: string, today: string, locale?: string): string {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(year!, month! - 1, day!).toLocaleDateString(locale, {
    month: 'short',
    day: 'numeric',
    year: date.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
  })
}

// The episode after the last one seen, as the lookup would number it: past its
// season's known end (more were counted than there are) it is the next season's first.
function firstUnseen(entry: WatchlistEntry, next: Progress): Progress {
  if (next.kind !== 'seasonal' || next.episode <= (entry.episodes[next.season - 1] ?? Infinity)) return next
  return { kind: 'seasonal', season: next.season + 1, episode: 1 }
}

// Where a progress stands to an episode: below 0 before it, 0 at it, above 0
// after it; null when the counts don't tell.
function compareToEpisode(entry: WatchlistEntry, progress: Progress, episode: Airing): number | null {
  if (progress.kind === 'seasonal') return progress.season - episode.season || progress.episode - episode.episode
  if (progress.kind === 'none' || entry.episodes.length < episode.season - 1) return null
  return progress.episode - (episodesBefore(entry, episode.season) + episode.episode)
}

// What's new for a title, given what the lookup says of it now (its episode
// counts are taken as already brought up to date: syncWithLookup) and today's
// date (YYYY-MM-DD). null when there's nothing to say — always so for a title
// that isn't one to ask about. That there are episodes to watch is no news for
// one that is being watched (its next step says so), only that it has to wait.
export function titleNews(entry: WatchlistEntry, details: TitleDetails, today: string, locale?: string): TitleNews | null {
  if (!awaitsNews(entry)) return null
  const out: TitleNews | null = entry.status === 'watching' ? null : { kind: 'out', text: 'New episodes' }
  const airing = details.nextEpisode
  // Nothing more is scheduled: what is listed and unseen is out.
  if (!airing) return isBehind(entry, entry.progress, null) ? out : null

  const unaired = firstUnaired(details, today)!
  const afterSeen = nextProgress(entry)
  if (afterSeen !== null) {
    const position = compareToEpisode(entry, firstUnseen(entry, parseProgress(afterSeen)), unaired)
    if (position === null) return null
    if (position < 0) return out
    // Ahead of TMDB (it was seen early somewhere): it isn't held back.
    if (position > 0) return null
  }
  // Caught up with what has aired.
  if (airing.date <= today) return afterSeen === null ? null : { kind: 'upcoming', date: airing.date, text: 'No new episode yet' }
  const day = formatAirDate(airing.date, today, locale)
  return {
    kind: 'upcoming',
    date: airing.date,
    text: airing.episode === 1 && countingOf(entry) === 'seasons' ? `S${airing.season} from ${day}` : `Next episode ${day}`,
  }
}

// The one-click step a title offers: watch the next episode, or — when there is
// none: it counts nothing (a movie), or its last known episode has been seen —
// mark it completed; a completed title is started again, unless more of it
// has aired since (a new season, not one that is only listed): then its next
// episode is the step. It goes by how the title counts, never by its genres.
export type QuickAction = 'episode' | 'complete' | 'rewatch'

export function quickAction(entry: WatchlistEntry, nextToAir: Airing | null = null): QuickAction {
  if (entry.status === 'completed') return isBehind(entry, entry.progress, nextToAir) ? 'episode' : 'rewatch'
  return nextProgress(entry) === null ? 'complete' : 'episode'
}

// What a quick step is called on a button: "Watched S2 E6" names the episode it marks.
export function quickActionLabel(entry: WatchlistEntry, action: QuickAction): string {
  switch (action) {
    case 'episode': return `Watched ${nextProgress(entry) ?? 'the next episode'}`
    case 'complete': return 'Completed'
    case 'rewatch': return 'Watch again'
  }
}

// The step a card offers: the quick action, where there is something to watch
// now. None on a title that is put aside as seen — completed, or waiting with
// no episode left —, or whose next episode hasn't aired yet: its details have
// the rest (watching it again, completing it).
export function cardAction(entry: WatchlistEntry, news: TitleNews | null): 'episode' | 'complete' | null {
  const action = quickAction(entry)
  if (action === 'rewatch' || news?.kind === 'upcoming') return null
  return action === 'complete' && entry.status === 'waiting' ? null : action
}

// What that step is called on a small button that already has an icon: "E6",
// with its season only where a new one starts ("S3 E1") — the season it is in
// is said beside it. With no next episode a movie is seen, a series done.
export function nextStepShortLabel(entry: WatchlistEntry): string {
  const next = nextProgress(entry)
  if (next === null) return countingOf(entry) === 'none' ? 'Seen' : 'Done'
  const current = parseProgress(entry.progress)
  const upcoming = parseProgress(next)
  const staysInSeason = upcoming.kind === 'seasonal' && current.kind === 'seasonal' && upcoming.season === current.season
  return staysInSeason ? `E${upcoming.episode}` : next
}

// ── What can be done with a title ────────────────────────────────────────────
// The rarely needed things, as the menu of its details and the one of its card
// both list them. What a title of TMDB's is called is TMDB's to say, and
// whether it counts: lookedUp ones can't be renamed, and their progress can be
// set when they have any (a movie has none).
export type TitleAction = 'pin' | 'name' | 'progress' | 'remove'

interface TitleActionDefinition {
  action: TitleAction
  label: string
  icon: IconName
  danger?: boolean // set apart from the others
}

export function titleActions(entry: WatchlistEntry, lookedUp: boolean): TitleActionDefinition[] {
  const actions: (TitleActionDefinition & { offered: boolean })[] = [
    { action: 'pin', label: entry.pinned ? 'Unpin' : 'Pin to the top', icon: 'pin', offered: true },
    { action: 'name', label: 'Rename', icon: 'pencil', offered: !lookedUp },
    { action: 'progress', label: 'Change progress', icon: 'listChecks', offered: !lookedUp || countingOf(entry) !== 'none' },
    { action: 'remove', label: 'Remove from list', icon: 'trash', danger: true, offered: true },
  ]
  return actions.filter(({ offered }) => offered).map(({ offered: _offered, ...definition }) => definition)
}

// ── Changing the list ────────────────────────────────────────────────────────
export function entriesWithStatus(list: Watchlist, status: WatchStatus): WatchlistEntry[] {
  return list.entries.filter((entry) => entry.status === status)
}

// New and moved entries go to the top of their state in the file.
export function addEntry(list: Watchlist, entry: WatchlistEntry) {
  list.entries = [entry, ...list.entries.filter((other) => other.id !== entry.id)]
}

export function removeEntry(list: Watchlist, entry: WatchlistEntry) {
  list.entries = list.entries.filter((other) => other.id !== entry.id)
}

// Moves a title to another state. A pin is for a title still to be watched:
// it's gone once it's completed or dropped.
//
// Watching a completed title again goes on from its resumePoint(), or starts
// from the beginning — when there is none, or that is what was asked for
// (from: 'start'). Moved to any other state it is back where it stopped: it
// wasn't completed after all.
export function changeStatus(
  list: Watchlist,
  entry: WatchlistEntry,
  status: WatchStatus,
  { from, nextToAir = null }: { from?: 'start' | 'stopped'; nextToAir?: Airing | null } = {},
) {
  if (entry.status === status) return
  if (status === 'completed') {
    putAtEnd(entry, entry.progress, nextToAir)
  } else if (entry.status === 'completed') {
    const point = from === 'start' ? '' : resumePoint(entry, nextToAir)
    entry.progress = status === 'watching' ? point || startOfCount(entry) : entry.stopped || entry.progress
    entry.stopped = ''
  }
  if (status === 'completed' || status === 'dropped') entry.pinned = false
  entry.status = status
  addEntry(list, entry)
}

// Puts a title that was completed at `progress` at the end of what there is to
// see (nextToAir: the first episode that isn't out, where that's known), and
// keeps where it stopped when that was before. Also for one completed before
// the lookup had said what has aired: once it has.
export function putAtEnd(entry: WatchlistEntry, progress: string, nextToAir: Airing | null) {
  entry.progress = progress
  entry.stopped = ''
  if (!isBehind(entry, progress, nextToAir)) return
  entry.stopped = progress
  entry.progress = endOfCount(entry, nextToAir)!
}

// One more episode seen: the one nextProgress() names. Whatever state the title
// was in, it's being watched now.
export function watchNextEpisode(list: Watchlist, entry: WatchlistEntry) {
  const next = nextProgress(entry)
  if (next === null) return
  changeStatus(list, entry, 'watching')
  entry.progress = next
}

// ── Showing an entry ─────────────────────────────────────────────────────────
function isWebAddress(text: string): boolean {
  return /^https?:\/\/\S+$/i.test(text)
}

// The address a link may point at: `text` when it's a web address, '' for
// anything else (a file's content must never become a javascript: link).
export function webAddress(text: string): string {
  return isWebAddress(text.trim()) ? text.trim() : ''
}

// What a title is, in the few words that go under its name: its year and its
// first two genres — whichever of them it has.
export function titleFacts(entry: WatchlistEntry): string[] {
  return [isYear(entry.year) ? entry.year : '', ...entry.genres.slice(0, 2)].filter(Boolean)
}

// Every genre these titles have, each once whatever its case, sorted — what they can be filtered by.
export function knownGenres(entries: WatchlistEntry[]): string[] {
  return collectLabels(entries.map((entry) => entry.genres))
}

// The genre to filter by: the one picked, as long as it is among those there
// are (another tab may have no such titles, or the last one was moved away);
// '' = every genre.
export function genreInUse(genres: string[], picked: string): string {
  return genres.find((genre) => genre.toLowerCase() === picked.toLowerCase()) ?? ''
}

// Every service named in the list, offered as suggestions.
export function knownServices(entries: WatchlistEntry[]): string[] {
  return collectLabels([entries.map((entry) => entry.where).filter(Boolean)])
}

const TMDB_IMAGE_RE = /^(https:\/\/image\.tmdb\.org\/t\/p\/)[a-z]+\d*(\/[^/?#]+)$/i

// The address to load an image from, `width` pixels wide where the image host
// offers sizes (TMDB); '' unless it's an https address.
function sizedImageSrc(address: string, width: number): string {
  if (!/^https:\/\/\S+$/i.test(address)) return ''
  const tmdbImage = TMDB_IMAGE_RE.exec(address)
  return tmdbImage ? `${tmdbImage[1]}w${width}${tmdbImage[2]}` : address
}

// The same image at several widths, as an img's `srcset`: the browser loads the
// one its screen needs. Undefined where the host has no sizes to choose from.
function sizedImageSet(address: string, widths: readonly number[]): string | undefined {
  if (!TMDB_IMAGE_RE.test(address)) return undefined
  return widths.map((width) => `${sizedImageSrc(address, width)} ${width}w`).join(', ')
}

// A poster at one of the widths TMDB has posters in.
export function posterSrc(poster: string, width: 92 | 342): string {
  return sizedImageSrc(poster, width)
}

// A poster for a card's cover: the larger one is for high-density screens.
export function posterSrcset(poster: string): string | undefined {
  return sizedImageSet(poster, [342, 500])
}

// A wide picture, at the smaller of the widths it's shown in.
export function backdropSrc(backdrop: string): string {
  return sizedImageSrc(backdrop, 780)
}

// A wide picture for small and for large screens.
export function backdropSrcset(backdrop: string): string | undefined {
  return sizedImageSet(backdrop, [780, 1280])
}

// The TMDB title a link points at, so its details can be looked up again.
export function tmdbReference(link: string): { media: 'tv' | 'movie'; id: number } | null {
  const match = /^https?:\/\/(?:www\.)?themoviedb\.org\/(tv|movie)\/(\d+)(?:[-/?#].*)?$/i.exec(link)
  return match ? { media: match[1]!.toLowerCase() as 'tv' | 'movie', id: Number(match[2]) } : null
}

// The title among these that is the same as the one found or typed; null when
// there is none. Two of TMDB's are the same when their ids are. With one that
// isn't TMDB's the name has to do (whatever its case and accents), and the year
// where both have one: "Dune (1984)" and "Dune (2021)" are two.
export function sameTitle(
  entries: WatchlistEntry[],
  wanted: { title: string; year: string; tmdb?: { media: 'tv' | 'movie'; id: number } },
): WatchlistEntry | null {
  return entries.find((entry) => {
    const reference = tmdbReference(entry.link)
    if (reference && wanted.tmdb) return reference.media === wanted.tmdb.media && reference.id === wanted.tmdb.id
    return titleCollator.compare(entry.title.trim(), wanted.title.trim()) === 0
      && (entry.year === '' || wanted.year === '' || entry.year === wanted.year)
  }) ?? null
}

// Whether an entry matches what's typed in the filter box.
export function matchesFilter(entry: WatchlistEntry, filter: string): boolean {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
  const haystack = [entry.title, entry.year, ...entry.genres, entry.where, entry.notes].join('\n').toLowerCase()
  return words.every((word) => haystack.includes(word))
}

// What narrows a list: the words typed, and the genre picked ('' = every one),
// which counts only where there are titles with it.
export interface WatchlistFilter {
  text: string
  genre: string
}

export function filterEntries(entries: WatchlistEntry[], { text, genre }: WatchlistFilter): WatchlistEntry[] {
  const inUse = genreInUse(knownGenres(entries), genre)
  return entries.filter((entry) => matchesFilter(entry, text) && (inUse === '' || hasGenre(entry, inUse)))
}

// The other states that have what's typed, with how many titles each would
// show: offered when the open tab has none.
export function foundElsewhere(list: Watchlist, open: WatchStatus, filter: WatchlistFilter): { status: WatchStatus; count: number }[] {
  if (filter.text.trim() === '') return []
  return WATCH_STATUSES
    .filter(({ status }) => status !== open)
    .map(({ status }) => ({ status, count: filterEntries(entriesWithStatus(list, status), filter).length }))
    .filter(({ count }) => count > 0)
}

// ── Parse ────────────────────────────────────────────────────────────────────
const SECTION_RE = /^##(?:\s+(.*))?$/
const ENTRY_RE = /^[-*](?:\s+(.*))?$/
const INDENTED_RE = /^(?: {2}|\t)(.*)$/
type FieldKey = 'genres' | 'where' | 'progress' | 'episodes' | 'pinned' | 'stopped' | 'link' | 'poster' | 'backdrop'
const FIELD_RE = /^(genres|where|progress|episodes|pinned|stopped|link|poster|backdrop)\s*:\s*(.*)$/i
// A year a title can be from: four digits, the first a 1 or a 2.
const YEAR = String.raw`[12]\d{3}`
const YEAR_RE = new RegExp(`^${YEAR}$`)
const YEAR_AT_END_RE = new RegExp(String.raw`\((${YEAR})\)$`)

// False for one that is only half typed ("19"), and for what can't be one ("0123").
export function isYear(text: string): boolean {
  return YEAR_RE.test(text)
}

// "Severance (2022)" → the title and its year.
export function parseTitleLine(text: string): Pick<WatchlistEntry, 'title' | 'year'> {
  const named = singleLine(text)
  const match = YEAR_AT_END_RE.exec(named)
  return match ? { title: named.slice(0, match.index).trimEnd(), year: match[1]! } : { title: named, year: '' }
}

// The other way round: the title with its year, as it stands in the file. A
// year that isn't whole is left out.
export function titleWithYear(entry: Pick<WatchlistEntry, 'title' | 'year'>): string {
  return [singleLine(entry.title), isYear(entry.year) ? `(${entry.year})` : ''].filter(Boolean).join(' ')
}

// What a title is called that is typed as this — as the file will say it when
// it's read again. null for what can't be called anything: no name (a year alone
// isn't one), or a year that isn't whole.
export function nameTyped(typed: Pick<WatchlistEntry, 'title' | 'year'>): Pick<WatchlistEntry, 'title' | 'year'> | null {
  if (typed.year !== '' && !isYear(typed.year)) return null
  const named = parseTitleLine(titleWithYear(typed))
  return named.title ? named : null
}

// Reads one "key: value" detail into the entry. False when the value isn't
// valid for the key, or the key was already given: the line is then a note.
function applyField(entry: WatchlistEntry, seenKeys: Set<FieldKey>, key: FieldKey, value: string): boolean {
  if (value === '') return true // a detail left blank
  if (seenKeys.has(key)) return false

  switch (key) {
    case 'genres':
      entry.genres = parseGenres(value)
      break
    case 'where':
      entry.where = value
      break
    case 'progress':
    case 'stopped': {
      const progress = parseProgress(value)
      if (progress.kind === 'none') return false
      entry[key] = formatProgress(progress)
      break
    }
    case 'episodes': {
      const counts = parseEpisodeCounts(value)
      if (!counts) return false
      entry.episodes = counts
      break
    }
    case 'pinned':
      if (value.toLowerCase() !== 'yes') return false
      entry.pinned = true
      break
    case 'link':
    case 'poster':
    case 'backdrop':
      if (!isWebAddress(value)) return false
      entry[key] = value
      break
  }
  seenKeys.add(key)
  return true
}

export function parseWatchlist(content: string): Watchlist {
  const preambleLines: string[] = []
  const entries: WatchlistEntry[] = []
  let inPreamble = true
  let status: WatchStatus = DEFAULT_STATUS
  let entry: WatchlistEntry | null = null
  let seenKeys = new Set<FieldKey>()
  let inDetails = true // until a blank line
  let noteLines: string[] = []
  let pendingBlankLines = 0
  let headingWords = '' // of a heading that isn't (only) a state's name
  let headingIsUsed = true // some title under it has them

  function finishEntry() {
    if (entry) entry.notes = [...noteLines, ...(headingWords ? [headingWords] : [])].join('\n')
    entry = null
    noteLines = []
    pendingBlankLines = 0
  }

  function startEntry(titleLine: string) {
    finishEntry()
    entry = makeEntry(titleLine, status)
    headingIsUsed = true
    seenKeys = new Set()
    inDetails = true
    entries.push(entry)
  }

  function finishSection() {
    finishEntry()
    if (!headingIsUsed) preambleLines.push(headingWords)
    headingWords = ''
    headingIsUsed = true
  }

  for (const line of normalizeLineBreaks(content).split('\n')) {
    const sectionMatch = SECTION_RE.exec(line)
    if (sectionMatch) {
      finishSection()
      inPreamble = false
      const heading = readHeading(sectionMatch[1] ?? '')
      status = heading.status
      headingWords = heading.words
      headingIsUsed = headingWords === ''
      continue
    }
    const entryMatch = ENTRY_RE.exec(line)
    if (inPreamble && !entryMatch) {
      preambleLines.push(line)
      continue
    }
    inPreamble = false
    if (line.trim() === '') {
      if (entry) pendingBlankLines++
      continue
    }
    if (entryMatch) {
      startEntry(entryMatch[1] ?? '')
      continue
    }

    const indentedMatch = INDENTED_RE.exec(line)
    if (!indentedMatch || !entry) {
      // A stray line: kept as a title.
      startEntry(line)
      continue
    }
    const body = indentedMatch[1]!
    const fieldMatch = FIELD_RE.exec(body.trim())
    const fieldKey = fieldMatch?.[1]!.toLowerCase() as FieldKey | undefined
    if (pendingBlankLines > 0) inDetails = false
    if (!inDetails || !fieldKey || !applyField(entry, seenKeys, fieldKey, fieldMatch![2]!.trim())) {
      // Blank lines only matter between note lines (paragraph breaks).
      if (noteLines.length) noteLines.push(...Array<string>(pendingBlankLines).fill(''))
      noteLines.push(body)
    }
    pendingBlankLines = 0
  }
  finishSection()

  return { preamble: withoutOuterBlankLines(preambleLines.join('\n')), entries }
}

// Keeps entries that survive a reload or merge on their previous ids (matched
// by title and year), so the open entry stays open.
export function adoptWatchlistIds(previous: Watchlist, next: Watchlist) {
  adoptIds(previous.entries, next.entries, (entry) => `${entry.title}\n${entry.year}`)
}

// ── Serialize ────────────────────────────────────────────────────────────────
// The indentation of its first line stays: it may be what keeps that from
// being read as a heading or a title.
function withoutOuterBlankLines(text: string): string {
  return text.replace(/^(?:[ \t]*\n)+/, '').trimEnd()
}

// Only what reads back as the same detail is written — and the note as a note:
// a blank line sets it off where one of its lines would be read as a detail.
function serializeEntry(entry: WatchlistEntry): string[] {
  const titleLine = ['-', titleWithYear(entry)].filter(Boolean).join(' ')

  const details: [key: string, value: string][] = [
    ['genres', formatGenres(cleanGenres(entry.genres))],
    ['where', singleLine(entry.where)],
    ['progress', singleLine(entry.progress)],
    ['episodes', formatEpisodeCounts(entry.episodes)],
    ['pinned', entry.pinned ? 'yes' : ''],
    ['stopped', singleLine(entry.stopped)],
    ['link', webAddress(entry.link)],
    ['poster', webAddress(entry.poster)],
    ['backdrop', webAddress(entry.backdrop)],
  ]
  const detailLines = details.filter(([, value]) => value !== '').map(([key, value]) => `  ${key}: ${value}`)

  const notes = withoutOuterBlankLines(normalizeLineBreaks(entry.notes))
  const noteLines = notes ? notes.split('\n').map((line) => (line.trim() ? `  ${line.trimEnd()}` : '')) : []
  const firstParagraph = noteLines.includes('') ? noteLines.slice(0, noteLines.indexOf('')) : noteLines
  const readsAsDetails = firstParagraph.some((line) => FIELD_RE.test(line.trim()))

  return [titleLine, ...detailLines, ...(readsAsDetails ? [''] : []), ...noteLines]
}

export function serializeWatchlist(list: Watchlist): string {
  const sections = WATCH_STATUSES.flatMap(({ status, label }) => {
    const entries = entriesWithStatus(list, status)
    return entries.length ? [[`## ${label}`, ...entries.flatMap(serializeEntry)].join('\n')] : []
  })
  if (list.preamble) sections.unshift(list.preamble)
  return sections.length ? sections.join('\n\n') + '\n' : ''
}

// ── Merge ────────────────────────────────────────────────────────────────────
// Two edits of the same list are put together title by title, not line by line:
// a title that changes state moves to another place in the file, and a note
// belongs to whatever title stands above it.

// What a title is across versions of the file: TMDB's id, else its name and
// year; the second of two that are the same is another one.
function entriesByIdentity(list: Watchlist): Map<string, WatchlistEntry> {
  const found = new Map<string, WatchlistEntry>()
  for (const entry of list.entries) {
    const reference = tmdbReference(entry.link)
    const name = reference ? `${reference.media}/${reference.id}` : `${entry.title}\n${entry.year}`.toLowerCase()
    let identity = name
    for (let copy = 2; found.has(identity); copy++) identity = `${name}\n${copy}`
    found.set(identity, entry)
  }
  return found
}

// What belongs together: where a title is at is one thing, not three.
const MERGED_TOGETHER: readonly (readonly (keyof WatchlistEntry)[])[] = [
  ['status', 'progress', 'stopped'], ['title', 'year'], ['where'], ['pinned'], ['link'],
]
// What the lookup keeps: no edit of anyone's.
const KEPT_BY_LOOKUP: readonly (readonly (keyof WatchlistEntry)[])[] = [['genres'], ['episodes'], ['poster'], ['backdrop']]

function sameIn(first: WatchlistEntry, second: WatchlistEntry, keys: readonly (keyof WatchlistEntry)[]): boolean {
  return keys.every((key) => String(first[key]) === String(second[key]))
}

function isEdited(entry: WatchlistEntry, base: WatchlistEntry): boolean {
  return !sameIn(entry, base, ['notes']) || MERGED_TOGETHER.some((keys) => !sameIn(entry, base, keys))
}

// Whether a person changed something between two versions of the file: more
// than what the lookup keeps.
export function hasOwnEdits(beforeText: string, nowText: string): boolean {
  const [before, now] = [beforeText, nowText].map((text) => parseWatchlist(text)) as [Watchlist, Watchlist]
  const known = entriesByIdentity(before)
  return before.preamble !== now.preamble
    || before.entries.length !== now.entries.length
    || [...entriesByIdentity(now)].some(([identity, entry]) => !known.has(identity) || isEdited(entry, known.get(identity)!))
}

// Like mergeText(…, 'mine'): base is what both edits started from. A title
// removed on one side and edited on the other stays.
export function mergeWatchlists(baseText: string, mineText: string, theirsText: string): MergeResult {
  if (mineText === theirsText || theirsText === baseText) return { text: mineText, conflicts: 0 }
  if (mineText === baseText) return { text: theirsText, conflicts: 0 }
  const [baseList, mineList, theirsList] = [baseText, mineText, theirsText].map(parseWatchlist) as [Watchlist, Watchlist, Watchlist]
  const [base, mine, theirs] = [baseList, mineList, theirsList].map(entriesByIdentity) as [Map<string, WatchlistEntry>, Map<string, WatchlistEntry>, Map<string, WatchlistEntry>]
  let conflicts = 0

  function mergeNotes(baseNotes: string, mineNotes: string, theirNotes: string): string {
    const merged = mergeText(baseNotes, mineNotes, theirNotes, 'mine')
    conflicts += merged.conflicts
    return merged.text
  }

  function mergeEntry(before: WatchlistEntry | undefined, here: WatchlistEntry, there: WatchlistEntry): WatchlistEntry {
    const started = before ?? { ...makeEntry(''), status: here.status }
    const merged = { ...there }
    for (const keys of [...MERGED_TOGETHER, ...KEPT_BY_LOOKUP]) {
      if (sameIn(here, started, keys) || sameIn(here, there, keys)) continue
      if (!sameIn(there, started, keys) && MERGED_TOGETHER.includes(keys)) conflicts++
      for (const key of keys) Object.assign(merged, { [key]: here[key] })
    }
    merged.notes = mergeNotes(started.notes, here.notes, there.notes)
    return merged
  }

  const entries: WatchlistEntry[] = []
  for (const [identity, here] of mine) {
    const there = theirs.get(identity)
    const before = base.get(identity)
    if (there) entries.push(mergeEntry(before, here, there))
    else if (!before) entries.push(here)
    else if (isEdited(here, before)) {
      conflicts++
      entries.push(here)
    }
  }
  for (const [identity, there] of theirs) {
    if (mine.has(identity)) continue
    const before = base.get(identity)
    if (before && !isEdited(there, before)) continue // removed here
    if (before) conflicts++
    entries.push(there)
  }
  return { text: serializeWatchlist({ preamble: mergeNotes(baseList.preamble, mineList.preamble, theirsList.preamble), entries }), conflicts }
}
