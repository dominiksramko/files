import { describe, expect, it } from 'vitest'
import { lineBreakOf, normalizeLineBreaks, singleLine, smallestChange, withLineBreaks } from '@/utils/text'

describe('normalizeLineBreaks', () => {
  it.each([
    ['\\r\\n', 'one\r\ntwo\r\nthree'],
    ['\\r', 'one\rtwo\rthree'],
    ['U+2028', 'one\u2028two\u2028three'],
    ['U+2029', 'one\u2029two\u2029three'],
    ['U+0085', 'one\u0085two\u0085three'],
    ['a mix', 'one\r\ntwo\u2028three'],
  ])('turns %s into \\n', (_name, text) => {
    expect(normalizeLineBreaks(text)).toBe('one\ntwo\nthree')
  })

  it('counts \\r\\n as one line break, and keeps blank lines', () => {
    expect(normalizeLineBreaks('one\r\n\r\ntwo')).toBe('one\n\ntwo')
    expect(normalizeLineBreaks('one\n\rtwo')).toBe('one\n\ntwo')
  })

  it('leaves text without line breaks, and other whitespace, as it is', () => {
    expect(normalizeLineBreaks('one\ttwo\u00a0three\n')).toBe('one\ttwo\u00a0three\n')
  })
})

describe('lineBreakOf', () => {
  it('finds the line break a text uses, or uses most', () => {
    expect(['', 'one', 'one\ntwo', 'one\r\ntwo\r\n', 'one\rtwo', 'one\r\ntwo\r\nthree\n', 'one\ntwo\nthree\r\n'].map(lineBreakOf))
      .toEqual(['\n', '\n', '\n', '\r\n', '\r', '\r\n', '\n'])
  })
})

describe('withLineBreaks', () => {
  it('breaks every line the same way, and back', () => {
    expect(withLineBreaks('one\r\n\r\ntwo\rthree\n', '\n')).toBe('one\n\ntwo\nthree\n')
    expect(withLineBreaks('one\n\ntwo\nthree\n', '\r\n')).toBe('one\r\n\r\ntwo\r\nthree\r\n')
  })

  it('leaves what only looks like one, which a text box keeps too', () => {
    expect(withLineBreaks('one\u2028two\u0085', '\n')).toBe('one\u2028two\u0085')
  })
})

describe('smallestChange', () => {
  it.each([
    ['one two three', 'one 2 three', { from: 4, to: 7, insert: '2' }],
    ['one', 'one two', { from: 3, to: 3, insert: ' two' }],
    ['one two', 'two', { from: 0, to: 4, insert: '' }],
    ['aaa', 'aaaa', { from: 3, to: 3, insert: 'a' }],
    ['aaaa', 'aa', { from: 2, to: 4, insert: '' }],
    ['', 'new', { from: 0, to: 0, insert: 'new' }],
  ])('makes %j into %j', (current, next, change) => {
    expect(smallestChange(current, next)).toEqual(change)
    expect(current.slice(0, change.from) + change.insert + current.slice(change.to)).toBe(next)
  })

  it('is nothing for the same text', () => {
    expect(smallestChange('same', 'same')).toBeNull()
  })
})

describe('singleLine', () => {
  it('joins lines broken any way into one, with a space between', () => {
    expect(singleLine('one  \r\n  two\u2028three\rfour')).toBe('one two three four')
  })

  it('trims the ends', () => {
    expect(singleLine('\n  title \u2028')).toBe('title')
  })
})
