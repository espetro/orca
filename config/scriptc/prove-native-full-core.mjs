import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(new URL('..', import.meta.url).pathname)
const cli = process.argv[2] ?? '/tmp/orca-cli-native'
const orcad = process.argv[3] ?? '/tmp/orca-orcad-island-native'
const artifactPath = process.argv[4] ?? '/tmp/orca-native-full-core-proof.json'
const nodeRuntime =
  process.env.ORCA_NODE_RUNTIME ?? '/home/ubuntu/.nvm/versions/node/v24.22.2/bin/node'
const expectNativeDaemon = process.env.ORCA_PROOF_NATIVE_DAEMON === '1'
const port = Number(process.env.ORCA_PROOF_PORT ?? 43931)

function runNative(command, args, env = {}, cwd) {
  const result = spawnSync(
    '/bin/sh',
    ['-c', 'ulimit -s 32768 2>/dev/null || true; exec "$0" "$@"', command, ...args],
    {
      encoding: 'utf8',
      cwd,
      env: { ...process.env, SCR_SA_PREFAULT: '0', ...env }
    }
  )
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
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

async function startOrcad(userData) {
  const child = spawn(
    '/bin/sh',
    [
      '-c',
      'ulimit -s 32768 2>/dev/null || true; exec "$0" "$@"',
      orcad,
      '--port',
      String(port),
      '--json'
    ],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        SCR_SA_PREFAULT: '0',
        ORCA_NODE_RUNTIME: nodeRuntime,
        ORCA_USER_DATA: userData
      }
    }
  )
  let stdout = ''
  let stderr = ''
  child.stderr.on('data', (chunk) => {
    stderr += chunk
  })
  return new Promise((resolvePromise, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timed out waiting for readiness: ${stderr}`)),
      12000
    )
    child.stdout.on('data', (chunk) => {
      stdout += chunk
      const line = stdout.split('\n').find((entry) => entry.includes('orca_server_ready'))
      if (!line) {
        return
      }
      clearTimeout(timer)
      resolvePromise({ child, readiness: JSON.parse(line), stderr: () => stderr })
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`orcad exited before readiness with code ${code}: ${stderr}`))
    })
  })
}

const userData = mkdtempSync(join(tmpdir(), 'orca-full-native-proof-'))
let server
try {
  server = await startOrcad(userData)
  const env = { ORCA_USER_DATA_PATH: userData }
  const statusRun = runNative(cli, ['status'], env)
  const emptyAutomationsRun = runNative(cli, ['automations', 'list'], env)
  const projectsRun = runNative(cli, ['project', 'list'], env)
  const repoAddRun = runNative(
    cli,
    ['repo', 'add', '--path', root, '--kind', 'git', '--json'],
    env,
    root
  )
  const repoAdd = JSON.parse(repoAddRun.stdout)
  const repoId = repoAdd.result?.repo?.id
  const automationCreateRun = repoId
    ? runNative(
        cli,
        [
          'automations',
          'create',
          '--name',
          'scriptc-native-proof',
          '--trigger',
          'daily',
          '--time',
          '09:00',
          '--prompt',
          'echo scriptc native workflow smoke',
          '--provider',
          'codex',
          '--repo',
          `id:${repoId}`,
          '--setup',
          'skip',
          '--disabled',
          '--json'
        ],
        env,
        root
      )
    : { status: 1, stdout: '', stderr: 'repo add did not return a repo id' }
  const automationCreate = automationCreateRun.stdout
    ? JSON.parse(automationCreateRun.stdout)
    : { ok: false }
  const automationsRun = runNative(cli, ['automations', 'list', '--json'], env)
  const automationList = automationsRun.stdout ? JSON.parse(automationsRun.stdout) : { ok: false }
  const createdAutomationId = automationCreate.result?.automation?.id
  const listedAutomationIds =
    automationList.result?.automations?.map((automation) => automation.id) ?? []
  const status = parseStatus(statusRun.stdout)
  const terminalDaemon = server.readiness.health?.terminalDaemon
  const proof = {
    ok: false,
    artifacts: { cli, orcad, nodeRuntime },
    readiness: {
      runtimeId: server.readiness.runtimeId,
      endpoint: server.readiness.endpoint,
      nodeVersion: server.readiness.health?.nodeVersion,
      terminalDaemon,
      nativeDaemon: terminalDaemon?.entryPath?.endsWith('.js') === false
    },
    commands: {
      status: { exit: statusRun.status, output: status, stderr: statusRun.stderr },
      emptyAutomationsList: {
        exit: emptyAutomationsRun.status,
        output: emptyAutomationsRun.stdout.trim(),
        stderr: emptyAutomationsRun.stderr
      },
      projectList: {
        exit: projectsRun.status,
        output: projectsRun.stdout.trim(),
        stderr: projectsRun.stderr
      },
      repoAdd: { exit: repoAddRun.status, ok: repoAdd.ok, repoId, stderr: repoAddRun.stderr },
      automationCreate: {
        exit: automationCreateRun.status,
        ok: automationCreate.ok,
        automationId: createdAutomationId,
        stderr: automationCreateRun.stderr
      },
      automationList: {
        exit: automationsRun.status,
        ok: automationList.ok,
        containsCreatedAutomation: Boolean(
          createdAutomationId && listedAutomationIds.includes(createdAutomationId)
        ),
        stderr: automationsRun.stderr
      }
    }
  }
  proof.ok =
    statusRun.status === 0 &&
    emptyAutomationsRun.status === 0 &&
    projectsRun.status === 0 &&
    repoAddRun.status === 0 &&
    repoAdd.ok === true &&
    automationCreateRun.status === 0 &&
    automationCreate.ok === true &&
    automationsRun.status === 0 &&
    automationList.ok === true &&
    Boolean(createdAutomationId && listedAutomationIds.includes(createdAutomationId)) &&
    status.runtimeId === server.readiness.runtimeId &&
    status.runtimeState === 'ready' &&
    status.runtimeReachable === 'true' &&
    status.runtimeConnectionState === 'connected' &&
    status.graphState === 'ready' &&
    terminalDaemon?.state === 'live' &&
    terminalDaemon?.ownsFreshSessions === true &&
    (!expectNativeDaemon || terminalDaemon?.entryPath?.endsWith('.js') === false) &&
    emptyAutomationsRun.stdout.includes('No automations found.') &&
    projectsRun.stdout.includes('No projects found.')
  writeFileSync(artifactPath, `${JSON.stringify(proof, null, 2)}\n`)
  console.log(JSON.stringify({ ok: proof.ok, artifactPath }, null, 2))
  process.exitCode = proof.ok ? 0 : 1
} finally {
  server?.child.kill('SIGTERM')
  if (process.env.ORCA_KEEP_FULL_PROOF === '1') {
    console.error(`proof userData preserved: ${userData}`)
  } else {
    rmSync(userData, { recursive: true, force: true })
  }
}
