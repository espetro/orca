import { defineMethod } from '../../core'
import { getRemoteServerUpdaterSnapshot } from '../../../hosts/management/remote-server-updater'
import { getPublishedHostDescriptor } from '../../../hosts/platform-probe/host-descriptor'
import { StatusGetParams } from '../../../../../shared/rpc-contract/host-management/status-params'
import { readHostMachineWithin } from '../../../hosts/platform-probe/runtime-host-machine'
import { MACHINE_NAME_PUBLISH_WAIT_MS } from '../../../hosts/platform-probe/runtime-machine-name'
import { markCacheableRpcResult } from '../../responses/rpc-response-serialization'

const fullStatusCache = new WeakMap<object, { value: Promise<unknown> }>()
const cliProjectionCache = new WeakMap<object, Map<string, unknown>>()
const capabilityArrayIds = new WeakMap<object, number>()
let nextCapabilityArrayId = 0

function capabilityArrayId(capabilities: unknown): string {
  if (typeof capabilities !== 'object' || capabilities === null) {
    return 'none'
  }
  let id = capabilityArrayIds.get(capabilities)
  if (id === undefined) {
    nextCapabilityArrayId += 1
    id = nextCapabilityArrayId
    capabilityArrayIds.set(capabilities, id)
  }
  return `a${id}`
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
        // Every included scalar/small object is part of the key; the large frozen capabilities
        // array is keyed by identity. Reuse is exact, not time-based.
        const projectionKey = `${JSON.stringify([
          status.runtimeId,
          status.graphStatus,
          status.authoritativeWindowId,
          status.desktopWindowStatus,
          status.degradations,
          status.remoteControl,
          status.appVersion,
          status.remoteUpdateSupport
        ])}|${capabilityArrayId(status.capabilities)}`
        let runtimeProjections = cliProjectionCache.get(runtime)
        if (!runtimeProjections) {
          runtimeProjections = new Map()
          cliProjectionCache.set(runtime, runtimeProjections)
        }
        const cachedProjection = runtimeProjections.get(projectionKey)
        if (cachedProjection) {
          return cachedProjection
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
        if (runtimeProjections.size >= 32) {
          runtimeProjections.clear()
        }
        runtimeProjections.set(projectionKey, projection)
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
