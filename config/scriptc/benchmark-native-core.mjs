import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(new URL('..', import.meta.url).pathname, '..')
const nodeBackend = process.env.ORCA_BENCH_NODE_BACKEND ?? join(root, 'out/orcad/orcad.js')
const nativeBackend = process.env.ORCA_BENCH_NATIVE_BACKEND ?? '/tmp/orca-orcad-island-native'
const output = process.env.ORCA_BENCH_OUTPUT ?? '/tmp/orca-scriptc-benchmark.json'
const startupRuns = Number(process.env.ORCA_BENCH_STARTUP_RUNS ?? 3)
const sequentialRequests = Number(process.env.ORCA_BENCH_SEQUENTIAL_REQUESTS ?? 200)
const concurrentRequests = Number(process.env.ORCA_BENCH_CONCURRENT_REQUESTS ?? 200)
const concurrency = Number(process.env.ORCA_BENCH_CONCURRENCY ?? 10)
const nodeRuntime = process.env.ORCA_NODE_RUNTIME ?? process.execPath
const warmupRequests = Number(process.env.ORCA_BENCH_WARMUP_REQUESTS ?? 10)
const { getCliStatus } = await import(join(root, 'out-esm/cli/runtime/status/status.js'))

function commandFor(kind, userData) {
  if (kind === 'native') {
    return {
      command: '/bin/sh',
      args: ['-c', 'ulimit -s 32768 2>/dev/null || true; exec "$0" --json', nativeBackend],
      env: {
        SCR_SA_PREFAULT: '0',
        ORCA_NODE_RUNTIME: nodeRuntime,
        ORCA_USER_DATA: userData
      }
    }
  }
  return {
    command: process.execPath,
    args: [nodeBackend, '--json'],
    env: { ORCA_USER_DATA: userData, ORCA_NODE_RUNTIME: process.execPath, ORCA_SCRIPTC_DAEMON: '' }
  }
}

function startBackend(kind, userData, timeoutMs = 15_000) {
  const spec = commandFor(kind, userData)
  const started = performance.now()
  const child = spawn(spec.command, spec.args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...spec.env }
  })
  return new Promise((resolvePromise, reject) => {
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      reject(new Error(`${kind} readiness timeout: ${stderr.slice(-1000)}`))
    }, timeoutMs)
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
        startupMs: performance.now() - started,
        stderr: () => stderr
      })
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`${kind} exited before readiness with code ${code}: ${stderr.slice(-1000)}`))
    })
  })
}

async function stopBackend(server, userData) {
  if (!server.child.killed) {
    server.child.kill('SIGTERM')
  }
  await new Promise((resolvePromise) => {
    const timer = setTimeout(resolvePromise, 1500)
    server.child.once('exit', () => {
      clearTimeout(timer)
      resolvePromise()
    })
  })
  rmSync(userData, { recursive: true, force: true })
}

function percentile(values, ratio) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))]
}

function summarizeLatencies(latencies, errors, wallMs) {
  const totalMs = latencies.reduce((sum, value) => sum + value, 0)
  return {
    count: latencies.length,
    errors,
    wallMs: Number(wallMs.toFixed(2)),
    requestsPerSecond: Number(((latencies.length / wallMs) * 1000).toFixed(2)),
    meanMs: Number((totalMs / Math.max(1, latencies.length)).toFixed(3)),
    p50Ms: Number((percentile(latencies, 0.5) ?? 0).toFixed(3)),
    p95Ms: Number((percentile(latencies, 0.95) ?? 0).toFixed(3))
  }
}

async function measureSustained(kind, userData) {
  const server = await startBackend(kind, userData)
  try {
    for (let index = 0; index < warmupRequests; index += 1) {
      await getCliStatus(userData)
    }
    const latencies = []
    let errors = 0
    const sequentialStarted = performance.now()
    for (let index = 0; index < sequentialRequests; index += 1) {
      const started = performance.now()
      try {
        await getCliStatus(userData)
        latencies.push(performance.now() - started)
      } catch {
        errors += 1
      }
    }
    const sequential = summarizeLatencies(latencies, errors, performance.now() - sequentialStarted)

    const concurrentLatencies = []
    let concurrentErrors = 0
    const concurrentStarted = performance.now()
    let next = 0
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (next < concurrentRequests) {
          next += 1
          const started = performance.now()
          try {
            await getCliStatus(userData)
            concurrentLatencies.push(performance.now() - started)
          } catch {
            concurrentErrors += 1
          }
        }
      })
    )
    const concurrent = summarizeLatencies(
      concurrentLatencies,
      concurrentErrors,
      performance.now() - concurrentStarted
    )
    return { startupMs: server.startupMs, sequential, concurrent }
  } finally {
    await stopBackend(server, userData)
  }
}

async function measureKind(kind) {
  const coldStarts = []
  for (let index = 0; index < startupRuns; index += 1) {
    const userData = mkdtempSync(join(tmpdir(), `orca-${kind}-startup-`))
    const server = await startBackend(kind, userData)
    coldStarts.push(Number(server.startupMs.toFixed(2)))
    await stopBackend(server, userData)
  }
  const sustainedUserData = mkdtempSync(join(tmpdir(), `orca-${kind}-sustained-`))
  const sustained = await measureSustained(kind, sustainedUserData)
  return {
    coldStartsMs: coldStarts,
    startupMeanMs: Number(
      (coldStarts.reduce((sum, ms) => sum + ms, 0) / coldStarts.length).toFixed(2)
    ),
    sustained
  }
}

const order = (process.env.ORCA_BENCH_ORDER ?? 'node,native')
  .split(',')
  .map((kind) => kind.trim())
  .filter((kind) => kind === 'node' || kind === 'native')
const measurements = {}
for (const kind of order) {
  measurements[kind] = await measureKind(kind)
}
const result = {
  generatedAt: new Date().toISOString(),
  configuration: {
    startupRuns,
    sequentialRequests,
    concurrentRequests,
    concurrency,
    nodeBackend,
    nativeBackend,
    order,
    warmupRequests
  },
  ...measurements
}
result.comparison = {
  startupMeanRatioNativeOverNode: Number(
    (result.native.startupMeanMs / result.node.startupMeanMs).toFixed(3)
  ),
  sequentialP95RatioNativeOverNode: Number(
    (result.native.sustained.sequential.p95Ms / result.node.sustained.sequential.p95Ms).toFixed(3)
  ),
  concurrentThroughputRatioNativeOverNode: Number(
    (
      result.native.sustained.concurrent.requestsPerSecond /
      result.node.sustained.concurrent.requestsPerSecond
    ).toFixed(3)
  )
}
writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`)
console.log(JSON.stringify({ output, comparison: result.comparison }, null, 2))
