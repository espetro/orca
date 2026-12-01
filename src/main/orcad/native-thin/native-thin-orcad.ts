// Keep this graph intentionally small: scriptc compiles a whole program and the production orcad graph is too large.
import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'

const SOCKET_NAME_LIMIT = 100
const SHORT_SOCKET_ROOT = '/tmp/.orca-daemon-'

type NativeThinOptions = {
  json: boolean
  port: number
  host: string
}

function parseArgs(argv: string[]): NativeThinOptions {
  const valueAfter = (name: string): string | undefined => {
    const index = argv.indexOf(name)
    return index !== -1 ? argv[index + 1] : undefined
  }
  return {
    json: argv.includes('--json'),
    port: Number(valueAfter('--port') ?? '0'),
    host: valueAfter('--host') ?? '127.0.0.1'
  }
}

function userDataPath(): string {
  const explicit = process.env.ORCA_USER_DATA
  if (explicit) {
    return explicit
  }
  const xdg = process.env.XDG_DATA_HOME
  return xdg ? join(xdg, 'Orca') : join(homedir(), '.orca')
}

function ensurePrivateDir(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 })
  chmodSync(path, 0o700)
}

function runtimeSocketPath(root: string, runtimeId: string): string {
  const suffix = runtimeId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 4) || 'rt'
  const name = `o-${process.pid}-${suffix}.sock`
  const preferred = join(root, name)
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\orca-${process.pid}-${suffix}`
  }
  if (preferred.length <= SOCKET_NAME_LIMIT) {
    return preferred
  }
  const uid = process.getuid?.()
  if (uid === undefined) {
    return preferred
  }
  const hash = createHash('sha256').update(root).digest('hex').slice(0, 12)
  const dir = join(`${SHORT_SOCKET_ROOT}${uid}`, hash)
  ensurePrivateDir(`${SHORT_SOCKET_ROOT}${uid}`)
  ensurePrivateDir(dir)
  return join(dir, name)
}

function writeMetadata(root: string, runtimeId: string, endpoint: string, authToken: string): void {
  const metadata = {
    runtimeId,
    pid: process.pid,
    transports: [{ kind: process.platform === 'win32' ? 'named-pipe' : 'unix', endpoint }],
    authToken,
    startedAt: Date.now()
  }
  writeFileSync(join(root, 'orca-runtime.json'), `${JSON.stringify(metadata, null, 2)}\n`, {
    mode: 0o600
  })
}

function statusResult(runtimeId: string): Record<string, unknown> {
  return {
    runtimeId,
    rendererGraphEpoch: 0,
    graphStatus: 'ready',
    authoritativeWindowId: null,
    desktopWindowStatus: 'blocked',
    liveTabCount: 0,
    liveLeafCount: 0,
    appVersion: '0.0.0-scriptc-native',
    hostPlatform: process.platform,
    deviceScope: 'runtime'
  }
}

function responseFor(id: string, runtimeId: string, method: string): Record<string, unknown> {
  if (method !== 'status.get') {
    return {
      id,
      ok: false,
      error: {
        code: 'method_not_found',
        message: `The native Orca core does not implement ${method} yet.`
      },
      _meta: { runtimeId }
    }
  }
  return { id, ok: true, result: statusResult(runtimeId), _meta: { runtimeId } }
}

function handleSocket(socket: Socket, runtimeId: string, authToken: string): void {
  let buffer = ''
  socket.setEncoding('utf8')
  socket.setNoDelay(true)
  socket.on('data', (chunk: string) => {
    buffer += chunk
    for (;;) {
      const newline = buffer.indexOf('\n')
      if (newline === -1) {
        return
      }
      const line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      if (line.trim().length === 0) {
        continue
      }
      let request: Record<string, unknown>
      try {
        const parsed: unknown = JSON.parse(line)
        if (typeof parsed !== 'object' || parsed === null) {
          throw new Error('frame is not an object')
        }
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the object check above establishes the runtime frame shape; property reads below are individually guarded.
        request = parsed as Record<string, unknown>
      } catch {
        socket.write(
          `${JSON.stringify({ id: 'unknown', ok: false, error: { code: 'invalid_request', message: 'Invalid runtime request frame.' }, _meta: { runtimeId } })}\n`
        )
        continue
      }
      const id = typeof request.id === 'string' ? request.id : 'unknown'
      if (request.authToken !== authToken) {
        socket.write(
          `${JSON.stringify({ id, ok: false, error: { code: 'unauthorized', message: 'Invalid runtime auth token.' }, _meta: { runtimeId } })}\n`
        )
        continue
      }
      const method = typeof request.method === 'string' ? request.method : ''
      socket.write(`${JSON.stringify(responseFor(id, runtimeId, method))}\n`)
    }
  })
  socket.on('error', () => socket.destroy())
}

async function listen(server: Server, endpoint: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(endpoint, resolve)
  })
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  const root = userDataPath()
  ensurePrivateDir(root)
  const runtimeId = randomUUID()
  const authToken = randomBytes(32).toString('base64url')
  const endpoint = runtimeSocketPath(root, runtimeId)
  if (process.platform !== 'win32' && existsSync(endpoint)) {
    rmSync(endpoint, { force: true })
  }
  const server = createServer((socket) => handleSocket(socket, runtimeId, authToken))
  await listen(server, endpoint)
  if (process.platform !== 'win32') {
    chmodSync(endpoint, 0o600)
  }
  writeMetadata(root, runtimeId, endpoint, authToken)

  const readiness = {
    type: 'orca_server_ready',
    schemaVersion: 1,
    runtimeId,
    endpoint: null,
    boundEndpoint: null,
    advertisedEndpoint: null,
    managedWslCliReconciliation: 'settled',
    pairing: {
      available: false,
      reason: 'disabled_by_operator',
      guidance: 'The native thin Orca server currently serves local Unix-socket RPC only.'
    }
  }
  if (options.json) {
    process.stdout.write(`${JSON.stringify(readiness)}\n`)
  } else {
    process.stdout.write(`Orca server ready\nPairing unavailable: disabled_by_operator\n`)
  }

  const stop = (): void => {
    server.close(() => process.exit(0))
    for (const socket of sockets) {
      socket.destroy()
    }
  }
  const sockets = new Set<Socket>()
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}

void main().catch((error: unknown) => {
  console.error('orcad: failed to start:', error)
  process.exit(1)
})
