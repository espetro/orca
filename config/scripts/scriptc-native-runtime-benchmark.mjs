#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import { dirname, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'
import { parseScriptcNativeBenchmarkArgs } from './scriptc-native-benchmark-args.mjs'
import {
  processTreeSample,
  sleep,
  spawnMeasured,
  stopChild
} from './scriptc-native-process-sampling.mjs'

export function percentile(samples, fraction) {
  if (samples.length === 0) {
    return null
  }
  const sorted = [...samples].sort((left, right) => left - right)
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)]
}

export function median(samples) {
  if (samples.length === 0) {
    return null
  }
  const sorted = [...samples].sort((left, right) => left - right)
  const middle = sorted.length / 2
  return Number.isInteger(middle)
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[Math.floor(middle)]
}

export function roundMetric(value) {
  return value == null ? null : Math.round(value * 10) / 10
}

export function summarizeLatencies(samples) {
  return {
    p50Ms: roundMetric(percentile(samples, 0.5)),
    p95Ms: roundMetric(percentile(samples, 0.95)),
    p99Ms: roundMetric(percentile(samples, 0.99))
  }
}

export async function runCommandWorkload(config) {
  const runs = []
  for (let iteration = 0; iteration < config.iterations; iteration += 1) {
    const run = await spawnMeasured(config)
    if (run.exitCode !== 0) {
      throw new Error(
        `command exited ${run.exitCode ?? run.signal}: ${run.stderr.toString('utf8').slice(0, 1000)}`
      )
    }
    runs.push({
      iteration,
      wallMs: roundMetric(run.wallMs),
      firstByteMs: roundMetric(run.firstByteMs),
      stdoutSha256: createHash('sha256').update(run.stdout).digest('hex'),
      stderrSha256: createHash('sha256').update(run.stderr).digest('hex'),
      stdoutBytes: run.stdout.length,
      stderrBytes: run.stderr.length
    })
  }
  const wallSamples = runs.map((run) => run.wallMs)
  const firstByteSamples = runs.map((run) => run.firstByteMs).filter((value) => value != null)
  return {
    measurements: { runs },
    summary: {
      coldStartupMs: roundMetric(median(wallSamples)),
      timeToFirstByteMs: roundMetric(median(firstByteSamples))
    }
  }
}

function waitForServerReady(child, config) {
  return new Promise((resolvePromise, rejectPromise) => {
    const started = performance.now()
    let output = ''
    let settled = false
    const finish = () => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      resolvePromise(performance.now() - started)
    }
    const timer = setTimeout(() => {
      rejectPromise(new Error(`server was not ready within ${config.timeoutMs}ms`))
    }, config.timeoutMs)
    const readyPattern = config.readyPattern ? new RegExp(config.readyPattern) : null
    const inspect = (chunk) => {
      output += chunk.toString('utf8')
      if (readyPattern?.test(output)) {
        finish()
      }
    }
    child.stdout.on('data', inspect)
    child.stderr.on('data', inspect)
    child.on('exit', (code) => rejectPromise(new Error(`server exited ${code} before readiness`)))
    if (!readyPattern && config.port == null) {
      setTimeout(finish, Math.min(config.warmupMs, config.timeoutMs))
    }
    if (!readyPattern && config.port != null) {
      const probe = async () => {
        while (!settled) {
          try {
            const response = await fetch(probeUrl(config))
            await response.arrayBuffer()
            if (response.status === config.probeExpectedStatus) {
              finish()
              return
            }
          } catch {
            // Server is not listening yet.
          }
          await sleep(50)
        }
      }
      void probe()
    }
  })
}

function probeUrl(config) {
  return `http://127.0.0.1:${config.port}${config.probePath}`
}

async function runHttpProbe(config) {
  const response = await fetch(probeUrl(config), { method: config.probeMethod })
  await response.arrayBuffer()
  if (response.status !== config.probeExpectedStatus) {
    throw new Error(
      `probe returned HTTP ${response.status}, expected ${config.probeExpectedStatus}`
    )
  }
}

async function runCommandProbe(config) {
  const probe = await spawnMeasured({
    command: config.probeCommand,
    args: config.probeArgs,
    timeoutMs: config.timeoutMs
  })
  if (probe.exitCode !== 0) {
    throw new Error(
      `probe command exited ${probe.exitCode ?? probe.signal}: ${probe.stderr.toString('utf8').slice(0, 1000)}`
    )
  }
}

