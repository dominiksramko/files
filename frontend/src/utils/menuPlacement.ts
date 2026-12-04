// Where menus go, so that they stay in the window.

// The trigger's box in the window, as getBoundingClientRect() gives it.
export interface TriggerBox {
  top: number
  bottom: number
  left: number
  right: number
  width: number
}

export interface Size {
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

// A menu that hangs off a trigger (AppDropdown), as fixed-position styles: under
// it — or over it, when there's too little room below and more above — and never
// taller or wider than the room it has there, so a long one scrolls, and a long
// name in it is cut short. align: which edge of the trigger the menu lines up
// with, unless it has no room on that side. matchWidth: the menu is at least as
// wide as the trigger (a select's list).
export function menuPlacement(
  trigger: TriggerBox,
  windowSize: Size,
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

export interface MenuPosition {
  left: number
  top: number
}

// As much of a menu as fits stays in the window, its start before its end.
function keptInWindow(position: MenuPosition, menu: Size, windowSize: Size): MenuPosition {
  return {
    left: Math.max(WINDOW_MARGIN, Math.min(position.left, windowSize.width - menu.width - WINDOW_MARGIN)),
    top: Math.max(WINDOW_MARGIN, Math.min(position.top, windowSize.height - menu.height - WINDOW_MARGIN)),
  }
}

// A menu opened at the pointer (ContextMenu).
export function pointerMenuPosition(pointer: { x: number; y: number }, menu: Size, windowSize: Size): MenuPosition {
  return keptInWindow({ left: pointer.x, top: pointer.y }, menu, windowSize)
}

// The menu an item of another one opens: to its right, else to its left, with its
// first item level with that one (firstItemOffset: how far down in the menu it
// starts). A phone has no room on either side: there it goes under the item, which
// stays in sight — or over it, at the bottom of the window.
export function submenuPosition(item: TriggerBox, menu: Size, windowSize: Size, firstItemOffset: number): MenuPosition {
  const top = item.top - firstItemOffset
  if (item.right + menu.width + WINDOW_MARGIN <= windowSize.width) return keptInWindow({ left: item.right, top }, menu, windowSize)
  if (item.left - menu.width >= WINDOW_MARGIN) return keptInWindow({ left: item.left - menu.width, top }, menu, windowSize)
  const fitsBelow = item.bottom + menu.height + WINDOW_MARGIN <= windowSize.height
  return keptInWindow({ left: item.right, top: fitsBelow ? item.bottom : item.top - menu.height }, menu, windowSize)
}
