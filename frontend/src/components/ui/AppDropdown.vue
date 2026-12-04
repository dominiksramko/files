<script lang="ts">
// Closes the menu that is open, wherever it is: one at a time.
let closeOpenMenu: (() => void) | null = null
</script>

<script setup lang="ts">
import { nextTick, onUnmounted, ref, shallowRef, useAttrs, watch } from 'vue'
import { focusableIn } from '@/composables/useModalFocus'
import { menuPlacement } from '@/utils/menuPlacement'

defineOptions({ inheritAttrs: false })

const attrs = useAttrs()

// A menu that hangs off its trigger. It is drawn over everything, placed by
// menuPlacement: under the trigger or, with no room there, over it, scrolling
// inside when it's long. It closes on a pick, a click elsewhere, Escape, and when
// the page behind it scrolls or the window changes size (it would be left hanging
// where the trigger no longer is).
// In a modal it's drawn in the modal's card — outside it there is nothing for a
// screen reader —, and a press elsewhere only closes the menu: it would close
// the modal as well, with what was typed in it.
// matchWidth: at least as wide as the trigger (AppSelect's list).
// menu: the keyboard goes through its items — opening moves the focus to the
// first, the arrows, Home and End move it, Tab leaves, and closing gives it
// back to the trigger. Give the items role="menuitem".
const props = withDefaults(defineProps<{
  align?: 'left' | 'right'
  matchWidth?: boolean
  menu?: boolean
}>(), {
  align: 'left',
})

const triggerRef = ref<HTMLElement | null>(null)
const dropdownRef = ref<HTMLElement | null>(null)
const isOpen = ref(false)
const placement = ref<Record<string, string>>({})
const layer = shallowRef<HTMLElement | string>('body') // what it is drawn in

function open() {
  const rect = triggerRef.value?.getBoundingClientRect()
  if (!rect) return
  if (!isOpen.value) closeOpenMenu?.()
  closeOpenMenu = close
  layer.value = modalAround() ?? 'body'
  placement.value = menuPlacement(rect, { width: window.innerWidth, height: window.innerHeight }, {
    align: props.align,
    matchWidth: props.matchWidth,
  })
  isOpen.value = true
  if (props.menu) nextTick(() => items()[0]?.focus({ preventScroll: true }))
}

function close() {
  giveFocusBack()
  isOpen.value = false
  if (closeOpenMenu === close) closeOpenMenu = null
}

// From a menu to its trigger.
function giveFocusBack() {
  const focusInside = dropdownRef.value?.contains(document.activeElement) ?? false
  if (props.menu && isOpen.value && focusInside && triggerRef.value) focusableIn(triggerRef.value)[0]?.focus({ preventScroll: true })
}

const modalAround = () => triggerRef.value?.closest<HTMLElement>('[aria-modal="true"]') ?? null

const items = () => (dropdownRef.value ? focusableIn(dropdownRef.value) : [])

function toggle() {
  if (isOpen.value) close()
  else open()
}

// On a pick the focus goes back before the item does anything: a dialog it opens
// returns the focus to what had it, and the item is gone by then.
function handlePick(event: MouseEvent) {
  if (dropdownRef.value?.contains(event.target as Node)) giveFocusBack()
}

function handleOutside(event: MouseEvent) {
  if (triggerRef.value?.contains(event.target as Node)) return
  if (dropdownRef.value?.contains(event.target as Node)) return
  close()
  if (modalAround()) swallowPress(event)
}

// Keeps a press from everyone else: its mousedown, and the click it ends in.
function swallowPress(event: MouseEvent) {
  event.preventDefault()
  event.stopPropagation()
  const swallowClick = (click: MouseEvent) => {
    click.preventDefault()
    click.stopPropagation()
  }
  window.addEventListener('click', swallowClick, { capture: true, once: true })
  // Let go elsewhere, it ends in no click: the next one isn't its.
  window.addEventListener('mouseup', () => setTimeout(() => window.removeEventListener('click', swallowClick, true)), { once: true })
}

// Escape closes the open menu and nothing else: caught before the page's own
// Escape handlers (the preview closes on it, a modal too), which don't get it.
function handleKey(event: KeyboardEvent) {
  if (event.key === 'Escape') close()
  else if (!props.menu || !moveFocus(event.key)) return
  event.preventDefault()
  event.stopPropagation()
}

// Moves the focus through the items of a menu; false for a key that doesn't.
function moveFocus(key: string): boolean {
  // Back to the trigger, from where Tab then goes on as usual.
  if (key === 'Tab') close()
  const all = items()
  const current = all.indexOf(document.activeElement as HTMLElement)
  const target = { ArrowDown: (current + 1) % all.length, ArrowUp: (Math.max(current, 0) - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[key]
  if (target === undefined) return false
  all[target]?.focus()
  return true
}

// Scrolling inside the menu itself is fine; anything else moving leaves it behind.
function handleScroll(event: Event) {
  if (event.target instanceof Node && dropdownRef.value?.contains(event.target)) return
  close()
}

function listenWhileOpen(listening: boolean) {
  const change = listening ? window.addEventListener : window.removeEventListener
  change('mousedown', handleOutside as EventListener, true)
  change('click', handlePick as EventListener, true)
  change('keydown', handleKey as EventListener, true)
  change('scroll', handleScroll, true)
  change('resize', close)
}

watch(isOpen, listenWhileOpen)

onUnmounted(() => {
  listenWhileOpen(false)
  if (closeOpenMenu === close) closeOpenMenu = null
})

// For a trigger that is driven from code as well (AppSelect's keyboard).
defineExpose({ open, close, isOpen })
</script>

<template>
  <div ref="triggerRef" v-bind="attrs">
    <slot name="trigger" :toggle="toggle" :is-open="isOpen" />
  </div>

  <Teleport :to="layer">
    <Transition name="dropdown">
      <div
        v-if="isOpen"
        ref="dropdownRef"
        :role="menu ? 'menu' : undefined"
        class="fixed z-[200] min-w-40 overflow-y-auto bg-zinc-900 border border-zinc-700 rounded-xl shadow-xl py-1"
        :style="placement"
        @click="close"
      >
        <slot :close="close" />
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.dropdown-enter-active,
.dropdown-leave-active {
  transition: opacity 0.1s ease, transform 0.1s ease;
}
.dropdown-enter-from,
.dropdown-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
