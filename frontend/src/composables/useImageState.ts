import { ref, watch } from 'vue'

// Whether an image's address has answered. A new address gets its own try.
export function useImageState(source: () => string) {
  const state = ref<'loading' | 'loaded' | 'failed'>('loading')
  watch(source, () => { state.value = 'loading' })
  return state
}
