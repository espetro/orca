import { watch, type FSWatcher } from 'node:fs'
import { basename, dirname } from 'node:path'
import type { DaemonReadyIdentity } from '../endpoint/identity/daemon-ready-identity'
import { readDirectDaemonReadyIdentity } from './daemon-direct-ready-identity'
import type { DaemonChildSpawnOptions } from './daemon-launched-child-spawn'

/** Watches the pid artifact directory because direct native daemons have no readiness IPC. */
export function watchDirectDaemonReadyIdentity(
  options: DaemonChildSpawnOptions,
  onReady: (identity: DaemonReadyIdentity) => void,
  onError: (error: Error) => void
): FSWatcher {
  const checkReadinessArtifact = (): void => {
    const identity = readDirectDaemonReadyIdentity(options)
    if (identity) {
      onReady(identity)
    }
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
