/** Returns the same value; the emitted JavaScript keeps it in scriptc's dynamic tier. */
export function scriptcDynamicValue<T>(value: T): T {
  return value
}
