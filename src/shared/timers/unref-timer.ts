/** Let the process exit while `timer` is pending; DOM/native builds may expose no unref method. */
export function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  if ((typeof timer === 'object' && timer !== null) || typeof timer === 'function') {
    const unref = Reflect.get(timer, 'unref')
    if (typeof unref === 'function') {
      Reflect.apply(unref, timer, [])
    }
  }
}
