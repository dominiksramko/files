import { watch } from 'vue'

// As long as a double click may take.
export const STEADY_AFTER_MS = 500

// For a button that becomes another one when it's pressed ("Completed", then
// "Watch again"): the second half of a double click isn't meant for that one.
// Returns what runs an action unless `what` the button does has changed in the
// last moment. Pressing a button that stays the same is never held back.
export function useSteadyAction(what: () => unknown) {
  let changedAt = -Infinity
  watch(what, () => { changedAt = Date.now() }, { flush: 'sync' })
  return (run: () => void) => {
    if (Date.now() - changedAt >= STEADY_AFTER_MS) run()
  }
}
