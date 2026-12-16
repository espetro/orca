import { execFile, spawn } from 'node:child_process'
import { createConnection } from 'node:net'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

const root = resolve(new URL('..', import.meta.url).pathname, '..')
const nodeBackend = process.env.ORCA_BENCH_NODE_BACKEND ?? join(root, 'out/orcad/orcad.js')
const nativeBackend = process.env.ORCA_BENCH_NATIVE_BACKEND ?? '/tmp/orca-orcad-bundle-native'
const output = process.env.ORCA_BENCH_OUTPUT ?? '/tmp/orca-scriptc-benchmark.json'
const startupRuns = Number(process.env.ORCA_BENCH_STARTUP_RUNS ?? 3)
const sequentialRequests = Number(process.env.ORCA_BENCH_SEQUENTIAL_REQUESTS ?? 2000)
const concurrentRequests = Number(process.env.ORCA_BENCH_CONCURRENT_REQUESTS ?? 5000)
const persistentSequentialRequests = Number(
  process.env.ORCA_BENCH_PERSISTENT_SEQUENTIAL_REQUESTS ?? 5000
)
const persistentConcurrentRequests = Number(
  process.env.ORCA_BENCH_PERSISTENT_CONCURRENT_REQUESTS ?? 10000
)
const concurrency = Number(process.env.ORCA_BENCH_CONCURRENCY ?? 10)
const nodeRuntime = process.env.ORCA_BENCH_NATIVE_NODE_RUNTIME ?? '/tmp/orca-node'
const nodeExecutable = process.env.ORCA_BENCH_NODE_EXECUTABLE ?? process.execPath
const warmupRequests = Number(process.env.ORCA_BENCH_WARMUP_REQUESTS ?? 10)
const settleMs = Number(process.env.ORCA_BENCH_SETTLE_MS ?? 3000)
const repetitions = Number(process.env.ORCA_BENCH_REPETITIONS ?? 1)
const samplePeak = process.env.ORCA_BENCH_SAMPLE_PEAK === '1'
const serverCpus = process.env.ORCA_BENCH_SERVER_CPUS
const { getCliStatus } = await import(join(root, 'out-esm/src/cli/runtime/status/status.js'))
const execFileAsync = promisify(execFile)

function sumProcessTreeRss(rows, rootPid) {
  const byPid = new Map()
  const childrenByPpid = new Map()
  for (const row of rows) {
    if (!byPid.has(row.pid)) {
      byPid.set(row.pid, row)
    }
    const children = childrenByPpid.get(row.ppid) ?? []
    children.push(row.pid)
    childrenByPpid.set(row.ppid, children)
  }
  if (!byPid.has(rootPid)) {
    return null
  }
  let rssBytes = 0
  let processCount = 0
  const queue = [rootPid]
  const seen = new Set()
  while (queue.length > 0) {
    const pid = queue.shift()
    if (seen.has(pid)) {
      continue
    }
    seen.add(pid)
    const row = byPid.get(pid)
    if (!row) {
      continue
    }
    rssBytes += row.rssBytes
    processCount += 1
    queue.push(...(childrenByPpid.get(pid) ?? []))
  }
  return { rssBytes, processCount }
}

async function processTreeSample(rootPid) {
  if (process.platform === 'win32') {
    const command =
      "$ErrorActionPreference = 'Stop'; Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,WorkingSetSize | ForEach-Object { [string]::Join([char]9, @($_.ProcessId, $_.ParentProcessId, $_.WorkingSetSize)) }"
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command],
      { maxBuffer: 16 * 1024 * 1024 }
    )
    const rows = []
    for (const line of stdout.split(/\r?\n/)) {
      const [pid, ppid, rssBytes] = line.trim().split('\t').map(Number)
      if (Number.isInteger(pid) && Number.isInteger(ppid) && Number.isFinite(rssBytes)) {
        rows.push({ pid, ppid, rssBytes })
      }
    }
    return sumProcessTreeRss(rows, rootPid)
  }
  const { stdout } = await execFileAsync('ps', ['-axo', 'pid=,ppid=,rss='], {
    maxBuffer: 16 * 1024 * 1024
  })
  const rows = []
  for (const line of stdout.split('\n')) {
    const [pid, ppid, rssKb] = line.trim().split(/\s+/).map(Number)
    if (Number.isInteger(pid) && Number.isInteger(ppid) && Number.isFinite(rssKb)) {
      rows.push({ pid, ppid, rssBytes: rssKb * 1024 })
    }
  }
  return sumProcessTreeRss(rows, rootPid)
}

