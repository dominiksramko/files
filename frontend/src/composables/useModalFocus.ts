import { nextTick, onUnmounted, watch, type Ref } from 'vue'
import { topModal } from '@/utils/keyboard'

const focusableSelector = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

// Whether element is shown: nothing between it and container is hidden
// (v-show hides with an inline display: none).
function isShown(element: HTMLElement, container: HTMLElement): boolean {
  for (let node: HTMLElement | null = element; node && node !== container; node = node.parentElement) {
    if (node.hidden || node.style.display === 'none') return false
  }
  return true
}

// What Tab can reach inside container, in order.
export function focusableIn(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(focusableSelector)].filter((element) => isShown(element, container))
}

// What had the focus when each modal opened, and what that was in.
interface Opener {
  element: HTMLElement
  ancestors: HTMLElement[]
}
const openers = new WeakMap<Element, Opener>()

function openerNow(): Opener | null {
  const element = document.activeElement
  if (!(element instanceof HTMLElement) || element === document.body) return null
  const ancestors: HTMLElement[] = []
  for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) ancestors.push(node)
  return { element, ancestors }
}

// Where the focus goes back to: the opener — or, when that is gone, what opened
// the modal it was in (one dialog led to the next), or the first thing to reach
// in what is left around it (the card it was is off the list).
function returnTarget(opener: Opener | null): HTMLElement | null {
  if (!opener || opener.element.isConnected) return opener?.element ?? null
  const closedModal = opener.ancestors.find((ancestor) => openers.has(ancestor))
  if (closedModal && !closedModal.isConnected) return returnTarget(openers.get(closedModal)!)
  for (const ancestor of opener.ancestors) {
    const focusable = ancestor.isConnected ? focusableIn(ancestor)[0] : undefined
    if (focusable) return focusable
  }
  return null
}

// Keeps the keyboard in a modal card while it's open: focus moves in when it
// opens (to its [autofocus] element, else the card itself, unless something
// inside already took it), Tab and Shift+Tab go round inside it while it's
// the dialog on top, and focus goes back to what had it before when it
// closes (returnTarget). The card needs tabindex="-1".
export function useModalFocus(card: Readonly<Ref<HTMLElement | null>>, open: () => boolean) {
  let opener: Opener | null = null
  let active = false
  // The card while it's open: a closing one can still be fading out (and
  // holding focus) after its ref is cleared.
  let openCard: HTMLElement | null = null

  function onKeydown(event: KeyboardEvent) {
    const container = card.value
    if (event.key !== 'Tab' || !container || topModal() !== container) return
    const focusable = focusableIn(container)
    const current = document.activeElement
    const inside = current instanceof Node && container.contains(current)
    if (focusable.length === 0) {
      event.preventDefault()
      container.focus()
      return
    }
    const first = focusable[0]!
    const last = focusable[focusable.length - 1]!
    if (event.shiftKey && (!inside || current === first || current === container)) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && (!inside || current === last)) {
      event.preventDefault()
      first.focus()
    }
  }

  function activate() {
    if (active) return
    active = true
    opener = openerNow()
    window.addEventListener('keydown', onKeydown)
    nextTick(() => {
      const container = card.value
      openCard = container
      if (container && opener) openers.set(container, opener)
      if (!container || container.contains(document.activeElement)) return
      const preferred = container.querySelector<HTMLElement>('[autofocus]')
      ;(preferred ?? container).focus({ preventScroll: true })
    })
  }

  // Focus goes back only if it would otherwise be lost: still in the card, or
  // nowhere (the card is gone).
  function deactivate() {
    if (!active) return
    active = false
    window.removeEventListener('keydown', onKeydown)
    const current = document.activeElement
    const container = card.value ?? openCard
    const lost = !current || current === document.body || (container?.contains(current) ?? false)
    if (lost) returnTarget(opener)?.focus({ preventScroll: true })
    opener = null
    openCard = null
  }

  watch(open, (isOpen) => (isOpen ? activate() : deactivate()), { immediate: true, flush: 'post' })
  onUnmounted(deactivate)
}
