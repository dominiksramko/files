<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import AppIcon from '@/components/ui/AppIcon.vue'
import { useMenuOverPage } from '@/composables/useMenuOverPage'
import type { IconName } from '@/utils/icons'
import { debounce } from '@/utils/debounce'
import { pointerMenuPosition, submenuPosition, type MenuPosition, type TriggerBox } from '@/utils/menuPlacement'

export interface ContextMenuItem {
  heading?: string // only names the items after it
  label?: string
  icon?: IconName
  danger?: boolean
  separator?: boolean
  action?: () => void
  submenu?: ContextMenuItem[] // opens these beside it, in place of an action
}

// x, y: where the pointer asked for the menu. openedBy: for a submenu, which this
// component draws by itself, the item that it belongs to.
const props = defineProps<{
  x: number
  y: number
  items: ContextMenuItem[]
  openedBy?: TriggerBox
}>()

const emit = defineEmits<{ close: [] }>()

const menuRef = ref<HTMLElement | null>(null)
const position = ref<MenuPosition>({ left: props.x, top: props.y })

// ── Submenu ─────────────────────────────────────────────────────────────────
// Opened by pointing at its item, or by a click on it (a finger, the keyboard).
const submenu = ref<{ index: number; openedBy: TriggerBox } | null>(null)

// The way from an item to its submenu may lead over the items next to it: those
// close it only when the pointer stays on them.
const closeSubmenuSoon = debounce(() => { submenu.value = null }, 300)

function openSubmenu(index: number, event: Event) {
  closeSubmenuSoon.cancel()
  if (submenu.value?.index === index) return
  submenu.value = { index, openedBy: (event.currentTarget as HTMLElement).getBoundingClientRect() }
}

function pointAt(item: ContextMenuItem, index: number, event: Event) {
  if (item.submenu) openSubmenu(index, event)
  else if (submenu.value) closeSubmenuSoon()
}

function pick(item: ContextMenuItem, index: number, event: Event) {
  if (item.submenu) openSubmenu(index, event)
  else item.action?.()
}

// ── Closing ─────────────────────────────────────────────────────────────────
// A submenu closes with the menu it's in: a press on that one is none elsewhere.
const closesByItself = !props.openedBy

useMenuOverPage({ isOpen: () => closesByItself, parts: () => [menuRef.value], close: () => emit('close') })

// Escape closes the menu and nothing behind it, such as a preview or a modal.
function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  emit('close')
}

onMounted(() => {
  if (closesByItself) document.addEventListener('keydown', onKeydown)
  const menu = menuRef.value!
  const size = menu.getBoundingClientRect()
  const windowSize = { width: window.innerWidth, height: window.innerHeight }
  position.value = props.openedBy
    ? submenuPosition(props.openedBy, size, windowSize, menu.querySelector('button')!.offsetTop + menu.clientTop)
    : pointerMenuPosition(props, size, windowSize)
})

onUnmounted(() => {
  document.removeEventListener('keydown', onKeydown)
  closeSubmenuSoon.cancel()
})
</script>

<template>
  <div
    ref="menuRef"
    class="pointer-events-auto fixed z-[70] bg-zinc-900 border border-zinc-700 rounded-xl shadow-2xl py-1 min-w-44"
    :style="{ left: position.left + 'px', top: position.top + 'px' }"
  >
    <template v-for="(item, index) in items" :key="index">
      <div v-if="item.separator" class="my-1 border-t border-zinc-800" />
      <p v-else-if="item.heading" class="px-3 pb-1 pt-1.5 text-xs text-zinc-400">{{ item.heading }}</p>
      <button
        v-else
        :class="[
          'w-full text-left px-3 py-1.5 text-sm transition-colors flex items-center gap-2.5',
          item.danger
            ? 'text-red-400 hover:bg-red-950/60 hover:text-red-300'
            : 'text-zinc-200 hover:bg-zinc-800',
          submenu?.index === index && 'bg-zinc-800',
        ]"
        :aria-expanded="item.submenu ? submenu?.index === index : undefined"
        @mouseenter="pointAt(item, index, $event)"
        @click="pick(item, index, $event)"
      >
        <AppIcon v-if="item.icon" :name="item.icon" class="size-4 shrink-0" />
        <span>{{ item.label }}</span>
        <AppIcon v-if="item.submenu" name="chevronRight" class="-mr-1 ml-auto size-4 shrink-0 text-zinc-400" />
      </button>
      <!-- Inside this menu, so a press in it is none outside; it closes with it. -->
      <ContextMenu
        v-if="item.submenu && submenu?.index === index"
        :x="submenu.openedBy.right"
        :y="submenu.openedBy.top"
        :items="item.submenu"
        :opened-by="submenu.openedBy"
        @mouseenter="closeSubmenuSoon.cancel()"
      />
    </template>
  </div>
</template>
