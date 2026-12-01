type MaybeUnrefTimer = { unref?: () => void }

/** Let the process exit while `timer` is pending; DOM/native builds may expose no unref method. */
export function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  if ((typeof timer === 'object' && timer !== null) || typeof timer === 'function') {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the object/function check above makes the optional property read safe.
    const unref = (timer as MaybeUnrefTimer).unref
    if (typeof unref === 'function') {
      unref.call(timer)
    }
  }
}
