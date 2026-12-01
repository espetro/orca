/** Reads the host JSON raw-json intrinsics in the island, whose JSON object exposes them. */
export function rawJsonText(value: unknown): string | null {
  const isRawJSON = (JSON as { isRawJSON?: (candidate: unknown) => boolean }).isRawJSON
  if (!isRawJSON?.(value)) {
    return null
  }
  const rawJSON = (value as { rawJSON?: unknown }).rawJSON
  return typeof rawJSON === 'string' ? rawJSON : null
}
