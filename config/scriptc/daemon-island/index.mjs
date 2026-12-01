import { call } from '@scriptc/node'

try {
  await call('@orca/daemon-backend/island-host.mjs', 'start', process.argv.slice(2))
} catch (error) {
  console.error(error instanceof Error ? error.stack || error.message : String(error))
  process.exit(1)
}

// The daemon runs on the embedded Node event loop; keep the native side alive with it.
setInterval(() => {}, 60_000)
