// Lazy-load offline launch and remote pairing modules so local CLI calls skip those dependencies (#60342).
export const loadWebSocketTransport = async () => {
  // scriptc: a module namespace is not width-coerced to the transport record; return the same functions as a literal.
  const transport = await import('./connection/websocket-transport.js')
  return {
    sendWebSocketRequest: transport.sendWebSocketRequest,
    sendWebSocketRequestWithStatusPreflight: transport.sendWebSocketRequestWithStatusPreflight
  }
}

export const loadOpenLocalOrca = async () =>
  (await import('./app-launch/open-local-orca.js')).openLocalOrca

export const loadResolveRemoteConnection = async () =>
  (await import('./pairing/runtime-remote-pairing.js')).resolveRemoteConnection

export const loadRemoteRuntimeCompatGate = async () =>
  (await import('./connection/remote-runtime-compat-gate.js')).RemoteRuntimeCompatGate

export const loadRecordRuntimeEnvironmentUsage = async () =>
  (await import('../../shared/remote-runtime/host-store/runtime-environment-usage-record.js'))
    .recordRuntimeEnvironmentUsage
