// scriptc: process.getSystemVersion stays inside embedded Node; only its string crosses.
import { release } from 'node:os'

export function readProcessSystemVersion(): string {
  const getSystemVersion = (process as NodeJS.Process & { getSystemVersion?: () => string })
    .getSystemVersion
  return typeof getSystemVersion === 'function' ? getSystemVersion.call(process) : release()
}
