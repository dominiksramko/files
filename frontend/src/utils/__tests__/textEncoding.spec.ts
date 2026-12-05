import { describe, expect, it } from 'vitest'
import { encodingOptions, encodingShortLabel, keepTextEncoding, tellsItself, textEncodingFrom, withTextEncoding } from '@/utils/textEncoding'

const offered = (purpose: 'read' | 'save', current: string) => encodingOptions(purpose, current).map(({ value }) => value)

describe('encodingOptions', () => {
  it('leaves the byte order mark to the file when reading, and offers it when saving', () => {
    expect(offered('read', 'utf-8').filter((value) => value.startsWith('utf-'))).toEqual(['utf-8', 'utf-16le', 'utf-16be'])
    expect(offered('save', 'utf-8').filter((value) => value.startsWith('utf-'))).toEqual(['utf-8', 'utf-8-bom', 'utf-16le-bom', 'utf-16be-bom'])
  })

  it('always has the one the file is in', () => {
    expect(offered('read', 'utf-8-bom')).toContain('utf-8-bom')
    expect(offered('save', 'utf-16le')).toContain('utf-16le')
  })
})

describe('encodingShortLabel', () => {
  it('leaves the part of the world to the list', () => {
    expect(['utf-8', 'utf-8-bom', 'windows-1250', 'shift_jis'].map(encodingShortLabel)).toEqual(['UTF-8', 'UTF-8 with BOM', 'Windows 1250', 'Shift JIS'])
  })
})

describe('tellsItself', () => {
  it('is true of what is recognised without being told', () => {
    expect(['utf-8', 'utf-8-bom', 'utf-16le-bom', 'utf-16le', 'windows-1252'].map(tellsItself)).toEqual([true, true, true, false, false])
  })
})

describe('the encoding in the URL', () => {
  it('is read back as it was set, and only if it is one to read in', () => {
    expect(textEncodingFrom(withTextEncoding({ preview: 'a.txt' }, 'windows-1250'))).toBe('windows-1250')
    expect(withTextEncoding({ preview: 'a.txt', encoding: 'windows-1250' }, undefined)).toEqual({ preview: 'a.txt' })
    expect([textEncodingFrom({}), textEncodingFrom({ encoding: 'klingon' }), textEncodingFrom({ encoding: 'utf-8-bom' })]).toEqual([undefined, undefined, undefined])
  })

  it('stays with the file while that is shown the same way', () => {
    const current = { preview: 'a.txt', encoding: 'windows-1250' }
    expect(keepTextEncoding({ preview: 'a.txt', q: 'x' }, current)).toEqual({ preview: 'a.txt', q: 'x', encoding: 'windows-1250' })
    expect(keepTextEncoding({ preview: 'b.txt' }, current)).toEqual({ preview: 'b.txt' })
    expect(keepTextEncoding({}, current)).toEqual({})
    expect(keepTextEncoding({ preview: 'a.txt' }, { ...current, view: 'text' })).toEqual({ preview: 'a.txt' })
  })
})
