import type { ShellHydrationFailureReason } from '../../../shared/shell/launch/shell-path-hydration-types'

/** Telemetry result shared by resolution sites and schema. */
export type HydrationResult =
  | { ok: true; segments: string[]; failureReason: 'none' }
  | {
      ok: false
      segments: []
      failureReason: Exclude<ShellHydrationFailureReason, 'none'>
    }
