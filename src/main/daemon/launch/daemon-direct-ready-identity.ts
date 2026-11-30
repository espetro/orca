import { existsSync, readFileSync } from 'node:fs'
import {
  parseDaemonReadyIdentity,
  type DaemonReadyIdentity
} from '../endpoint/identity/daemon-ready-identity'
import { parseDaemonPidFile } from '../endpoint/identity/daemon-pid-file-parse'
import type { DaemonChildSpawnOptions } from './daemon-launched-child-spawn'

/** Reads a direct native daemon's pid artifact after endpoint publication. */
export function readDirectDaemonReadyIdentity(
  options: DaemonChildSpawnOptions
): DaemonReadyIdentity | null {
  if (
    !existsSync(options.socketPath) ||
    !existsSync(options.tokenPath) ||
    !existsSync(options.pidPath)
  ) {
    return null
  }
  try {
    const parsed = parseDaemonPidFile(readFileSync(options.pidPath, 'utf8'))
    if (!parsed || parsed.launchNonce !== options.launchNonce || parsed.startedAtMs === null) {
      return null
    }
    return parseDaemonReadyIdentity({
      pid: parsed.pid,
      startedAtMs: parsed.startedAtMs,
      ...(parsed.linuxStartTicks && parsed.bootId
        ? { linuxStartTicks: parsed.linuxStartTicks, bootId: parsed.bootId }
        : {})
    })
  } catch {
    return null
  }
}
