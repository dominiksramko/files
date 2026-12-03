import { onScopeDispose, shallowRef } from 'vue'

export const LONG_PRESS_DELAY_MS = 500

// What a right click is on a touch screen: holding a finger on something. (iOS
// has no contextmenu event of its own.) Give it the element's touchstart, and
// touchmove, touchend and touchcancel as end. pressing is what the finger is on
// until then, to show that something is about to happen.
export function useLongPress<Target>(onHold: (target: Target, x: number, y: number) => void) {
  const pressing = shallowRef<Target | null>(null)
  let timer: ReturnType<typeof setTimeout> | null = null
  let held = false

  function start(target: Target, event: TouchEvent) {
    end()
    held = false
    const touch = event.touches[0]
    if (!touch) return
    const { clientX, clientY } = touch
    pressing.value = target
    timer = setTimeout(() => {
      timer = null
      held = true
      pressing.value = null
      onHold(target, clientX, clientY)
    }, LONG_PRESS_DELAY_MS)
  }

  function end() {
    pressing.value = null
    if (timer) clearTimeout(timer)
    timer = null
  }

  // Whether a click is only the finger being lifted after a hold: not one to act on.
  function endsHold(): boolean {
    const wasHeld = held
    held = false
    return wasHeld
  }

  onScopeDispose(end)
  return { pressing, start, end, endsHold }
}
