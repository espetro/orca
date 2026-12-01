// Loaded inside the scriptc Node island; the production bundle keeps Orca's backend out of the static graph.
import { Module, createRequire, enableCompileCache } from 'node:module'
import { join } from 'node:path'

const requireHere = createRequire(import.meta.url)
if (process.env.ORCA_USER_DATA) {
  try {
    enableCompileCache(join(process.env.ORCA_USER_DATA, 'scriptc-compile-cache'))
  } catch {
    // Cache availability must not change runtime startup.
  }
}

function writeProcessArgv(scriptName, args) {
  process.argv = [
    process.argv[0] ?? 'node',
    scriptName.includes('/') || /^[A-Za-z]:[\\/]/.test(scriptName)
      ? scriptName
      : new URL(`./${scriptName}`, import.meta.url).pathname,
    ...args
  ]
}

function waitForEmbeddedExit() {
  return new Promise((resolve) => process.once('beforeExit', resolve))
}

function takeNodeScript(args) {
  if (args[0] === '--') {
    return { scriptPath: args[1], scriptArgs: args.slice(2), nodeArgs: [] }
  }
  const scriptIndex = args.findIndex((arg) => !arg.startsWith('-'))
  if (scriptIndex === -1) {
    return { scriptPath: undefined, scriptArgs: [], nodeArgs: args }
  }
  return {
    scriptPath: args[scriptIndex],
    scriptArgs: args.slice(scriptIndex + 1),
    nodeArgs: args.slice(0, scriptIndex)
  }
}

// scriptc: keeps lazy runtime modules inside the island without loading them at startup.
export function resolveLazyRuntimeModules() {
  requireHere.resolve('@linear/sdk')
  requireHere.resolve('emojibase-data/en/shortcodes/emojibase.json')
}

export async function startServer(args) {
  writeProcessArgv('orcad-server.js', args)
  requireHere('./orcad-server.js')
  return { started: true }
}

export async function startDaemon(args) {
  writeProcessArgv('daemon-entry.js', args)
  requireHere('./daemon-entry.js')
  return { started: true }
}

export async function startCli(args) {
  const cliPath = new URL('./out/cli/index.js', import.meta.url).pathname
  writeProcessArgv(cliPath, args)
  Module.runMain(cliPath)
  await waitForEmbeddedExit()
  return { exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0 }
}

export async function startNodeScript(args) {
  if (args[0] === '-e' || args[0] === '--eval') {
    const source = args[1] ?? ''
    process.argv = [process.argv[0] ?? 'node', '[eval]', ...args.slice(2)]
    const evalModule = new Module('[eval]', null)
    evalModule.filename = join(process.cwd(), '[eval]')
    evalModule.paths = Module._nodeModulePaths(process.cwd())
    evalModule._compile(source, evalModule.filename)
    await waitForEmbeddedExit()
    return { exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0 }
  }
  const { scriptPath, scriptArgs } = takeNodeScript(args)
  if (!scriptPath) {
    console.error('orca scriptc node shim requires a script path or -e source')
    return { exitCode: 1 }
  }
  if (scriptPath.endsWith('/daemon-entry.js') || scriptPath === 'daemon-entry.js') {
    await startDaemon(scriptArgs)
    await waitForEmbeddedExit()
    return { exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0 }
  }
  writeProcessArgv(scriptPath, scriptArgs)
  requireHere(scriptPath)
  await waitForEmbeddedExit()
  return { exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0 }
}