async function runProbe(config) {
  if (config.probeKind === 'command') {
    await runCommandProbe(config)
    return
  }
  await runHttpProbe(config)
}

async function runProbes(config) {
  let firstSuccessfulAtMs = null
  for (let index = 0; index < config.probeWarmupCount; index += 1) {
    await runProbe(config)
    firstSuccessfulAtMs ??= performance.now()
  }
  const latencies = []
  const started = performance.now()
  let nextProbe = 0
  const worker = async () => {
    while (nextProbe < config.probeCount) {
      nextProbe += 1
      const probeStarted = performance.now()
      await runProbe(config)
      firstSuccessfulAtMs ??= performance.now()
      latencies.push(performance.now() - probeStarted)
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(config.probeConcurrency, config.probeCount) }, worker)
  )
  const elapsedMs = performance.now() - started
  return {
    latencies,
    elapsedMs,
    throughputOpsPerSecond: roundMetric((config.probeCount / elapsedMs) * 1000),
    firstSuccessfulAtMs
  }
}

export async function runServerWorkload(config) {
  if (config.port == null) {
    throw new Error('--port is required for the server workload')
  }
  const spawnedAtMs = performance.now()
  const child = spawn(config.command, config.args, {
    env: process.env,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe']
  })
  try {
    const timeToReadyMs = await waitForServerReady(child, config)
    await sleep(config.warmupMs)
    const steady = await processTreeSample(child.pid)
    const probes = await runProbes(config)
    const postLoad = await processTreeSample(child.pid)
    await sleep(config.idleMs)
    const idleAfterLoad = await processTreeSample(child.pid)
    return {
      measurements: {
        timeToReadyMs: roundMetric(timeToReadyMs),
        steadyProcessCount: steady?.processCount ?? null,
        postLoadProcessCount: postLoad?.processCount ?? null,
        idleProcessCount: idleAfterLoad?.processCount ?? null,
        probeLatenciesMs: probes.latencies.map(roundMetric),
        probeElapsedMs: roundMetric(probes.elapsedMs)
      },
      summary: {
        timeToReadyMs: roundMetric(timeToReadyMs),
        timeToFirstSuccessfulResponseMs: roundMetric(probes.firstSuccessfulAtMs - spawnedAtMs),
        idleRssBytes: steady?.rssBytes ?? null,
        postLoadRssBytes: postLoad?.rssBytes ?? null,
        idleAfterLoadRssBytes: idleAfterLoad?.rssBytes ?? null,
        latencyP50Ms: summarizeLatencies(probes.latencies).p50Ms,
        latencyP95Ms: summarizeLatencies(probes.latencies).p95Ms,
        latencyP99Ms: summarizeLatencies(probes.latencies).p99Ms,
        throughputOpsPerSecond: probes.throughputOpsPerSecond
      }
    }
  } finally {
    await stopChild(child)
  }
}

export function pathSizeBytes(path) {
  if (!existsSync(path)) {
    throw new Error(`artifact path does not exist: ${path}`)
  }
  const stat = statSync(path)
  if (stat.isFile()) {
    return stat.size
  }
  if (!stat.isDirectory()) {
    return 0
  }
  let total = 0
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = resolve(path, entry.name)
    if (entry.isDirectory()) {
      total += pathSizeBytes(child)
    } else if (entry.isFile()) {
      total += statSync(child).size
    }
  }
  return total
}

function optionalMetric(summary, key, value) {
  if (Number.isFinite(value)) {
    summary[key] = value
  }
}

