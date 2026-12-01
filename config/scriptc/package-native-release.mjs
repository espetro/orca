import { chmodSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = resolve(new URL('..', import.meta.url).pathname, '..')
const outputDir = resolve(
  process.env.ORCA_SCRIPTC_RELEASE_DIR ?? join(root, 'out/scriptc-native-linux-x64')
)
const backend = process.env.ORCA_SCRIPTC_BACKEND ?? '/tmp/orca-orcad-bundle-native'
const cli = process.env.ORCA_SCRIPTC_CLI ?? '/tmp/orca-cli-native'
const daemon = process.env.ORCA_SCRIPTC_DAEMON ?? '/tmp/orca-daemon-native'
const nodeRuntime = resolve(
  process.env.ORCA_SCRIPTC_NODE_RUNTIME ??
    join(root, 'out/node-runtime-cache/node-v24.22.3-linux-x64/bin/node')
)
for (const file of [
  backend,
  `${backend}.libnode`,
  cli,
  daemon,
  nodeRuntime,
  join(root, 'out/web')
]) {
  if (!existsSync(file)) {
    throw new Error(
      `missing scriptc release input ${file}; run build:scriptc-native and build:web first`
    )
  }
}
rmSync(outputDir, { recursive: true, force: true })
mkdirSync(outputDir, { recursive: true })
cpSync(backend, join(outputDir, 'orca-orcad-native'))
cpSync(`${backend}.libnode`, join(outputDir, 'orca-orcad-native.libnode'), {
  recursive: true,
  verbatimSymlinks: true
})
cpSync(cli, join(outputDir, 'orca'))
cpSync(daemon, join(outputDir, 'orca-daemon-native'))
mkdirSync(join(outputDir, 'node-runtime'), { recursive: true })
cpSync(nodeRuntime, join(outputDir, 'node-runtime/node'))
cpSync(join(root, 'out/web'), join(outputDir, 'web'), { recursive: true })
for (const file of ['orca-orcad-native', 'orca', 'orca-daemon-native', 'node-runtime/node']) {
  chmodSync(join(outputDir, file), 0o755)
}
writeFileSync(
  join(outputDir, 'orca-server'),
  `#!/bin/sh\nulimit -s 32768 2>/dev/null || true\nhere=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\nexport SCR_SA_PREFAULT=0\nexport ORCA_NODE_RUNTIME="$here/node-runtime/node"\nexport ORCA_WEB_CLIENT_ROOT="$here/web"\nexec "$here/orca-orcad-native" --web-client-root "$here/web" "$@"\n`
)
chmodSync(join(outputDir, 'orca-server'), 0o755)
writeFileSync(
  join(outputDir, 'README.txt'),
  `Orca scriptc native preview (Linux x64)\n\nRun the headless Orca server and web client:\n  ./orca-server --port 6768\n\nThen open the pairing webClientUrl printed in the server's orca_server_ready line.\nThe native CLI is ./orca; set ORCA_USER_DATA_PATH to the same profile directory you pass in ORCA_USER_DATA.\n\nThis preview contains the scriptc-native CLI, production backend package island, terminal daemon, Node child runtime, and web client.\n`
)
const archive = `${outputDir}.tar.gz`
rmSync(archive, { force: true })
const tar = spawnSync(
  'tar',
  ['-czf', archive, '-C', resolve(outputDir, '..'), outputDir.split('/').pop()],
  {
    stdio: 'inherit'
  }
)
if (tar.status !== 0) {
  throw new Error(`tar failed with exit ${tar.status}`)
}
console.log(JSON.stringify({ outputDir, archive }, null, 2))
