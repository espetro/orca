import { defineMethod } from '../../core'
import { getRemoteServerUpdaterSnapshot } from '../../../hosts/management/remote-server-updater'
import { getPublishedHostDescriptor } from '../../../hosts/platform-probe/host-descriptor'
import { StatusGetParams } from '../../../../../shared/rpc-contract/host-management/status-params'
import { readHostMachineWithin } from '../../../hosts/platform-probe/runtime-host-machine'
import { MACHINE_NAME_PUBLISH_WAIT_MS } from '../../../hosts/platform-probe/runtime-machine-name'
import { markCacheableRpcResult } from '../../responses/rpc-response-serialization'

const fullStatusCache = new WeakMap<object, { value: Promise<unknown> }>()

type CliProjectionCacheEntry = {
  runtimeId: unknown
  graphStatus: unknown
  authoritativeWindowId: unknown
  desktopWindowStatus: unknown
  degradations: unknown
  remoteControl: unknown
  appVersion: unknown
  remoteUpdateSupport: unknown
  capabilities: unknown
  projection: unknown
}

const cliProjectionCache = new WeakMap<object, CliProjectionCacheEntry[]>()

function jsonValuesEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true
  }
  if (typeof left !== 'object' || left === null || typeof right !== 'object' || right === null) {
    return false
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => jsonValuesEqual(value, right[index]))
    )
  }
  const leftEntries = Object.entries(left)
  const rightEntries = Object.entries(right)
  return (
    leftEntries.length === rightEntries.length &&
    leftEntries.every(([key, value]) => {
      const rightEntry = rightEntries.find(([rightKey]) => rightKey === key)
      return rightEntry !== undefined && jsonValuesEqual(value, rightEntry[1])
    })
  )
}

function sameCliProjection(
  entry: CliProjectionCacheEntry,
  status: Omit<CliProjectionCacheEntry, 'projection'>
) {
  return (
    entry.capabilities === status.capabilities &&
    jsonValuesEqual(entry.runtimeId, status.runtimeId) &&
    jsonValuesEqual(entry.graphStatus, status.graphStatus) &&
    jsonValuesEqual(entry.authoritativeWindowId, status.authoritativeWindowId) &&
    jsonValuesEqual(entry.desktopWindowStatus, status.desktopWindowStatus) &&
    jsonValuesEqual(entry.degradations, status.degradations) &&
    jsonValuesEqual(entry.remoteControl, status.remoteControl) &&
    jsonValuesEqual(entry.appVersion, status.appVersion) &&
    jsonValuesEqual(entry.remoteUpdateSupport, status.remoteUpdateSupport)
  )
}

export const STATUS_METHODS = [
  defineMethod({
    name: 'status.get',
    permission: 'workspace',
    params: StatusGetParams,
    handler: async (params, { runtime, pairedDeviceId }) => {
      // Why: a liveness probe needs only an answer; the full status is ~12 KB on every idle probe.
      if (params.probe === true) {
        return { runtimeId: runtime.getRuntimeId(), graphStatus: runtime.getGraphStatus() }
      }
      const projectCliStatus = (
        status: ReturnType<typeof runtime.getStatus> & {
          appVersion: Awaited<ReturnType<typeof getRemoteServerUpdaterSnapshot>>['appVersion']
          remoteUpdateSupport: Awaited<ReturnType<typeof getRemoteServerUpdaterSnapshot>>['support']
        }
      ) => {
        // scriptc: structural comparison avoids allocating and hashing a large cache key on every
        // probe; the large frozen capabilities array still compares by identity. Reuse is exact, not time-based.
        const cacheInput = {
          runtimeId: status.runtimeId,
          graphStatus: status.graphStatus,
          authoritativeWindowId: status.authoritativeWindowId,
          desktopWindowStatus: status.desktopWindowStatus,
          degradations: status.degradations,
          remoteControl: status.remoteControl,
          appVersion: status.appVersion,
          remoteUpdateSupport: status.remoteUpdateSupport,
          capabilities: status.capabilities
        }
        let runtimeProjections = cliProjectionCache.get(runtime)
        if (!runtimeProjections) {
          runtimeProjections = []
          cliProjectionCache.set(runtime, runtimeProjections)
        }
        const cachedProjection = runtimeProjections.find((entry) =>
          sameCliProjection(entry, cacheInput)
        )
        if (cachedProjection) {
          return cachedProjection.projection
        }
        const projection = markCacheableRpcResult({
          runtimeId: status.runtimeId,
          graphStatus: status.graphStatus,
          authoritativeWindowId: status.authoritativeWindowId,
          desktopWindowStatus: status.desktopWindowStatus,
          capabilities: status.capabilities,
          ...(status.degradations ? { degradations: status.degradations } : {}),
          ...(status.remoteControl !== undefined ? { remoteControl: status.remoteControl } : {}),
          appVersion: status.appVersion,
          remoteUpdateSupport: status.remoteUpdateSupport
        })
        runtimeProjections.unshift({ ...cacheInput, projection })
        if (runtimeProjections.length > 32) {
          runtimeProjections.length = 32
        }
        return projection
      }
      if (params.view === 'cli') {
        const snapshot = await getRemoteServerUpdaterSnapshot(runtime.getRuntimeId())
        return projectCliStatus({
          ...runtime.getStatus(),
          appVersion: snapshot.appVersion,
          remoteUpdateSupport: snapshot.support
        })
      }
      const buildStatus = async () => {
        // Bound friendly-name waiting below the CLI status timeout; slow lookup falls back to hostname, never host-down.
        // Hardware shares that bound; a slow first probe omits hostMachine until a later read.
        const [, hostMachine] = await Promise.all([
          runtime.machineNameReady(),
          readHostMachineWithin(MACHINE_NAME_PUBLISH_WAIT_MS)
        ])
        const snapshot = await getRemoteServerUpdaterSnapshot(runtime.getRuntimeId())
        const hostDescriptor = getPublishedHostDescriptor(runtime.getRuntimeId())
        return markCacheableRpcResult({
          ...runtime.getStatus(),
          ...(hostDescriptor ? { hostDescriptor } : {}),
          ...(hostMachine ? { hostMachine } : {}),
          ...(pairedDeviceId ? { pairedDeviceId } : {}),
          appVersion: snapshot.appVersion,
          remoteUpdateSupport: snapshot.support
        })
      }
      const readFullStatus = async () => {
        // Concurrent callers share only work already in flight; a settled status is never replayed.
        if (pairedDeviceId) {
          return await buildStatus()
        }
        const cached = fullStatusCache.get(runtime)
        if (cached) {
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: entries are written only from buildStatus in this handler.
          return cached.value as ReturnType<typeof buildStatus>
        }
        const value = buildStatus()
        fullStatusCache.set(runtime, { value })
        try {
          return await value
        } finally {
          if (fullStatusCache.get(runtime)?.value === value) {
            fullStatusCache.delete(runtime)
          }
        }
      }
      return await readFullStatus()
    }
  })
]
