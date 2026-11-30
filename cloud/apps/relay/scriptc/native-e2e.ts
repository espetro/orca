import { createAdaptorServer } from '@hono/node-server'
import { createRelayApp } from '../src/app.js'
import { RelayAssignmentStore } from '../src/assignment/assignment-store.js'
import { loadRelayConfig } from '../src/config.js'
import { RelayCredentialStore } from '../src/credentials/credential-store.js'
import type { RelayDatabase } from '../src/database/database.js'

const port = Number(process.env.ORCA_SCRIPTC_PROBE_PORT ?? 18080)
const origin = `http://127.0.0.1:${port}`
const cellUrl = 'https://us-cell.relay.example.test'
const config = loadRelayConfig({
  PORT: String(port),
  ORCA_RELAY_PUBLIC_URL: origin,
  ORCA_RELAY_CELL_URL: origin,
  ORCA_RELAY_AUTH_ISSUER: 'https://auth.example.test',
  ORCA_RELAY_AUTH_AUDIENCE: 'orca-relay',
  ORCA_RELAY_JWKS_URL: 'https://auth.example.test/jwks',
  ORCA_RELAY_ASSIGNMENT_SIGNING_KEY: 'test-assignment-key-with-at-least-32-bytes',
  ORCA_RELAY_ROLE: 'director',
  ORCA_RELAY_CELL_ID: 'director',
  ORCA_RELAY_REGION: 'us-central1',
  ORCA_RELAY_CELLS_JSON: JSON.stringify([
    {
      id: 'cell-us',
      url: cellUrl,
      capacityRequests: 100,
      region: 'us-central1'
    }
  ]),
  ORCA_RELAY_ADMIN_AUDIENCE: `${origin}/v1/admin/drain`,
  ORCA_RELAY_DEPLOY_SERVICE_ACCOUNT: 'deploy@example.test',
  ORCA_RELAY_RUNTIME_SERVICE_ACCOUNT: 'runtime@example.test',
  ORCA_RELAY_ADMIN_JWKS_URL: 'https://auth.example.test/jwks'
})

const database: RelayDatabase = {
  dialect: 'sqlite',
  query: async (sql) => {
    if (sql.includes('FROM relay_cells cell')) {
      return [{ cell_id: 'cell-us', cell_url: cellUrl, region: 'us-central1' }]
    }
    return []
  },
  queryLocked: async () => [],
  transaction: async (operation) => await operation(database),
  close: async () => undefined
}
const app = createRelayApp(config, {
  store: new RelayCredentialStore(database),
  assignments: new RelayAssignmentStore(database),
  drain: () => undefined,
  ready: async () => true
})
const server = createAdaptorServer({ fetch: app.fetch })
server.listen(port, () => {
  console.log(`[scriptc-native-e2e] listening on ${origin}`)
})
const shutdown = (): void => {
  server.close(() => process.exit(0))
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
