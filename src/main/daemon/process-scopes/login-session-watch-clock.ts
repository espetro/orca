import { unrefTimer } from '../../../shared/timers/unref-timer'

export type LoginSessionWatchClock = {
  setTimeout(callback: () => void, delayMs: number): unknown
  clearTimeout(handle: unknown): void
  now(): number
}

export function createLoginSessionWatchClock(): LoginSessionWatchClock {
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
