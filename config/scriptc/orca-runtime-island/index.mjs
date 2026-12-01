import { call } from '@scriptc/node'

const executableName = process.execPath.split(/[\\/]/).pop() ?? ''
const normalizedExecutable = executableName.endsWith('.exe')
  ? executableName.slice(0, -4)
  : executableName
const mode =
  normalizedExecutable === 'orca' || normalizedExecutable === 'orca-cli-native'
    ? 'startCli'
    : normalizedExecutable === 'daemon-entry'
      ? 'startDaemon'
      : normalizedExecutable === 'orca-node' || normalizedExecutable === 'Orca Agents'
        ? 'startNodeScript'
        : 'startServer'

try {
  const result = await call('@orca/orcad-backend/island-host.mjs', mode, process.argv.slice(2))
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
