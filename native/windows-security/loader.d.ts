import type * as WindowsSecurityModule from './index'

export type WindowsSecurityAddon = typeof WindowsSecurityModule
export type WindowsSecurity = {
  addon: Omit<WindowsSecurityAddon, 'currentUserSid'>
  userSid: string
  modulePath?: string
}

export function prepareWindowsSecurityAddon(raw: WindowsSecurityAddon): WindowsSecurity
export function trustedPackagePath(resolved: string, roots: readonly string[]): string
export function trustedPackagePathAsync(resolved: string, roots: readonly string[]): Promise<string>
export function createWindowsSecurityLoader(options: {
  stagedFilename: string
  moduleFile: string
  moduleDirectory: string
}): {
  loadOnce(): WindowsSecurity | { error: string }
  loadOnceAsync(): Promise<WindowsSecurity | { error: string }>
}