export async function runScriptcNativeBenchmark(config) {
  let measuredBuildMs = config.buildMs
  if (config.buildCommand) {
    const build = await spawnMeasured({
      command: config.buildCommand,
      args: config.buildArgs ?? [],
      timeoutMs: config.buildTimeoutMs ?? config.timeoutMs
    })
    if (build.exitCode !== 0) {
      throw new Error(
        `build command exited ${build.exitCode ?? build.signal}: ${build.stderr.toString('utf8').slice(0, 1000)}`
      )
    }
    measuredBuildMs = roundMetric(build.wallMs)
  }
  const workload =
    config.mode === 'command' ? await runCommandWorkload(config) : await runServerWorkload(config)
  const summary = { ...workload.summary }
  if (config.artifactPath) {
    summary.binaryBytes = pathSizeBytes(resolve(config.artifactPath))
  }
  optionalMetric(summary, 'buildMs', measuredBuildMs)
  optionalMetric(summary, 'staticCoveragePercent', config.staticCoveragePercent)
  optionalMetric(summary, 'deferredRuntimeFenceCount', config.deferredRuntimeFences)
  optionalMetric(summary, 'nodeIslandCount', config.nodeIslands)
  return {
    schemaVersion: 1,
    kind: 'scriptc-native-runtime-benchmark',
    valid: true,
    createdAt: new Date().toISOString(),
    label: config.label,
    surface: config.surface,
    runtime: config.runtime,
    workload: config.mode,
    runtimeVersion: config.runtimeVersion ?? (config.runtime === 'node' ? process.version : null),
    machine: {
      platform: process.platform,
      arch: process.arch,
      osRelease: os.release(),
      cpuCount: os.cpus().length,
      totalMemoryBytes: os.totalmem(),
      harnessNodeVersion: process.version
    },
    command: {
      executable: config.command,
      args: config.args,
      artifactPath: config.artifactPath ?? null
    },
    inputs: {
      iterations: config.iterations,
      buildTimeoutMs: config.buildTimeoutMs,
      probeCount: config.probeCount,
      probeConcurrency: config.probeConcurrency,
      probeWarmupCount: config.probeWarmupCount,
      timeoutMs: config.timeoutMs,
      warmupMs: config.warmupMs,
      idleMs: config.idleMs,
      probePath: config.probePath,
      probeKind: config.probeKind,
      probeMethod: config.probeMethod,
      probeCommand: config.probeCommand ?? null,
      probeArgs: config.probeArgs,
      probeExpectedStatus: config.probeExpectedStatus,
      port: config.port ?? null,
      readyPattern: config.readyPattern ?? null
    },
    measurements: workload.measurements,
    summary
  }
}

export function formatScriptcNativeBenchmarkMarkdown(artifact) {
  const lines = [
    `# ${artifact.label}`,
    '',
    `- Surface: ${artifact.surface}`,
    `- Runtime: ${artifact.runtime}`,
    `- Workload: ${artifact.workload}`,
    `- Machine: ${artifact.machine.platform}/${artifact.machine.arch}, ${artifact.machine.cpuCount} CPUs, ${Math.round(artifact.machine.totalMemoryBytes / 1024 ** 3)} GiB RAM`,
    `- Runtime version: ${artifact.runtimeVersion ?? 'unrecorded'}`,
    `- Created: ${artifact.createdAt}`,
    '',
    '| Metric | Value |',
    '|---|---:|'
  ]
  for (const [key, value] of Object.entries(artifact.summary)) {
    lines.push(`| ${key} | ${formatSummaryValue(key, value)} |`)
  }
  lines.push(
    '',
    'Caveats: measurements are machine-specific and compare only artifacts collected with the same workload, fixture, probe count, and host class.'
  )
  return `${lines.join('\n')}\n`
}

function formatSummaryValue(key, value) {
  if (key.endsWith('Bytes')) {
    return `${value} bytes`
  }
  if (key.endsWith('Ms')) {
    return `${value} ms`
  }
  if (key.endsWith('Percent')) {
    return `${value}%`
  }
  if (key.endsWith('OpsPerSecond')) {
    return `${value} ops/s`
  }
  return String(value)
}

export async function runScriptcNativeBenchmarkCli(
  argv = process.argv.slice(2),
  stdout = process.stdout
) {
  const config = parseScriptcNativeBenchmarkArgs(argv)
  const artifact = await runScriptcNativeBenchmark(config)
  if (config.out) {
    const out = resolve(config.out)
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, `${JSON.stringify(artifact, null, 2)}\n`)
  }
  if (config.summaryOut) {
    const summaryOut = resolve(config.summaryOut)
    mkdirSync(dirname(summaryOut), { recursive: true })
    writeFileSync(summaryOut, formatScriptcNativeBenchmarkMarkdown(artifact))
  }
  stdout.write(`${JSON.stringify(artifact, null, 2)}\n`)
  return artifact
}

if (process.argv[1] != null && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await runScriptcNativeBenchmarkCli()
  } catch (error) {
    if (error.exitCode === 0) {
      process.stdout.write(`${error.message}\n`)
    } else {
      process.stderr.write(`${error.message}\n`)
      process.exitCode = 1
    }
  }
}
