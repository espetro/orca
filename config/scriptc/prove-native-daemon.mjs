import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const daemon = process.argv[2] ?? '/tmp/orca-daemon-native'
const artifactPath = process.argv[3] ?? '/tmp/orca-native-daemon-proof.json'
const libnode =
  process.env.SCRIPTC_LIBNODE ?? '/home/ubuntu/repos/scriptc/packages/libnode-linux-x64-gnu'
const root = mkdtempSync(join(tmpdir(), 'orca-native-daemon-proof-'))
const socketPath = join(root, 'daemon-v65.sock')
const tokenPath = join(root, 'daemon-v65.token')
const pidPath = join(root, 'daemon-v65.pid')

function waitForFiles(deadlineMs) {
  return new Promise((resolvePromise, reject) => {
    const started = Date.now()
    const poll = () => {
      if (existsSync(socketPath) && existsSync(tokenPath) && existsSync(pidPath)) {
        resolvePromise()
      } else if (Date.now() - started > deadlineMs) {
        reject(new Error('timed out waiting for daemon endpoint files'))
      } else {
        setTimeout(poll, 50)
      }
    }
    poll()
  })
}

function rawPing() {
  return new Promise((resolvePromise, reject) => {
    const socket = connect({ path: socketPath })
    let received = ''
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new Error('timed out waiting for daemon ping reply'))
    }, 3000)
    socket.on('error', reject)
    let sentPing = false
    socket.on('data', (chunk) => {
      received += chunk.toString('utf8')
      const lines = received
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line))
      const hello = lines.find((line) => line.type === 'hello')
      if (hello?.ok === true && !sentPing) {
        sentPing = true
        socket.write(`${JSON.stringify({ id: 'proof-ping', type: 'ping' })}\n`)
      }
      const reply = lines.find((line) => line.id === 'proof-ping')
      if (hello?.ok === true && reply) {
        clearTimeout(timer)
        socket.end()
        resolvePromise({ hello, reply })
      }
    })
    socket.on('connect', () => {
      const hello = {
        type: 'hello',
        version: 65,
        token: readFileSync(tokenPath, 'utf8').trim(),
        clientId: 'scriptc-native-proof',
        role: 'control'
      }
      socket.write(`${JSON.stringify(hello)}\n`)
    })
  })
}

const child = spawn(
  '/bin/sh',
  [
    '-c',
    'ulimit -s 32768 2>/dev/null || true; exec "$0" "$@"',
    daemon,
    '--socket',
    socketPath,
    '--token',
    tokenPath,
    '--pid-record',
    pidPath,
    '--launch-nonce',
    'scriptc-native-proof',
    '--entry-path',
    daemon,
    '--app-version',
    '0.0.0-scriptc-native',
    '--spawner-exec-path',
    daemon,
    '--log-file',
    join(root, 'daemon.log')
  ],
  {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      SCR_SA_PREFAULT: '0',
      SCRIPTC_LIBNODE: libnode,
      ORCA_USER_DATA_PATH: root
    }
  }
)
let stderr = ''
child.stderr.on('data', (chunk) => {
  stderr += chunk
})
try {
  const exited = new Promise((resolvePromise) => child.once('exit', resolvePromise))
  await Promise.race([
    waitForFiles(4000),
    exited.then((code) => {
      throw new Error(`daemon exited before publishing endpoint: ${code}\n${stderr}`)
    })
  ])
  const proof = await rawPing()
  const result = {
    ok: proof.hello.ok === true && proof.reply.id === 'proof-ping' && proof.reply.ok === true,
    pid: Number(readFileSync(pidPath, 'utf8').trim().split('\n')[0]),
    hello: proof.hello,
    reply: proof.reply
  }
  writeFileSync(artifactPath, `${JSON.stringify(result, null, 2)}\n`)
  console.log(JSON.stringify({ ok: result.ok, artifactPath }, null, 2))
  process.exitCode = result.ok ? 0 : 1
} finally {
  child.kill('SIGTERM')
  if (process.env.ORCA_KEEP_DAEMON_PROOF === '1') {
    console.error(`proof root preserved: ${root}`)
    if (existsSync(join(root, 'daemon.log'))) {
      console.error(readFileSync(join(root, 'daemon.log'), 'utf8'))
    }
  } else {
    rmSync(root, { recursive: true, force: true })
  }
}
