import { describe, expect, it } from 'vitest'
import { limitFromGigabytes, limitInGigabytes, storageLimitLabel } from '@/utils/storageLimit'

describe('a storage limit', () => {
  it('comes back from its field as it was', () => {
    for (const text of ['', '1', '50', '999999']) expect(limitInGigabytes(limitFromGigabytes(text))).toBe(text)
    expect(limitFromGigabytes('1')).toBe(1_073_741_824)
  })

  it('is none when the field is empty', () => {
    expect(limitFromGigabytes('')).toBe(0)
    expect(storageLimitLabel(0)).toBe('Unlimited')
    expect(storageLimitLabel(limitFromGigabytes('50'))).toBe('50 GB')
  })

  // Set by something other than the app: shown as none, saving would lift it.
  it('below a gigabyte is not shown as none', () => {
    expect(limitInGigabytes(1000)).toBe('1')
  })
})
