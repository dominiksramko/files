import { describe, expect, it } from 'vitest'
import { findLocated, locate, locatorFrom, withLocator, withLocatorKept } from '@/utils/locator'

describe('what is open in the URL', () => {
  // Two cards called Fix, and an untitled one.
  const cards = ['Fix', 'Write docs', '', 'Fix'].map((title, index) => ({ id: index + 10, title }))
  const [firstFix, docs, untitled, secondFix] = cards
  const titleOf = (card: { title: string }) => card.title

  it('names a card by its title, and which of that title it is', () => {
    expect(locate(cards, docs!.id, titleOf)).toEqual({ title: 'Write docs', occurrence: 1 })
    expect(locate(cards, firstFix!.id, titleOf)).toEqual({ title: 'Fix', occurrence: 1 })
    expect(locate(cards, secondFix!.id, titleOf)).toEqual({ title: 'Fix', occurrence: 2 })
    expect(locate(cards, untitled!.id, titleOf)).toEqual({ title: '', occurrence: 1 })
  })

  it('names no card for an id not among them', () => {
    expect(locate(cards, -1, titleOf)).toBeNull()
  })

  it('finds the card it names again', () => {
    expect(findLocated(cards, { title: 'Fix', occurrence: 2 }, titleOf)).toBe(secondFix)
    expect(findLocated(cards, { title: '', occurrence: 1 }, titleOf)).toBe(untitled)
  })

  it("finds nothing for a title or occurrence there isn't, rather than another card", () => {
    expect(findLocated(cards, { title: 'Renamed', occurrence: 1 }, titleOf)).toBeNull()
    expect(findLocated(cards, { title: 'Fix', occurrence: 3 }, titleOf)).toBeNull()
  })

  it('reads the card from the query', () => {
    expect(locatorFrom({ preview: 'a.kanban' }, 'card')).toBeNull()
    expect(locatorFrom({ card: 'Fix' }, 'card')).toEqual({ title: 'Fix', occurrence: 1 })
    expect(locatorFrom({ card: 'Fix', card_n: '2' }, 'card')).toEqual({ title: 'Fix', occurrence: 2 })
    expect(locatorFrom({ card: null }, 'card')).toEqual({ title: '', occurrence: 1 })
  })

  it('reads a card_n that is not a whole number from 1 up as the first card', () => {
    for (const bad of ['0', '-2', '1.5', 'x', '']) {
      expect(locatorFrom({ card: 'Fix', card_n: bad }, 'card')).toEqual({ title: 'Fix', occurrence: 1 })
    }
  })

  it('writes the card into the query, keeping the other keys, and card_n only past the first', () => {
    const query = { path: 'work', preview: 'work/a.kanban' }
    expect(withLocator(query, 'card', { title: 'Fix', occurrence: 1 })).toEqual({ ...query, card: 'Fix' })
    expect(withLocator(query, 'card', { title: 'Fix', occurrence: 2 })).toEqual({ ...query, card: 'Fix', card_n: '2' })
    expect(withLocator(query, 'card', { title: '', occurrence: 1 })).toEqual({ ...query, card: '' })
  })

  it('removes both keys when closing', () => {
    expect(withLocator({ preview: 'a.kanban', card: 'Fix', card_n: '2' }, 'card', null)).toEqual({ preview: 'a.kanban' })
  })

  it('keeps the open card while the file browser goes on showing the same board', () => {
    const previous = { path: 'work', preview: 'work/a.kanban', card: 'Fix', card_n: '2' }
    expect(withLocatorKept({ path: 'work', preview: 'work/a.kanban', q: 'fi' }, previous, 'card'))
      .toEqual({ path: 'work', preview: 'work/a.kanban', q: 'fi', card: 'Fix', card_n: '2' })
  })

  it('drops the open card when the file browser shows another file, the board as text, or nothing', () => {
    const previous = { preview: 'work/a.kanban', card: 'Fix' }
    expect(withLocatorKept({ preview: 'work/b.kanban' }, previous, 'card')).toEqual({ preview: 'work/b.kanban' })
    expect(withLocatorKept({ preview: 'work/a.kanban', view: 'text' }, previous, 'card')).toEqual({ preview: 'work/a.kanban', view: 'text' })
    expect(withLocatorKept({ path: 'work' }, previous, 'card')).toEqual({ path: 'work' })
  })

  it('reads back what it writes', () => {
    for (const locator of [{ title: 'Fix', occurrence: 2 }, { title: 'a & b?', occurrence: 1 }, { title: '', occurrence: 1 }]) {
      expect(locatorFrom(withLocator({}, 'card', locator), 'card')).toEqual(locator)
    }
  })
})
