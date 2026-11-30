export function remainingDaemonRequestTimeoutMs(
  deadlineMs: number | undefined
): number | undefined {
  return deadlineMs === undefined ? undefined : Math.max(1, deadlineMs - Date.now())
}

// A read ahead of teardown gets at most a quarter of what remains, leaving the rest for checkpoint and kill.
export function teardownReadBudgetMs(capMs: number, deadlineMs: number | undefined): number {
  return Math.floor(
    Math.min(capMs, deadlineMs === undefined ? capMs : (deadlineMs - Date.now()) * 0.25)
  )
}

// The caller's wait is bounded without cancelling durable work, which keeps running and committing.
export async function awaitDaemonWorkWithinCallerDeadline(
  work: Promise<void>,
  deadlineMs: number
): Promise<boolean> {
  return (await awaitDaemonValueWithinCallerDeadline(work, deadlineMs)).completed
}

export async function awaitDaemonValueWithinCallerDeadline<T>(
  work: Promise<T>,
  deadlineMs: number
): Promise<{ completed: true; value: T } | { completed: false }> {
  void work.catch(() => {})
  // scriptc: a manual race keeps the same first-settlement semantics where generic Promise.race entries are not lowered.
  return await new Promise<{ completed: true; value: T } | { completed: false }>(
    (resolve, reject) => {
      let settled = false
      const timer = setTimeout(
        () => {
          if (!settled) {
            settled = true
            resolve({ completed: false })
          }
        },
        Math.max(1, deadlineMs - Date.now())
      )
      timer.unref?.()
      work.then(
        (value) => {
          if (!settled) {
            settled = true
            clearTimeout(timer)
            resolve({ completed: true, value })
          }
        },
        (error: unknown) => {
          if (!settled) {
            settled = true
            clearTimeout(timer)
            reject(error)
          }
        }
      )
    }
  )
}
