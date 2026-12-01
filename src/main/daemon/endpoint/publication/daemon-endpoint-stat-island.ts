// scriptc: bigint Stats objects stay inside the Node island; decimal strings preserve full inode precision across the boundary.
import { lstatSync, statSync } from 'node:fs'

export type DaemonEndpointStatIdentity = { dev: string; ino: string }

function identity(stats: { dev: bigint; ino: bigint }): DaemonEndpointStatIdentity {
  return { dev: stats.dev.toString(), ino: stats.ino.toString() }
}

export function statDaemonEndpointIdentity(socketPath: string): DaemonEndpointStatIdentity {
  return identity(statSync(socketPath, { bigint: true }))
}

export function lstatDaemonEndpointIdentity(socketPath: string): DaemonEndpointStatIdentity {
  return identity(lstatSync(socketPath, { bigint: true }))
}
