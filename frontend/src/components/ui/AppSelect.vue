<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, useId, watch } from 'vue'
import { debounce } from '@/utils/debounce'
import AppDropdown from '@/components/ui/AppDropdown.vue'
import AppIcon from '@/components/ui/AppIcon.vue'

defineOptions({ inheritAttrs: false })

// A select drawn by the app, not the browser: a button that shows the chosen
// option and opens the list of them (AppDropdown: over everything, upwards
// when there's no room below). Other attributes — class, aria-label — go to
// the button. The list is as wide as its options need, from the button's left edge
// on; align="right" for a narrow button at the right of the page, where they would
// be cut short. subtle: no more than small text, for something that is rarely changed
// (a file's encoding); heading says over the list what it's about, and the slot
// "selected" what to show in place of the option's label.
//
// From the keyboard it works as ARIA describes a select-only combobox. The
// button keeps the focus the whole time (so a modal's focus trap is none the
// wiser) and says which option the keys are on (aria-activedescendant). Closed:
// arrows, Enter, Space, Home, End and letters open it, the letters at the option
// that starts with them — nothing is picked by a stray key. Open: arrows, Home,
// End, Page Up and Down and letters move, Enter, Space, Tab and Alt+↑ pick,
// Escape closes without picking.
const props = defineProps<{
  modelValue: string | number
  options: { label: string; value: string | number }[]
  disabled?: boolean
  align?: 'left' | 'right'
  subtle?: boolean
  heading?: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string | number]
}>()

const dropdown = ref<InstanceType<typeof AppDropdown> | null>(null)
const listId = useId()
const optionId = (index: number) => `${listId}-option-${index}`

const isOpen = computed(() => dropdown.value?.isOpen ?? false)
const selectedIndex = computed(() => props.options.findIndex((option) => option.value === props.modelValue))
const selectedLabel = computed(() => props.options[selectedIndex.value]?.label ?? '')

// The option the keyboard (or the pointer) is on while the list is open: kept
// by its value, as the options may change meanwhile.
const activeValue = ref<string | number | null>(null)
const activeIndex = computed(() => {
  const index = props.options.findIndex((option) => option.value === activeValue.value)
  return index === -1 ? selectedIndex.value : index
})

function moveTo(index: number) {
  if (props.options.length === 0) return
  activeValue.value = props.options[Math.min(props.options.length - 1, Math.max(0, index))]!.value
  // Kept in view in a list long enough to scroll.
  nextTick(() => document.getElementById(optionId(activeIndex.value))?.scrollIntoView?.({ block: 'nearest' }))
}

function open(at = selectedIndex.value) {
  if (props.disabled || isOpen.value) return
  dropdown.value?.open()
  moveTo(at)
}

function close() {
  dropdown.value?.close()
}
watch(() => props.disabled, (disabled) => { if (disabled) close() })

// Some browsers don't give a clicked button the focus (Safari, Firefox on a Mac),
// and without it the keys go elsewhere.
function onClick(event: MouseEvent) {
  (event.currentTarget as HTMLElement).focus({ preventScroll: true })
  if (isOpen.value) close()
  else open()
}

function choose(index: number) {
  const option = props.options[index]
  if (option && option.value !== props.modelValue) emit('update:modelValue', option.value)
  close()
}

// ── Letters: the option that starts with what was typed just now ─────────────
let typed = ''
const forgetTyped = debounce(() => { typed = '' }, 700)
onUnmounted(() => forgetTyped.cancel())

function optionStartingWith(letters: string, from: number): number {
  const count = props.options.length
  for (let step = 0; step < count; step++) {
    const index = (from + step) % count
    if (props.options[index]!.label.toLowerCase().startsWith(letters)) return index
  }
  return -1
}

function typeLetter(letter: string) {
  typed += letter.toLowerCase()
  forgetTyped()
  open()
  // One letter (or the same again) steps on to the next option that starts with
  // it, more of them to the one that starts like that, which may be this one.
  const isOneLetter = [...typed].every((character) => character === typed[0])
  const found = isOneLetter ? optionStartingWith(typed[0]!, activeIndex.value + 1) : optionStartingWith(typed, Math.max(activeIndex.value, 0))
  if (found !== -1) moveTo(found)
}

