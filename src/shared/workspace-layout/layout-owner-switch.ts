// Centralize ORCA_LAYOUT_OWNER so all branch points are searchable; main enables the dark path.
// Off in shipped builds; remove with the old path in phase F.

/** Substituted by electron.vite.config.ts; absent (off) in tests, the CLI and the web client. */
declare const ORCA_LAYOUT_OWNER: 'window' | 'main' | undefined

export const ORCA_LAYOUT_OWNER_IS_MAIN = (() => {
  // scriptc: a short-circuiting `&&` still reads the injected global; the if preserves Node's missing-global behavior.
  // oxlint-disable-next-line unicorn/no-typeof-undefined -- undeclared outside electron-vite builds; a bare read throws.
  if (typeof ORCA_LAYOUT_OWNER === 'undefined') {
    return false
  }
  return ORCA_LAYOUT_OWNER === 'main'
})()
