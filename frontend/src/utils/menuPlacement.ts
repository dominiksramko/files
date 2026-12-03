// Where a menu goes that hangs off a trigger (AppDropdown): under it — or over
// it, when there's too little room below and more above — and never taller or
// wider than the room it has there, so a long one scrolls, and a long name in it
// is cut short, instead of leaving the window.

// The trigger's box in the window, as getBoundingClientRect() gives it.
export interface TriggerBox {
  top: number
  bottom: number
  left: number
  right: number
  width: number
}

export interface WindowSize {
  width: number
  height: number
}

// Between the trigger and its menu.
const MENU_GAP = 4
// Kept free between the menu and the window's edge.
const WINDOW_MARGIN = 8
// With less room than this below the trigger, the menu opens upwards if there is more room there.
const ROOM_FOR_A_FEW_ITEMS = 160
// As wide as a menu is at least (AppDropdown's min-w-40).
const MIN_WIDTH = 160

// The menu's position as fixed-position styles. align: which edge of the
// trigger the menu lines up with, unless it has no room on that side. matchWidth: the menu is at least as wide as
// the trigger (a select's list).
export function menuPlacement(
  trigger: TriggerBox,
  windowSize: WindowSize,
  options: { align: 'left' | 'right'; matchWidth: boolean },
): Record<string, string> {
  const roomBelow = windowSize.height - trigger.bottom - MENU_GAP - WINDOW_MARGIN
  const roomAbove = trigger.top - MENU_GAP - WINDOW_MARGIN
  const upwards = roomBelow < ROOM_FOR_A_FEW_ITEMS && roomAbove > roomBelow
  const roomFromLeft = windowSize.width - trigger.left - WINDOW_MARGIN
  const roomFromRight = trigger.right - WINDOW_MARGIN
  const [ownRoom, otherRoom] = options.align === 'left' ? [roomFromLeft, roomFromRight] : [roomFromRight, roomFromLeft]
  const switchesSide = ownRoom < MIN_WIDTH && otherRoom > ownRoom
  const alignRight = (options.align === 'right') !== switchesSide
  return {
    ...(upwards
      ? { bottom: `${windowSize.height - trigger.top + MENU_GAP}px` }
      : { top: `${trigger.bottom + MENU_GAP}px` }),
    ...(alignRight
      ? { right: `${windowSize.width - trigger.right}px` }
      : { left: `${trigger.left}px` }),
    maxHeight: `${Math.max(upwards ? roomAbove : roomBelow, 0)}px`,
    maxWidth: `${Math.max(switchesSide ? otherRoom : ownRoom, 0)}px`,
    ...(options.matchWidth ? { minWidth: `${trigger.width}px` } : {}),
  }
}
