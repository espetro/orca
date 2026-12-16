import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const [scriptcCli, output] = process.argv.slice(2)
if (!scriptcCli || !output) {
  console.error(
    'usage: node cloud/dev/scripts/build-scriptc-native-relay.mjs <scriptc-cli-main.js> <output-binary>'
  )
  process.exit(2)
}

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const entry = resolve(root, 'apps/relay/scriptc/native-e2e.ts')
const outputPath = resolve(output)
mkdirSync(dirname(outputPath), { recursive: true })

const result = spawnSync(
  process.execPath,
  [
    resolve(scriptcCli),
    'build',
    entry,
    '-o',
    outputPath,
    '--npm-static=pg-connection-string,pgpass,pg-cloudflare',
    '--node-islands=off'
  ],
  { cwd: root, stdio: 'inherit' }
)
process.exit(result.status ?? 1)
