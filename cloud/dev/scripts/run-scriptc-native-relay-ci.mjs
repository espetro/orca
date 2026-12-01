import { spawn, spawnSync } from 'node:child_process'
import { createWriteStream, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const [scriptcCli, artifactDir] = process.argv.slice(2)
if (!scriptcCli || !artifactDir) {
  console.error(
    'usage: node cloud/dev/scripts/run-scriptc-native-relay-ci.mjs <scriptc-cli-main.js> <artifact-dir>'
  )
  process.exit(2)
}

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const entry = resolve(root, 'apps/relay/scriptc/native-e2e.ts')
const probeScript = resolve(root, 'dev/scripts/probe-scriptc-native-relay.mjs')
const artifacts = resolve(artifactDir)
const nativeBinary = resolve(artifacts, 'relay-native-e2e')
mkdirSync(artifacts, { recursive: true })

function writeArtifact(name, text) {
  writeFileSync(resolve(artifacts, name), text)
}

function runCaptured(label, command, args, options = {}) {
  const startedAt = performance.now()
  const result = spawnSync(command, args, {
    cwd: root,
    env: { ...process.env, ...(options.env ?? {}) },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })
  const elapsedMs = Math.round(performance.now() - startedAt)
  writeArtifact(`${label}.stdout.log`, result.stdout ?? '')
  writeArtifact(`${label}.stderr.log`, result.stderr ?? '')
  if (result.error) {
    throw new Error(`${label} failed to start: ${result.error.message}`)
  }
  if (result.status !== 0) {
    throw new Error(`${label} exited with ${result.status ?? result.signal}`)
  }
  return { elapsedMs, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

function startServer(label, command, args, env) {
  const stdoutPath = resolve(artifacts, `${label}.stdout.log`)
  const stderrPath = resolve(artifacts, `${label}.stderr.log`)
  mkdirSync(dirname(stdoutPath), { recursive: true })
  const stdout = createWriteStream(stdoutPath)
  const stderr = createWriteStream(stderrPath)
  const child = spawn(command, args, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  child.stdout.pipe(stdout)
  child.stderr.pipe(stderr)
  return { child, stdout, stderr }
}

async function waitForServer(label, baseUrl, server, timeoutMs = 20000) {
  const startedAt = performance.now()
  const deadline = startedAt + timeoutMs
  while (performance.now() < deadline) {
    if (server.child.exitCode !== null) {
      throw new Error(`${label} exited before becoming ready with ${server.child.exitCode}`)
    }
    try {
      const response = await fetch(new URL('/health', baseUrl))
      if (response.status === 200) {
        return Math.round(performance.now() - startedAt)
      }
    } catch {
      // The listener is not bound yet.
    }
    // A tight poll keeps the startup number usable; 150 ms of slack read as a slow server.
    await new Promise((resolveWait) => setTimeout(resolveWait, 5))
  }
  throw new Error(`${label} did not become ready within ${timeoutMs}ms`)
}

async function stopServer(server) {
  if (!server) {
    return
  }
  if (server.child.exitCode === null) {
    const exited = new Promise((resolveExit) => server.child.once('exit', resolveExit))
    server.child.kill('SIGTERM')
    await Promise.race([
      exited,
      new Promise((resolveWait) => setTimeout(resolveWait, 3000)).then(() => {
        if (server.child.exitCode === null) {
          server.child.kill('SIGKILL')
        }
      })
    ])
  }
  server.stdout.end()
  server.stderr.end()
}

function countByCode(diagnostics) {
  const counts = {}
  for (const diagnostic of diagnostics ?? []) {
    counts[diagnostic.code] = (counts[diagnostic.code] ?? 0) + 1
  }
  return Object.fromEntries(Object.entries(counts).sort(([left], [right]) => left.localeCompare(right)))
}

const metrics = {
  schema: 'orca-scriptc-native-relay-metrics',
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  scriptc: {
    release: process.env.ORCA_SCRIPTC_RELEASE ?? 'v0.4.17-orca.1',
    commit: process.env.ORCA_SCRIPTC_COMMIT ?? 'ac619c65b31b84c2ed0d61536931099fff4ce65c'
  }
}
let failure = null
let nodeServer = null
let nativeServer = null

try {
  const coverageRun = runCaptured('coverage', process.execPath, [
    resolve(scriptcCli),
    'coverage',
    entry,
    '--coverage=reached',
    '--print',
    'diagnostics'
  ])
  const coverage = JSON.parse(coverageRun.stdout)
  writeArtifact('coverage.json', `${JSON.stringify(coverage, null, 2)}\n`)
  metrics.scriptc.compilerVersion = coverage.compilerVersion
  metrics.coverage = {
    ...coverage.stats,
    coverageMode: coverage.coverageMode ?? 'full',
    deferredRuntimeFences: (coverage.diagnostics ?? []).filter(
      (diagnostic) => diagnostic.scope === 'deferred'
    ).length,
    diagnosticsByCode: countByCode(coverage.diagnostics),
    nodeIslandCount: coverage.nodeIslands?.islands?.length ?? 0
  }

  const buildRun = runCaptured(
    'build',
    process.execPath,
    [resolve(root, 'dev/scripts/build-scriptc-native-relay.mjs'), resolve(scriptcCli), nativeBinary],
    { env: { NODE_OPTIONS: '--max-old-space-size=6144' } }
  )
  metrics.build = {
    elapsedMs: buildRun.elapsedMs,
    binaryBytes: statSync(nativeBinary).size
  }

  const tsxCli = resolve(root, 'node_modules/tsx/dist/cli.mjs')
  // Startup is measured one runtime at a time: two compilers booting together would
  // charge each other for the other's cold start. Each runtime is measured best-of-N
  // after one warmup, because a single cold run measures the file cache more than
  // the runtime.
  const measureStartup = async (label, command, args, env, baseUrl) => {
    const warmup = startServer(`${label}-warmup`, command, args, env)
    await waitForServer(`${label}-warmup`, baseUrl, warmup)
    await stopServer(warmup)
    const samples = []
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const server = startServer(`${label}-${attempt}`, command, args, env)
      samples.push(await waitForServer(`${label}-${attempt}`, baseUrl, server))
      await stopServer(server)
    }
    return Math.min(...samples)
  }
  const nativeStartupMs = await measureStartup(
    'native-startup',
    nativeBinary,
    [],
    {},
    'http://127.0.0.1:18080'
  )
  const nodeStartupMs = await measureStartup(
    'node-startup',
    process.execPath,
    [tsxCli, entry],
    { ORCA_SCRIPTC_PROBE_PORT: '18081' },
    'http://127.0.0.1:18081'
  )
  metrics.startup = { nativeStartupMs, nodeStartupMs }

  nativeServer = startServer('native-server', nativeBinary, [], {})
  nodeServer = startServer(
    'node-server',
    process.execPath,
    [tsxCli, entry],
    { ORCA_SCRIPTC_PROBE_PORT: '18081' }
  )
  await Promise.all([
    waitForServer('native-server', 'http://127.0.0.1:18080', nativeServer),
    waitForServer('node-server', 'http://127.0.0.1:18081', nodeServer)
  ])

  const probeRun = runCaptured('probes', process.execPath, [
    probeScript,
    'http://127.0.0.1:18080',
    'http://127.0.0.1:18081'
  ])
  writeArtifact('probe-results.json', probeRun.stdout)
  const probes = JSON.parse(probeRun.stdout)
  metrics.probes = {
    ok: probes.ok,
    parity: probes.parity ?? null,
    runs: probes.runs.map((run) => ({
      baseUrl: run.baseUrl,
      ok: run.ok,
      probes: run.probes.map((probe) => ({
        name: probe.name,
        status: probe.status,
        elapsedMs: probe.elapsedMs
      }))
    }))
  }
} catch (error) {
  failure = error
} finally {
  await stopServer(nativeServer)
  await stopServer(nodeServer)
}

writeArtifact('metrics.json', `${JSON.stringify(metrics, null, 2)}\n`)
if (failure) {
  console.error(failure instanceof Error ? failure.message : String(failure))
  process.exit(1)
}
console.log(`scriptc native relay artifacts written to ${artifacts}`)
