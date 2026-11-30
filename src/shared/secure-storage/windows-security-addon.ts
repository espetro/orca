import { dirname } from 'node:path'
import type * as WindowsSecurityModule from '@orca/windows-security'
import {
  createWindowsSecurityLoader,
  prepareWindowsSecurityAddon,
  type WindowsSecurity
} from '@orca/windows-security/loader.js'
import { ORCAD_WINDOWS_SECURITY_FILENAME } from '../remote-runtime/orcad-distribution/orcad-artifacts.ts'

export type WindowsSecurityAddon = typeof WindowsSecurityModule
export type { WindowsSecurity }
export { trustedPackagePath, trustedPackagePathAsync } from '@orca/windows-security/loader.js'

/** FILE_ALL_ACCESS, what SDDL prints as `FA`. */
export const WINDOWS_FILE_ALL_ACCESS = 0x1f01ff
/** FILE_GENERIC_READ | FILE_GENERIC_EXECUTE, what icacls calls `(RX)`. */
export const WINDOWS_FILE_READ_EXECUTE = 0x1200a9

// scriptc: ESM emission has no module filename; Windows-only package resolution can start at the executable entry there.
const runtimeModuleFile =
  typeof module !== 'undefined' && typeof module.filename === 'string'
    ? module.filename
    : (process.argv[1] ?? process.cwd())
const loader = createWindowsSecurityLoader({
  stagedFilename: ORCAD_WINDOWS_SECURITY_FILENAME,
  moduleFile: runtimeModuleFile,
  moduleDirectory: dirname(runtimeModuleFile)
})

let loaded: WindowsSecurity | { error: string } | null = null

/** Load orcad’s staged binary at its slot root; desktop/CLI packages must resolve inside the app. */
export function loadWindowsSecurity(): WindowsSecurity | { error: string } {
  loaded ??= loader.loadOnce()
  return loaded
}

let loading: Promise<WindowsSecurity | { error: string }> | undefined

export async function loadWindowsSecurityAsync(): Promise<WindowsSecurity | { error: string }> {
  if (loaded) {
    return loaded
  }
  loading ??= loader.loadOnceAsync()
  try {
    const result = await loading
    loaded ??= result
    return loaded
  } finally {
    loading = undefined
  }
}

/** Wrap fake addons identically to production; null simulates a load failure with `loadError`. */
export function setWindowsSecurityForTests(
  addon: WindowsSecurityAddon | null,
  loadError = 'disabled for tests'
): void {
  loaded = addon ? prepareWindowsSecurityAddon(addon) : { error: loadError }
}

export function resetWindowsSecurityLoadForTests(): void {
  loaded = null
}
