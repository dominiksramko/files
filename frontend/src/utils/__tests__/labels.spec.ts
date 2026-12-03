import { describe, expect, it } from 'vitest'
import { collectLabels, hasLabel, labelColor, normalizeLabel } from '@/utils/labels'

describe('normalizeLabel', () => {
  it('makes a label out of what was typed', () => {
    expect(normalizeLabel('  #Front end ')).toBe('Front-end')
    expect(normalizeLabel('anime')).toBe('anime')
    expect(normalizeLabel('sci-fi/space_opera')).toBe('sci-fi/space_opera')
    expect(normalizeLabel('žáner')).toBe('žáner')
  })

  it('refuses what cannot be one', () => {
    for (const typed of ['', '   ', '#', '123', '#1st', 'a,b', 'a#b']) {
      expect(normalizeLabel(typed), typed).toBeNull()
    }
  })
})

describe('labelColor', () => {
  it('gives a label the same colour every time, whatever its case', () => {
    expect(labelColor('Anime')).toBe(labelColor('anime'))
    expect(labelColor('anime')).toMatch(/^bg-\w+-500\/20 text-\w+-300$/)
  })

  it('does not give every label the same colour', () => {
    const colors = new Set(['anime', 'movie', 'series', 'documentary', 'mini-series', 'cartoon'].map(labelColor))
    expect(colors.size).toBeGreaterThan(1)
  })
})

describe('hasLabel', () => {
  it('ignores case', () => {
    expect(hasLabel(['Anime', 'movie'], 'anime')).toBe(true)
    expect(hasLabel(['Anime', 'movie'], 'series')).toBe(false)
    expect(hasLabel([], 'anime')).toBe(false)
  })
})

describe('collectLabels', () => {
  it('lists each label once, whatever its case, sorted', () => {
    expect(collectLabels([['movie', 'Anime'], [], ['anime', 'series']])).toEqual(['anime', 'movie', 'series'])
    expect(collectLabels([])).toEqual([])
  })
})
