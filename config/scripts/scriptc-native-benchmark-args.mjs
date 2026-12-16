import { resolve } from 'node:path'

const USAGE = `Usage: node config/scripts/scriptc-native-runtime-benchmark.mjs --surface <cli|relay|orcad> --mode <command|server> (--command <path> | --node-entry <path>) [options]

Options:
  --arg <value>                  Add one argument to the measured command (repeatable)
  --label <label>                Artifact label
  --runtime <name>               Runtime name: node, scriptc-native, or another label
  --runtime-version <version>    Measured runtime version to record
  --iterations <n>               Command workload repetitions (default 5)
  --probe-count <n>              Server probe count (default 30)
  --timeout-ms <n>               Process or readiness timeout (default 30000)
  --warmup-ms <n>                Server warmup after readiness (default 1000)
  --idle-ms <n>                  Server idle hold after load (default 2000)
  --ready-pattern <regex>        stdout/stderr pattern that means the server is ready
  --port <n>                     Loopback port for HTTP probes
  --probe-path <path>            HTTP probe path (default /)
  --probe-kind <kind>            Server probe kind: http or command (default http)
  --probe-method <method>        HTTP probe method (default GET)
  --probe-command <path>         Probe command for --probe-kind command
  --probe-arg <value>            Add one probe-command argument (repeatable)
  --probe-concurrency <n>        Concurrent probe workers (default 1)
  --probe-warmup-count <n>       Unmeasured probes before measuring (default 2)
  --probe-expected-status <n>    Expected HTTP status (default 200)
  --artifact-path <path>         Binary, bundle, or directory whose size is reported
  --build-ms <n>                 Already-measured build time to record
  --build-command <path>         Build command to run once before measuring
  --build-timeout-ms <n>         Build command timeout (default 1200000)
  --build-arg <value>            Add one build-command argument (repeatable)
  --static-coverage-percent <n>  scriptc static coverage to record
  --deferred-runtime-fences <n>  Deferred runtime fence count to record
  --node-islands <n>             Node island count to record
  --out <path>                   Artifact output path
  --summary-out <path>           Markdown summary output path
`

export function parseScriptcNativeBenchmarkArgs(argv = process.argv.slice(2)) {
  const parsed = {
    args: [],
    runtime: 'node',
    iterations: 5,
    probeCount: 30,
    probeConcurrency: 1,
    probeWarmupCount: 2,
    timeoutMs: 30_000,
    warmupMs: 1_000,
    idleMs: 2_000,
    probePath: '/',
    probeKind: 'http',
    probeMethod: 'GET',
    probeArgs: [],
    probeExpectedStatus: 200,
    buildTimeoutMs: 1_200_000
  }
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    const value = () => {
      const next = argv[++index]
      if (next == null) {
        throw new Error(`${flag} requires a value`)
      }
      return next
    }
    const numberValue = (name) => {
      const raw = value()
      const number = Number(raw)
      if (!Number.isFinite(number)) {
        throw new Error(`${name} must be a number, got ${raw}`)
      }
      return number
    }
    switch (flag) {
      case '--surface':
        parsed.surface = value()
        break
      case '--mode':
        parsed.mode = value()
        break
      case '--command':
        parsed.command = value()
        break
      case '--node-entry':
        parsed.nodeEntry = value()
        break
      case '--arg':
        parsed.args.push(value())
        break
      case '--label':
        parsed.label = value()
        break
      case '--runtime':
        parsed.runtime = value()
        break
      case '--runtime-version':
        parsed.runtimeVersion = value()
        break
      case '--iterations':
        parsed.iterations = positiveInteger(numberValue(flag), flag)
        break
      case '--probe-count':
        parsed.probeCount = positiveInteger(numberValue(flag), flag)
        break
      case '--probe-concurrency':
        parsed.probeConcurrency = positiveInteger(numberValue(flag), flag)
        break
      case '--probe-warmup-count':
        parsed.probeWarmupCount = nonNegativeInteger(numberValue(flag), flag)
        break
      case '--timeout-ms':
        parsed.timeoutMs = positiveInteger(numberValue(flag), flag)
        break
      case '--warmup-ms':
        parsed.warmupMs = nonNegativeInteger(numberValue(flag), flag)
        break
      case '--idle-ms':
        parsed.idleMs = nonNegativeInteger(numberValue(flag), flag)
        break
      case '--ready-pattern':
        parsed.readyPattern = value()
        break
      case '--port':
        parsed.port = positiveInteger(numberValue(flag), flag)
        break
      case '--probe-path':
        parsed.probePath = value()
        break
      case '--probe-kind':
        parsed.probeKind = value()
        break
      case '--probe-method':
        parsed.probeMethod = value()
        break
      case '--probe-command':
        parsed.probeCommand = value()
        break
      case '--probe-arg':
        parsed.probeArgs.push(value())
        break
      case '--probe-expected-status':
        parsed.probeExpectedStatus = positiveInteger(numberValue(flag), flag)
        break
      case '--artifact-path':
        parsed.artifactPath = value()
        break
      case '--build-ms':
        parsed.buildMs = nonNegativeInteger(numberValue(flag), flag)
        break
      case '--build-command':
        parsed.buildCommand = value()
        break
      case '--build-timeout-ms':
        parsed.buildTimeoutMs = positiveInteger(numberValue(flag), flag)
        break
      case '--build-arg':
        parsed.buildArgs = [...(parsed.buildArgs ?? []), value()]
        break
      case '--static-coverage-percent':
        parsed.staticCoveragePercent = numberValue(flag)
        break
      case '--deferred-runtime-fences':
        parsed.deferredRuntimeFences = nonNegativeInteger(numberValue(flag), flag)
        break
      case '--node-islands':
        parsed.nodeIslands = nonNegativeInteger(numberValue(flag), flag)
        break
      case '--out':
        parsed.out = value()
        break
      case '--summary-out':
        parsed.summaryOut = value()
        break
      case '--help':
        throw Object.assign(new Error(USAGE), { exitCode: 0 })
      default:
        throw new Error(`Unknown argument ${flag}\n${USAGE}`)
    }
  }
  if (!parsed.surface) {
    throw new Error(`--surface is required\n${USAGE}`)
  }
  if (!parsed.mode) {
    throw new Error(`--mode is required\n${USAGE}`)
  }
  if (!['command', 'server'].includes(parsed.mode)) {
    throw new Error(`--mode must be command or server\n${USAGE}`)
  }
  if (parsed.nodeEntry) {
    if (parsed.command) {
      throw new Error('--command and --node-entry cannot be used together')
    }
    parsed.command = process.execPath
    parsed.args = [resolve(parsed.nodeEntry), ...parsed.args]
  }
  if (
    parsed.staticCoveragePercent != null &&
    (parsed.staticCoveragePercent < 0 || parsed.staticCoveragePercent > 100)
  ) {
    throw new Error('--static-coverage-percent must be between 0 and 100')
  }
  if (!['http', 'command'].includes(parsed.probeKind)) {
    throw new Error(`--probe-kind must be http or command\n${USAGE}`)
  }
  if (parsed.probeKind === 'command' && !parsed.probeCommand) {
    throw new Error(`--probe-command is required for --probe-kind command\n${USAGE}`)
  }
  if (!parsed.command) {
    throw new Error(`--command or --node-entry is required\n${USAGE}`)
  }
  parsed.label ??= `${parsed.surface}-${parsed.runtime}-${parsed.mode}`
  return parsed
}

function positiveInteger(value, name) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`)
  }
  return value
}

function nonNegativeInteger(value, name) {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative integer`)
  }
  return value
}
