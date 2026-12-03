<script setup lang="ts">
// A field for a whole number from 1 up that is typed, not stepped: a year, a
// season's length. Only digits get in (none in front that would be a 0), as many
// as it has room for — also from what is pasted —, and a phone shows its number pad. It holds text: '' for nothing, and a number may still be too
// short while it's typed — whoever takes it decides. AppStepper is for a number
// that mostly changes by one. Other attributes and listeners go to the field.
const text = defineModel<string>({ required: true })

const props = defineProps<{
  digits: number // at most
  label: string // names it for screen readers
}>()

function takeDigits(field: HTMLInputElement) {
  field.value = field.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, props.digits)
  text.value = field.value
}
</script>

<template>
  <input
    :value="text"
    type="text"
    inputmode="numeric"
    :aria-label="label"
    autocomplete="off"
    class="tabular-nums"
    @input="takeDigits($event.target as HTMLInputElement)"
  />
</template>
