import { watch, type FSWatcher } from 'node:fs'
import { access, readFile } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import {
  parseDaemonReadyIdentity,
  type DaemonReadyIdentity
} from '../endpoint/identity/daemon-ready-identity'
import { parseDaemonPidFile } from '../endpoint/identity/daemon-pid-file-parse'
import type { DaemonChildSpawnOptions } from './daemon-launched-child-spawn'

async function readDirectDaemonReadyIdentity(
  options: DaemonChildSpawnOptions
): Promise<DaemonReadyIdentity | null> {
  try {
    await Promise.all([
      access(options.socketPath),
      access(options.tokenPath),
      access(options.pidPath)
    ])
    const parsed = parseDaemonPidFile(await readFile(options.pidPath, 'utf8'))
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

/** Watches the pid artifact directory because direct native daemons have no readiness IPC. */
export function watchDirectDaemonReadyIdentity(
  options: DaemonChildSpawnOptions,
  onReady: (identity: DaemonReadyIdentity) => void,
  onError: (error: Error) => void
): FSWatcher {
  const checkReadinessArtifact = (): void => {
    void readDirectDaemonReadyIdentity(options).then((identity) => {
      if (identity) {
        onReady(identity)
      }
    })
  }
  const pidFileName = basename(options.pidPath)
  const watcher = watch(dirname(options.pidPath), { persistent: false }, (_event, fileName) => {
    if (!fileName || fileName === pidFileName) {
      checkReadinessArtifact()
    }
  })
  watcher.on('error', onError)
  checkReadinessArtifact()
  return watcher
}
