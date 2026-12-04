import type { LocationQuery } from 'vue-router'
import { queryString, withKeys } from '@/utils/query'

// What is opened in a viewer (a kanban card, a watchlist title) is named in the
// URL by what it's called, as its id isn't in the file: ?card=Fix+login, adding
// which one of that name it is when it isn't the first (&card_n=2). A link to one
// that was renamed or deleted since finds nothing rather than another one.
export interface Locator {
  title: string
  occurrence: number // 1: the first with this title, in the file's order
}

// How the URL names the item with this id; null when there is none.
export function locate<Item extends { id: number }>(items: Item[], id: number, titleOf: (item: Item) => string): Locator | null {
  const item = items.find((candidate) => candidate.id === id)
  if (!item) return null
  const title = titleOf(item)
  return { title, occurrence: items.filter((candidate) => titleOf(candidate) === title).indexOf(item) + 1 }
}

// The item the URL names, or null when there's none like it.
export function findLocated<Item>(items: Item[], locator: Locator, titleOf: (item: Item) => string): Item | null {
  return items.filter((item) => titleOf(item) === locator.title)[locator.occurrence - 1] ?? null
}

const occurrenceKey = (key: string) => `${key}_n`

// What query names with key, or null when nothing is open. An untitled one is a bare ?key.
export function locatorFrom(query: LocationQuery, key: string): Locator | null {
  const title = queryString(query[key])
  if (title === undefined) return null
  const occurrence = Number(queryString(query[occurrenceKey(key)]) ?? 1)
  return { title, occurrence: Number.isInteger(occurrence) && occurrence >= 1 ? occurrence : 1 }
}

// query with that open (null closes it); the other keys stay.
export function withLocator(query: LocationQuery, key: string, locator: Locator | null): LocationQuery {
  return withKeys(query, [key, occurrenceKey(key)], {
    [key]: locator?.title,
    [occurrenceKey(key)]: locator && locator.occurrence > 1 ? String(locator.occurrence) : undefined,
  })
}

// For the file browser, which rebuilds its URL from what it shows: query with
// what previous has open kept while it shows the same file, in its own view (not
// as text), and without it otherwise.
export function withLocatorKept(query: LocationQuery, previous: LocationQuery, key: string): LocationQuery {
  const sameFile = !!query.preview && query.preview === previous.preview && query.view === undefined
  return withLocator(query, key, sameFile ? locatorFrom(previous, key) : null)
}
