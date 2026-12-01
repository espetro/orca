// Gate main-owned sidebar producers and feed domains on ORCA_SIDEBAR_INPUTS_IS_MAIN; off in shipped builds.
// Instantiate producers conditionally so switch-off builds drop them; register RPCs in SIDEBAR_INPUT_METHODS
// and domains in sidebar-inputs-feed-domains.ts.

/** Substituted by electron.vite.config.ts; absent (off) in tests, the CLI and the web client. */
declare const ORCA_SIDEBAR_INPUTS: 'window' | 'main' | undefined

export const ORCA_SIDEBAR_INPUTS_IS_MAIN = (() => {
  // scriptc: a short-circuiting `&&` still reads the injected global; the if preserves Node's missing-global behavior.
  // oxlint-disable-next-line unicorn/no-typeof-undefined -- undeclared outside electron-vite builds; a bare read throws.
  if (typeof ORCA_SIDEBAR_INPUTS === 'undefined') {
    return false
  }
  return ORCA_SIDEBAR_INPUTS === 'main'
})()
