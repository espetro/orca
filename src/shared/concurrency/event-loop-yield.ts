type ImmediateGlobal = typeof globalThis & {
  setImmediate?: (callback: () => void) => unknown
}

function isVitestEnvironment(): boolean {
  return typeof process !== 'undefined' && process.env?.VITEST === 'true'
}

/** Yields to another runnable task. */
export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    // Vitest fake timers cannot advance MessageChannel tasks.
    if (isVitestEnvironment()) {
      globalThis.setTimeout(resolve, 0)
      return
    }

    const setImmediate = (globalThis as ImmediateGlobal).setImmediate
    if (typeof window === 'undefined' && setImmediate) {
      setImmediate(resolve)
      return
    }

    // scriptc: MessageChannel has no lowering; a zero timeout preserves the yield contract.
    globalThis.setTimeout(resolve, 0)
  })
}
