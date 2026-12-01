import { call } from '@scriptc/node'

try {
  const result = await call('@orca/cli-backend/island-host.mjs', 'start', process.argv.slice(2))
  process.exit(typeof result?.exitCode === 'number' ? result.exitCode : 0)
} catch (error) {
  console.error(error instanceof Error ? error.stack || error.message : String(error))
  process.exit(1)
}