const PAGE = 10

function onKeydown(event: KeyboardEvent) {
  const { key } = event
  const withAlt = event.altKey && (key === 'ArrowDown' || key === 'ArrowUp') // opens, or picks
  if (props.disabled || event.ctrlKey || event.metaKey || (event.altKey && !withAlt)) return
  const last = props.options.length - 1
  const isLetter = key.length === 1 && key !== ' '

  if (!isOpen.value) {
    if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Enter' || key === ' ') open()
    else if (key === 'Home') open(0)
    else if (key === 'End') open(last)
    else if (isLetter) typeLetter(key)
    else return
    event.preventDefault()
    event.stopPropagation()
    return
  }

  if (key === 'Tab') {
    // Picks, and lets the focus move on — a modal sees to where.
    choose(activeIndex.value)
    return
  }
  // Every other key is the list's, so nothing behind it (a preview's arrows) acts on it.
  event.stopPropagation()
  event.preventDefault()
  if (withAlt && key === 'ArrowUp') choose(activeIndex.value)
  else if (key === 'PageDown') moveTo(activeIndex.value + PAGE)
  else if (key === 'PageUp') moveTo(activeIndex.value - PAGE)
  else if (key === 'ArrowDown') moveTo(activeIndex.value + 1)
  else if (key === 'ArrowUp') moveTo(activeIndex.value - 1)
  else if (key === 'Home') moveTo(0)
  else if (key === 'End') moveTo(last)
  else if (key === 'Enter' || key === ' ') choose(activeIndex.value)
  else if (isLetter) typeLetter(key)
}
</script>

<template>
  <AppDropdown ref="dropdown" match-width :align="align" :class="subtle ? 'min-w-0' : 'w-full min-w-0'">
    <template #trigger>
      <button
        type="button"
        role="combobox"
        :tabindex="disabled ? undefined : 0"
        aria-haspopup="listbox"
        :aria-expanded="isOpen"
        :aria-controls="listId"
        :aria-activedescendant="isOpen && activeIndex >= 0 ? optionId(activeIndex) : undefined"
        :disabled="disabled"
        v-bind="$attrs"
        class="flex items-center rounded-lg text-left disabled:opacity-50 disabled:cursor-not-allowed"
        :class="subtle
          ? ['max-w-full px-2 py-1.5 text-xs transition-colors hover:bg-zinc-800 hover:text-white focus-visible:outline-2 focus-visible:outline-blue-500', isOpen ? 'bg-zinc-800 text-white' : 'text-zinc-400']
          : 'w-full gap-2 bg-zinc-800 border border-zinc-700 px-3 py-1.5 text-sm text-white focus:outline-none focus:border-blue-500'"
        @click="onClick"
        @keydown="onKeydown"
        @keyup.space.prevent
      >
        <span class="min-w-0 flex-1 truncate"><slot name="selected">{{ selectedLabel }}</slot></span>
        <AppIcon v-if="!subtle" name="chevronDown" class="size-4 shrink-0 text-zinc-400 transition-transform" :class="isOpen ? 'rotate-180' : ''" />
      </button>
    </template>

    <!-- The focus stays on the button: a press on the list mustn't take it -->
    <p v-if="heading" class="px-3 pb-1 pt-1.5 text-xs text-zinc-400" aria-hidden="true">{{ heading }}</p>
    <ul :id="listId" role="listbox" @mousedown.prevent>
      <li
        v-for="(option, index) in options"
        :id="optionId(index)"
        :key="String(option.value)"
        role="option"
        :aria-selected="index === selectedIndex"
        class="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm"
        :class="index === activeIndex ? 'bg-zinc-800 text-white' : 'text-zinc-300'"
        @mousemove="activeValue = option.value"
        @click="choose(index)"
      >
        <span class="min-w-0 flex-1 truncate">{{ option.label }}</span>
        <AppIcon v-if="index === selectedIndex" name="check" class="size-4 shrink-0 text-blue-400" />
      </li>
    </ul>
  </AppDropdown>
</template>