function memorySummary(sample) {
  return sample
    ? {
        rssBytes: sample.rssBytes,
        processCount: sample.processCount
      }
    : {
        rssBytes: null,
        processCount: null
      }
}

function averageNullable(values) {
  const finite = values.filter((value) => Number.isFinite(value))
  return finite.length === 0
    ? null
    : Math.round(finite.reduce((sum, value) => sum + value, 0) / finite.length)
}

function summarizeMemoryRuns(runs) {
  const point = (name) => ({
    rssBytes: averageNullable(runs.map((run) => run.memory[name].rssBytes)),
    processCount: averageNullable(runs.map((run) => run.memory[name].processCount))
  })
  return {
    ready: point('ready'),
    idleBeforeLoad: point('idleBeforeLoad'),
    postLoad: point('postLoad'),
    peak: point('peak')
  }
}

function withServerAffinity(spec) {
  if (!serverCpus || process.platform !== 'linux') {
    return spec
  }
  return {
    command: 'taskset',
    args: ['-c', serverCpus, spec.command, ...spec.args],
    env: spec.env
  }
}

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
    command: nodeExecutable,
    args: [nodeBackend, '--json'],
    env: { ORCA_USER_DATA: userData, ORCA_NODE_RUNTIME: nodeExecutable, ORCA_SCRIPTC_DAEMON: '' }
  }
}

function startBackend(kind, userData, timeoutMs = 15_000) {
  const spec = withServerAffinity(commandFor(kind, userData))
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

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor((sorted.length - 1) / 2)] ?? 0
}

function summarizeLaneRuns(runs) {
  const count = runs.reduce((sum, run) => sum + run.count, 0)
  const wallMs = runs.reduce((sum, run) => sum + run.wallMs, 0)
  const weightedMean = runs.reduce((sum, run) => sum + run.meanMs * run.count, 0)
  return {
    count,
    errors: runs.reduce((sum, run) => sum + run.errors, 0),
    wallMs: Number(wallMs.toFixed(2)),
    requestsPerSecond: Number(median(runs.map((run) => run.requestsPerSecond)).toFixed(2)),
    meanMs: Number((weightedMean / Math.max(1, count)).toFixed(3)),
    p50Ms: Number(median(runs.map((run) => run.p50Ms)).toFixed(3)),
    p95Ms: Number(median(runs.map((run) => run.p95Ms)).toFixed(3))
  }
}

function summarizeSustainedRuns(runs) {
  return {
    startupMs: Number(
      (runs.reduce((sum, run) => sum + run.startupMs, 0) / Math.max(1, runs.length)).toFixed(2)
    ),
    sequential: summarizeLaneRuns(runs.map((run) => run.sequential)),
    concurrent: summarizeLaneRuns(runs.map((run) => run.concurrent)),
    persistent: {
      sequential: summarizeLaneRuns(runs.map((run) => run.persistent.sequential)),
      concurrent: summarizeLaneRuns(runs.map((run) => run.persistent.concurrent))
    },
    memory: summarizeMemoryRuns(runs)
  }
}

function openPersistentStatusClient(endpoint, authToken) {
  return new Promise((resolvePromise, reject) => {
    const socket = createConnection(endpoint)
    const pending = new Map()
    let buffer = ''
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      let newlineIndex = buffer.indexOf('\n')
      while (newlineIndex !== -1) {
        const line = buffer.slice(0, newlineIndex)
        buffer = buffer.slice(newlineIndex + 1)
        newlineIndex = buffer.indexOf('\n')
        if (!line.trim()) {
          continue
        }
        const frame = JSON.parse(line)
        if (frame._keepalive) {
          continue
        }
        const settle = pending.get(frame.id)
        if (settle) {
          pending.delete(frame.id)
          settle(frame)
        }
      }
    })
    socket.once('error', reject)
    socket.once('connect', () => {
      resolvePromise({
        sendStatus() {
          return new Promise((resolveSend, rejectSend) => {
            const id = randomUUID()
            pending.set(id, resolveSend)
            socket.write(
              `${JSON.stringify({ id, authToken, method: 'status.get', params: { view: 'cli' } })}\n`,
              (error) => {
                if (error) {
                  pending.delete(id)
                  rejectSend(error)
                }
              }
            )
          })
        },
        close() {
          socket.end()
        }
      })
    })
  })
}

