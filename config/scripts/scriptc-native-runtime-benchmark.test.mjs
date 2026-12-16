import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseScriptcNativeBenchmarkArgs } from './scriptc-native-benchmark-args.mjs'
import {
  parsePosixProcessTable,
  parseWindowsProcessTable,
  sumProcessTreeRss
} from './scriptc-native-process-sampling.mjs'
import {
  formatScriptcNativeBenchmarkMarkdown,
  median,
  percentile,
  runScriptcNativeBenchmark
} from './scriptc-native-runtime-benchmark.mjs'

async function loopbackPort() {
  const server = createServer()
  await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise))
  const port = server.address().port
  await new Promise((resolvePromise) => server.close(resolvePromise))
  return port
}

describe('scriptc native runtime benchmark', () => {
  it('parses command workload arguments and expands a node entry point', () => {
    const parsed = parseScriptcNativeBenchmarkArgs([
      '--surface',
      'cli',
      '--mode',
      'command',
      '--node-entry',
      'out/cli/index.js',
      '--arg',
      '--help',
      '--runtime',
      'node',
      '--runtime-version',
      'v-test',
      '--iterations',
      '3',
      '--artifact-path',
      'out/cli/index.js',
      '--static-coverage-percent',
      '88.5',
      '--deferred-runtime-fences',
      '2',
      '--node-islands',
      '1',
      '--build-command',
      'pnpm',
      '--build-timeout-ms',
      '6000',
      '--build-arg',
      'build:relay',
      '--probe-kind',
      'command',
      '--probe-command',
      'orca',
      '--probe-arg',
      'worktree list',
      '--probe-concurrency',
      '2',
      '--probe-warmup-count',
      '3'
    ])

    expect(parsed.command).toBe(process.execPath)
    expect(parsed.args[0].endsWith('out/cli/index.js')).toBe(true)
    expect(parsed.args[1]).toBe('--help')
    expect(parsed.runtimeVersion).toBe('v-test')
    expect(parsed.iterations).toBe(3)
    expect(parsed.staticCoveragePercent).toBe(88.5)
    expect(parsed.deferredRuntimeFences).toBe(2)
    expect(parsed.nodeIslands).toBe(1)
    expect(parsed.buildCommand).toBe('pnpm')
    expect(parsed.buildTimeoutMs).toBe(6000)
    expect(parsed.buildArgs).toEqual(['build:relay'])
    expect(parsed.probeKind).toBe('command')
    expect(parsed.probeCommand).toBe('orca')
    expect(parsed.probeArgs).toEqual(['worktree list'])
    expect(parsed.probeConcurrency).toBe(2)
    expect(parsed.probeWarmupCount).toBe(3)
  })

  it('computes nearest-rank percentiles and medians from unordered samples', () => {
    expect(percentile([10, 1, 100, 30], 0.5)).toBe(10)
    expect(percentile([10, 1, 100, 30], 0.95)).toBe(100)
    expect(median([10, 1, 100, 30])).toBe(20)
  })

  it('sums rss over descendants without counting sibling processes', () => {
    const rows = [
      { pid: 10, ppid: 1, rssBytes: 100 },
      { pid: 11, ppid: 10, rssBytes: 40 },
      { pid: 12, ppid: 11, rssBytes: 30 },
      { pid: 13, ppid: 1, rssBytes: 999 }
    ]

    expect(sumProcessTreeRss(rows, 10)).toEqual({ processCount: 3, rssBytes: 170 })
    expect(sumProcessTreeRss(rows, 99)).toBeNull()
  })

  it('parses posix and windows process-table rows', () => {
    expect(parsePosixProcessTable(' 10   1 2048\n 11  10 1024\n')).toEqual([
      { pid: 10, ppid: 1, rssBytes: 2048 * 1024 },
      { pid: 11, ppid: 10, rssBytes: 1024 * 1024 }
    ])
    expect(parseWindowsProcessTable('10\t1\t4096\r\n11\t10\t8192\r\n')).toEqual([
      { pid: 10, ppid: 1, rssBytes: 4096 },
      { pid: 11, ppid: 10, rssBytes: 8192 }
    ])
  })

  it('measures end-to-end command probes against a running server workload', async () => {
    const port = await loopbackPort()
    const serverEntry = resolve('config/fixtures/scriptc-native-benchmark/server-fixture.mjs')
    const probeEntry = resolve('config/fixtures/scriptc-native-benchmark/command-fixture.mjs')

    const artifact = await runScriptcNativeBenchmark({
      surface: 'orcad',
      mode: 'server',
      command: process.execPath,
      args: [serverEntry, String(port)],
      label: 'fixture-command-probe',
      runtime: 'node',
      probeCount: 2,
      probeConcurrency: 1,
      probeWarmupCount: 1,
      probeKind: 'command',
      probeCommand: process.execPath,
      probeArgs: [probeEntry],
      probeMethod: 'GET',
      probeExpectedStatus: 200,
      timeoutMs: 10_000,
      warmupMs: 10,
      idleMs: 10,
      readyPattern: 'scriptc native fixture ready',
      port
    })

    expect(artifact.summary.latencyP50Ms).toBeGreaterThan(0)
    expect(artifact.summary.throughputOpsPerSecond).toBeGreaterThan(0)
    expect(artifact.inputs.probeKind).toBe('command')
  }, 15_000)

  it('formats a human summary with units and machine caveats', () => {
    const markdown = formatScriptcNativeBenchmarkMarkdown({
      label: 'fixture',
      surface: 'cli',
      runtime: 'node',
      runtimeVersion: 'v24.0.0',
      workload: 'command',
      createdAt: '2026-11-30T00:00:00.000Z',
      machine: {
        platform: 'darwin',
        arch: 'arm64',
        cpuCount: 10,
        totalMemoryBytes: 16 * 1024 ** 3,
        nodeVersion: 'v24.0.0'
      },
      summary: {
        coldStartupMs: 12.5,
        binaryBytes: 100,
        throughputOpsPerSecond: 40
      }
    })

    expect(markdown).toContain('| coldStartupMs | 12.5 ms |')
    expect(markdown).toContain('| binaryBytes | 100 bytes |')
    expect(markdown).toContain('| throughputOpsPerSecond | 40 ops/s |')
    expect(markdown).toContain('machine-specific')
  })

  it('measures a real short-lived command workload', async () => {
    const entry = resolve('config/fixtures/scriptc-native-benchmark/command-fixture.mjs')

    const artifact = await runScriptcNativeBenchmark({
      surface: 'cli',
      mode: 'command',
      command: process.execPath,
      args: [entry],
      label: 'fixture-command',
      runtime: 'node',
      iterations: 2,
      timeoutMs: 10_000
    })

    expect(artifact.kind).toBe('scriptc-native-runtime-benchmark')
    expect(artifact.summary.coldStartupMs).toBeGreaterThan(0)
    expect(artifact.summary.timeToFirstByteMs).toBeGreaterThan(0)
    expect(artifact.measurements.runs).toHaveLength(2)
    expect(new Set(artifact.measurements.runs.map((run) => run.stdoutSha256)).size).toBe(1)
  })

  it('measures readiness, rss, latency, and throughput for a real loopback server', async () => {
    const port = await loopbackPort()
    const entry = resolve('config/fixtures/scriptc-native-benchmark/server-fixture.mjs')

    const artifact = await runScriptcNativeBenchmark({
      surface: 'relay',
      mode: 'server',
      command: process.execPath,
      args: [entry, String(port)],
      label: 'fixture-server',
      runtime: 'node',
      probeCount: 4,
      probeConcurrency: 1,
      probeWarmupCount: 1,
      timeoutMs: 10_000,
      warmupMs: 10,
      idleMs: 10,
      readyPattern: 'scriptc native fixture ready',
      port,
      probePath: '/',
      probeKind: 'http',
      probeMethod: 'GET',
      probeArgs: [],
      probeExpectedStatus: 200
    })

    expect(artifact.summary.timeToReadyMs).toBeGreaterThan(0)
    expect(artifact.summary.timeToFirstSuccessfulResponseMs).toBeGreaterThan(0)
    expect(artifact.summary.idleRssBytes).toBeGreaterThan(0)
    expect(artifact.summary.postLoadRssBytes).toBeGreaterThan(0)
    expect(artifact.summary.latencyP50Ms).toBeGreaterThan(0)
    expect(artifact.summary.latencyP95Ms).toBeGreaterThanOrEqual(artifact.summary.latencyP50Ms)
    expect(artifact.summary.throughputOpsPerSecond).toBeGreaterThan(0)
    expect(artifact.measurements.probeLatenciesMs).toHaveLength(4)
  }, 15_000)
})
