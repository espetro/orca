import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(new URL('..', import.meta.url).pathname)
const libnode =
  process.env.SCRIPTC_LIBNODE ?? resolve(root, '../scriptc/packages/libnode-linux-x64-gnu')
const cli = process.argv[2] ?? '/tmp/orca-cli-native'
const orcad = process.argv[3] ?? '/tmp/orca-orcad-thin-native'
const artifactPath = process.argv[4] ?? '/tmp/orca-native-core-proof.json'

function nativeCommand(command, args, options = {}) {
  return spawnSync(
    '/bin/sh',
    ['-c', 'ulimit -s 32768 2>/dev/null || true; exec "$0" "$@"', command, ...args],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        SCR_SA_PREFAULT: '0',
        SCRIPTC_LIBNODE: libnode,
        ...options.env
      },
      ...options
    }
  )
}

function runNative(command, args, env = {}) {
  const result = nativeCommand(command, args, { env })
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? ''
  }
}

function startOrcad(userData) {
  const child = spawn(
    '/bin/sh',
    ['-c', 'ulimit -s 32768 2>/dev/null || true; exec "$0" "$@"', orcad, '--json'],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        SCR_SA_PREFAULT: '0',
        SCRIPTC_LIBNODE: libnode,
        ORCA_USER_DATA: userData
      }
    }
  )
  return new Promise((resolvePromise, reject) => {
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      reject(new Error(`timed out waiting for orcad readiness: ${stderr}`))
    }, 5000)
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.stdout.on('data', (chunk) => {
      stdout += chunk
      const line = stdout.split('\n').find((entry) => entry.includes('orca_server_ready'))
      if (!line) {
        return
      }
      clearTimeout(timer)
      resolvePromise({
        child,
        readiness: JSON.parse(line),
        stdout: () => stdout,
        stderr: () => stderr
      })
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`orcad exited before readiness with code ${code}: ${stderr}`))
    })
  })
}

function parseStatus(text) {
  return Object.fromEntries(
    text
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const index = line.indexOf(':')
        return [line.slice(0, index), line.slice(index + 1).trim()]
      })
  )
}

const userData = mkdtempSync(join(tmpdir(), 'orca-native-core-proof-'))
let server
try {
  server = await startOrcad(userData)
  const nodeHelp = spawnSync(
    process.execPath,
    [join(root, 'config/scriptc/cli-esm/index.mjs'), '--help'],
    {
      encoding: 'utf8'
    }
  )
  const nativeHelp = runNative(cli, ['--help'])
  const nativeStatus = runNative(cli, ['status'], { ORCA_USER_DATA_PATH: userData })
  const status = parseStatus(nativeStatus.stdout)
  const metadata = JSON.parse(readFileSync(join(userData, 'orca-runtime.json'), 'utf8'))
  const proof = {
    parity: {
      helpBytes: nodeHelp.stdout === nativeHelp.stdout,
      statusRuntimeId: status.runtimeId === server.readiness.runtimeId,
      metadataRuntimeId: metadata.runtimeId === server.readiness.runtimeId
    },
    artifacts: { cli, orcad },
    readiness: server.readiness,
    status,
    exits: {
      nodeHelp: nodeHelp.status,
      nativeHelp: nativeHelp.status,
      nativeStatus: nativeStatus.status
    },
    stderrBytes: {
      nodeHelp: Buffer.byteLength(nodeHelp.stderr ?? ''),
      nativeHelp: Buffer.byteLength(nativeHelp.stderr),
      nativeStatus: Buffer.byteLength(nativeStatus.stderr)
    }
  }
  proof.ok =
    proof.parity.helpBytes &&
    proof.parity.statusRuntimeId &&
    proof.parity.metadataRuntimeId &&
    proof.exits.nativeHelp === 0 &&
    proof.exits.nativeStatus === 0 &&
    proof.stderrBytes.nativeHelp === 0 &&
    proof.stderrBytes.nativeStatus === 0 &&
    status.runtimeState === 'ready' &&
    status.runtimeReachable === 'true' &&
    status.runtimeConnectionState === 'connected' &&
    status.graphState === 'ready'
  writeFileSync(artifactPath, `${JSON.stringify(proof, null, 2)}\n`)
  console.log(JSON.stringify({ ok: proof.ok, artifactPath }, null, 2))
  process.exitCode = proof.ok ? 0 : 1
} finally {
  server?.child.kill('SIGTERM')
  rmSync(userData, { recursive: true, force: true })
}
