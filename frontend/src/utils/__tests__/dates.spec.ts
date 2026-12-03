import { afterEach, describe, expect, it, vi } from 'vitest'
import { shortDate, todayIso } from '@/utils/dates'

afterEach(() => vi.useRealTimers())

describe('todayIso', () => {
  it('is the day it is here, not in Greenwich', () => {
    vi.useFakeTimers()
    // The first and the last minute of a day: in UTC one of them is another day, unless this runs there.
    for (const [hour, minute] of [[0, 0], [23, 59]] as const) {
      vi.setSystemTime(new Date(2026, 0, 5, hour, minute))
      expect(todayIso()).toBe('2026-01-05')
    }
  })
})

describe('shortDate', () => {
  it('has the year only when it is another one', () => {
    expect(shortDate('2026-12-09', '2026-01-01', 'en-US')).toBe('Dec 9')
    expect(shortDate('2027-01-17', '2026-12-04', 'en-US')).toBe('Jan 17, 2027')
  })
})
