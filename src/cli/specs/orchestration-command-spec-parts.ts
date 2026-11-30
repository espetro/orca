import type { CommandSpec } from './types'

// scriptc: elementwise concatenation keeps the emitted JS dynamic instead of converting object shapes.
export function combineCommandSpecParts(parts: readonly (readonly CommandSpec[])[]): CommandSpec[] {
  const result: CommandSpec[] = []
  for (const part of parts) {
    for (const item of part) {
      result.push(item)
    }
  }
  return result
}
