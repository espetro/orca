import { createRequire } from 'node:module'
import type * as WindowsNotifications from '@orca/windows-notifications'

const requireFromMain = createRequire(
  typeof module !== 'undefined' && typeof module.filename === 'string'
    ? module.filename
    : `${process.cwd()}/create-require.cjs`
)

export function isWindowsFocusAssistActive(): boolean {
  if (process.platform !== 'win32') {
    return false
  }
  try {
    const native: typeof WindowsNotifications = requireFromMain('@orca/windows-notifications')
    const profile = native.getFocusAssistState()
    return profile === 1 || profile === 2
  } catch {
    return false
  }
}
