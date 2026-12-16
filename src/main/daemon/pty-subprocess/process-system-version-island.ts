// scriptc: process.getSystemVersion stays inside embedded Node; only its string crosses.
import { release } from 'node:os'

type ProcessWithSystemVersion = NodeJS.Process & { getSystemVersion?: () => string }

export function readProcessSystemVersion(): string {
  const proc: ProcessWithSystemVersion = process
  return typeof proc.getSystemVersion === 'function' ? proc.getSystemVersion() : release()
}
