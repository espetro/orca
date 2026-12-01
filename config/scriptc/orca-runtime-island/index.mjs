import { call } from '@scriptc/node'

const executableName = process.execPath.split(/[\\/]/).pop() ?? ''
const normalizedExecutable = executableName.endsWith('.exe')
  ? executableName.slice(0, -4)
  : executableName
const args = process.argv.slice(2)
const nodeScriptInvocation =
  args[0] === '-e' || args[0] === '--eval' || args.some((arg) => arg.endsWith('.js'))
const mode =
  normalizedExecutable === 'orca' || normalizedExecutable === 'orca-cli-native'
    ? 'startCli'
    : normalizedExecutable === 'daemon-entry'
      ? 'startDaemon'
      : normalizedExecutable === 'orca-node' ||
          normalizedExecutable === 'Orca Agents' ||
          nodeScriptInvocation
        ? 'startNodeScript'
        : 'startServer'

try {
  const result = await call('@orca/orcad-backend/island-host.mjs', mode, args)
  if (mode === 'startCli' || mode === 'startNodeScript') {
    process.exit(typeof result?.exitCode === 'number' ? result.exitCode : 0)
  }
} catch (error) {
  console.error(error instanceof Error ? error.stack || error.message : String(error))
  process.exit(1)
}

// Server and daemon modes run on the embedded Node event loop; keep the native side alive with it.
if (process.exitCode === undefined) {
  setInterval(() => {}, 60_000)
}
