import { describe, expect, it } from 'vitest'
import { normalizeLineBreaks, singleLine } from '@/utils/text'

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

describe('singleLine', () => {
  it('joins lines broken any way into one, with a space between', () => {
    expect(singleLine('one  \r\n  two\u2028three\rfour')).toBe('one two three four')
  })

  it('trims the ends', () => {
    expect(singleLine('\n  title \u2028')).toBe('title')
  })
})
