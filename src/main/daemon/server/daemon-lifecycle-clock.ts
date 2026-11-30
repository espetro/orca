import { unrefTimer } from '../../../shared/timers/unref-timer'

/** Unrefs lifecycle timers so ownership polling does not keep the daemon alive. */
export function createDaemonLifecycleClock(): {
  setTimeout: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>
  clearTimeout: (handle: unknown) => void
  now: () => number
} {
  return {
    setTimeout: (callback, delayMs) => {
      const timer = setTimeout(callback, delayMs)
      unrefTimer(timer)
      return timer
    },
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    now: () => Date.now()
  }
}
