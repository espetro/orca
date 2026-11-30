import { unrefTimer } from '../../../shared/timers/unref-timer'

/** Waits for `work`, but never longer than `ms`: a disk that never answers must not hold shutdown. */
export async function waitAtMost(work: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    let finished = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (): void => {
      if (finished) {
        return
      }
      finished = true
      if (timer !== undefined) {
        clearTimeout(timer)
      }
      resolve()
    }
    // scriptc: heterogeneous Promise.race is not lowered; this is the same first-settlement race.
    void (async () => {
      try {
        await work
      } catch {}
      finish()
    })()
    timer = setTimeout(finish, ms)
    unrefTimer(timer)
  })
}