async function sendReadyPersistentStatus(client) {
  const frame = await client.sendStatus()
  if (frame?.ok !== true || frame.result?.graphStatus !== 'ready' || !frame.result?.runtimeId) {
    throw new Error('persistent status response was not ready')
  }
}

async function measurePersistentSustained(userData) {
  const metadata = JSON.parse(readFileSync(join(userData, 'orca-runtime.json'), 'utf8'))
  const transport = metadata.transports.find(
    (entry) => entry.kind === 'unix' || entry.kind === 'named-pipe'
  )
  const clients = await Promise.all(
    Array.from({ length: concurrency }, () =>
      openPersistentStatusClient(transport.endpoint, metadata.authToken)
    )
  )
  try {
    for (let index = 0; index < warmupRequests; index += 1) {
      await sendReadyPersistentStatus(clients[0])
    }
    const latencies = []
    const sequentialStarted = performance.now()
    for (let index = 0; index < persistentSequentialRequests; index += 1) {
      const started = performance.now()
      await sendReadyPersistentStatus(clients[0])
      latencies.push(performance.now() - started)
    }
    const sequential = summarizeLatencies(latencies, 0, performance.now() - sequentialStarted)

    const concurrentLatencies = []
    const concurrentStarted = performance.now()
    let next = 0
    await Promise.all(
      clients.map(async (client) => {
        while (next < persistentConcurrentRequests) {
          next += 1
          const started = performance.now()
          await sendReadyPersistentStatus(client)
          concurrentLatencies.push(performance.now() - started)
        }
      })
    )
    const concurrent = summarizeLatencies(
      concurrentLatencies,
      0,
      performance.now() - concurrentStarted
    )
    return { sequential, concurrent }
  } finally {
    for (const client of clients) {
      client.close()
    }
  }
}

async function readReadyStatus(userData) {
  const status = await getCliStatus(userData)
  if (status?.result?.runtime?.reachable !== true || status?.result?.graph?.state !== 'ready') {
    throw new Error('runtime status was not reachable and ready')
  }
}

async function measureSustained(kind, userData) {
  const server = await startBackend(kind, userData)
  try {
    const readyMemory = await processTreeSample(server.child.pid)
    // Startup work can outlive the readiness line; sustained lanes start only after it settles.
    if (settleMs > 0) {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, settleMs))
    }
    for (let index = 0; index < warmupRequests; index += 1) {
      await readReadyStatus(userData)
    }
    const idleBeforeLoadMemory = await processTreeSample(server.child.pid)
    let peakMemory = idleBeforeLoadMemory
    let sampling = false
    const peakSampler = samplePeak
      ? setInterval(() => {
          if (sampling) {
            return
          }
          sampling = true
          void processTreeSample(server.child.pid)
            .then((sample) => {
              if (sample && (!peakMemory || sample.rssBytes > peakMemory.rssBytes)) {
                peakMemory = sample
              }
            })
            .finally(() => {
              sampling = false
            })
        }, 100)
      : null
    const latencies = []
    let errors = 0
    const sequentialStarted = performance.now()
    for (let index = 0; index < sequentialRequests; index += 1) {
      const started = performance.now()
      try {
        await readReadyStatus(userData)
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
            await readReadyStatus(userData)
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
    const persistent = await measurePersistentSustained(userData)
    if (peakSampler) {
      clearInterval(peakSampler)
    }
    const postLoadMemory = await processTreeSample(server.child.pid)
    if (postLoadMemory && (!peakMemory || postLoadMemory.rssBytes > peakMemory.rssBytes)) {
      peakMemory = postLoadMemory
    }
    return {
      startupMs: server.startupMs,
      sequential,
      concurrent,
      persistent,
      memory: {
        ready: memorySummary(readyMemory),
        idleBeforeLoad: memorySummary(idleBeforeLoadMemory),
        postLoad: memorySummary(postLoadMemory),
        peak: memorySummary(peakMemory)
      }
    }
  } finally {
    await stopBackend(server, userData)
  }
}

async function measureColdStarts(kind) {
  const coldStarts = []
  for (let index = 0; index < startupRuns; index += 1) {
    const userData = mkdtempSync(join(tmpdir(), `orca-${kind}-startup-`))
    const server = await startBackend(kind, userData)
    coldStarts.push(Number(server.startupMs.toFixed(2)))
    await stopBackend(server, userData)
  }
  return {
    coldStartsMs: coldStarts,
    startupMeanMs: Number(
      (coldStarts.reduce((sum, ms) => sum + ms, 0) / coldStarts.length).toFixed(2)
    )
  }
}

