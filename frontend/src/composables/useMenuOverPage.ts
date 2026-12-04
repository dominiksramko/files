import { onUnmounted, watch } from 'vue'
import { swallowPress } from '@/utils/swallowPress'

let openMenus = 0

// For a menu that opens over the page. While it's open, a press elsewhere only
// closes it: what the press lands on doesn't get it — and doesn't light up under a
// mouse either, as if it would (.behind-menu in style.css, on the body). The menu
// itself has to have pointer-events-auto.
// parts: what belongs to it, such as the menu and the button it hangs off.
export function useMenuOverPage({ isOpen, parts, close }: {
  isOpen: () => boolean
  parts: () => (HTMLElement | null)[]
  close: () => void
}) {
  let active = false

  function onMousedown(event: MouseEvent) {
    if (parts().some((part) => part?.contains(event.target as Node))) return
    close()
    swallowPress(event)
  }

  function setActive(open: boolean) {
    if (open === active) return
    active = open
    openMenus += open ? 1 : -1
    document.body.classList.toggle('behind-menu', openMenus > 0)
    if (open) window.addEventListener('mousedown', onMousedown, true)
    else window.removeEventListener('mousedown', onMousedown, true)
  }

  watch(isOpen, setActive, { immediate: true, flush: 'sync' })
  onUnmounted(() => setActive(false))
}
