import { describe, expect, it } from 'vitest'
import { menuPlacement } from '@/utils/menuPlacement'

const WINDOW = { width: 1200, height: 800 }
// A trigger 200 wide and 40 tall, with its top left corner at (left, top).
const triggerAt = (left: number, top: number) => ({ left, top, right: left + 200, bottom: top + 40, width: 200 })
const leftAligned = { align: 'left' as const, matchWidth: false }

describe('menuPlacement', () => {
  it('puts the menu under its trigger, lined up with its left edge', () => {
    expect(menuPlacement(triggerAt(100, 50), WINDOW, leftAligned)).toEqual({ top: '94px', left: '100px', maxHeight: '698px', maxWidth: '1092px' })
  })

  it('lines up with the right edge when asked to', () => {
    const placed = menuPlacement(triggerAt(900, 50), WINDOW, { align: 'right', matchWidth: false })
    expect(placed).toMatchObject({ top: '94px', right: '100px' })
    expect(placed).not.toHaveProperty('left')
  })

  it('opens upwards when there is too little room below and more above', () => {
    const placed = menuPlacement(triggerAt(100, 700), WINDOW, leftAligned)
    // 800 - 700 + 4: its bottom edge sits just above the trigger.
    expect(placed).toEqual({ bottom: '104px', left: '100px', maxHeight: '688px', maxWidth: '1092px' })
  })

  it('stays under the trigger while there is room for a few items there', () => {
    // 800 - 580 - 12 = 208 below.
    expect(menuPlacement(triggerAt(100, 540), WINDOW, leftAligned)).toMatchObject({ top: '584px', maxHeight: '208px' })
  })

  it('stays under the trigger when above there is even less room', () => {
    const short = { width: 1200, height: 200 }
    // 68 above, 88 below.
    expect(menuPlacement(triggerAt(100, 80), short, leftAligned)).toMatchObject({ top: '124px', maxHeight: '68px' })
  })

  it('is never taller than the room it has, and never less than nothing', () => {
    const tiny = { width: 300, height: 40 }
    expect(menuPlacement(triggerAt(0, 0), tiny, leftAligned).maxHeight).toBe('0px')
  })

  it('is never wider than the room on its side, and takes the other side when its own has none', () => {
    const phone = { width: 360, height: 800 }
    expect(menuPlacement(triggerAt(100, 50), phone, leftAligned)).toMatchObject({ left: '100px', maxWidth: '252px' })
    const small = { top: 50, bottom: 90, width: 60 }
    const atRight = menuPlacement({ ...small, left: 290, right: 350 }, phone, leftAligned)
    expect(atRight).toMatchObject({ right: '10px', maxWidth: '342px' })
    expect(atRight).not.toHaveProperty('left')
    const atLeft = menuPlacement({ ...small, left: 10, right: 70 }, phone, { align: 'right', matchWidth: false })
    expect(atLeft).toMatchObject({ left: '10px', maxWidth: '342px' })
  })

  it('is at least as wide as its trigger when it is a select’s list', () => {
    expect(menuPlacement(triggerAt(100, 50), WINDOW, { align: 'left', matchWidth: true })).toMatchObject({ minWidth: '200px' })
    expect(menuPlacement(triggerAt(100, 50), WINDOW, leftAligned)).not.toHaveProperty('minWidth')
  })
})