const order = (process.env.ORCA_BENCH_ORDER ?? 'node,native')
  .split(',')
  .map((kind) => kind.trim())
  .filter((kind) => kind === 'node' || kind === 'native')
const measurements = {}
for (const kind of new Set(order)) {
  measurements[kind] = { ...(await measureColdStarts(kind)), sustainedRuns: [] }
}
for (let repetition = 0; repetition < repetitions; repetition += 1) {
  const repetitionOrder = repetitions > 1 && repetition % 2 === 1 ? order.toReversed() : order
  for (const kind of repetitionOrder) {
    const sustainedUserData = mkdtempSync(join(tmpdir(), `orca-${kind}-sustained-`))
    measurements[kind].sustainedRuns.push(await measureSustained(kind, sustainedUserData))
  }
}
for (const measurement of Object.values(measurements)) {
  measurement.sustained = summarizeSustainedRuns(measurement.sustainedRuns)
}
const result = {
  generatedAt: new Date().toISOString(),
  configuration: {
    startupRuns,
    sequentialRequests,
    concurrentRequests,
    persistentSequentialRequests,
    persistentConcurrentRequests,
    concurrency,
    nodeBackend,
    nativeBackend,
    nodeExecutable,
    order,
    warmupRequests,
    settleMs,
    repetitions,
    serverCpus,
    samplePeak,
    alternatesOrder: repetitions > 1
  },
  ...measurements
}
const ratio = (native, node) => Number((native / node).toFixed(3))
result.comparison =
  result.native === undefined || result.node === undefined
    ? {}
    : {
        startupMeanRatioNativeOverNode: ratio(
          result.native.startupMeanMs,
          result.node.startupMeanMs
        ),
        connectSequentialThroughputRatioNativeOverNode: ratio(
          result.native.sustained.sequential.requestsPerSecond,
          result.node.sustained.sequential.requestsPerSecond
        ),
        connectSequentialP95RatioNativeOverNode: ratio(
          result.native.sustained.sequential.p95Ms,
          result.node.sustained.sequential.p95Ms
        ),
        connectConcurrentThroughputRatioNativeOverNode: ratio(
          result.native.sustained.concurrent.requestsPerSecond,
          result.node.sustained.concurrent.requestsPerSecond
        ),
        connectConcurrentP95RatioNativeOverNode: ratio(
          result.native.sustained.concurrent.p95Ms,
          result.node.sustained.concurrent.p95Ms
        ),
        persistentSequentialThroughputRatioNativeOverNode: ratio(
          result.native.sustained.persistent.sequential.requestsPerSecond,
          result.node.sustained.persistent.sequential.requestsPerSecond
        ),
        persistentSequentialP95RatioNativeOverNode: ratio(
          result.native.sustained.persistent.sequential.p95Ms,
          result.node.sustained.persistent.sequential.p95Ms
        ),
        persistentConcurrentThroughputRatioNativeOverNode: ratio(
          result.native.sustained.persistent.concurrent.requestsPerSecond,
          result.node.sustained.persistent.concurrent.requestsPerSecond
        ),
        persistentConcurrentP95RatioNativeOverNode: ratio(
          result.native.sustained.persistent.concurrent.p95Ms,
          result.node.sustained.persistent.concurrent.p95Ms
        ),
        idleBeforeLoadRssRatioNativeOverNode:
          result.native.sustained.memory.idleBeforeLoad.rssBytes == null ||
          result.node.sustained.memory.idleBeforeLoad.rssBytes == null
            ? null
            : ratio(
                result.native.sustained.memory.idleBeforeLoad.rssBytes,
                result.node.sustained.memory.idleBeforeLoad.rssBytes
              ),
        postLoadRssRatioNativeOverNode:
          result.native.sustained.memory.postLoad.rssBytes == null ||
          result.node.sustained.memory.postLoad.rssBytes == null
            ? null
            : ratio(
                result.native.sustained.memory.postLoad.rssBytes,
                result.node.sustained.memory.postLoad.rssBytes
              ),
        peakRssRatioNativeOverNode:
          result.native.sustained.memory.peak.rssBytes == null ||
          result.node.sustained.memory.peak.rssBytes == null
            ? null
            : ratio(
                result.native.sustained.memory.peak.rssBytes,
                result.node.sustained.memory.peak.rssBytes
              )
      }
writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`)
console.log(JSON.stringify({ output, comparison: result.comparison }, null, 2))
