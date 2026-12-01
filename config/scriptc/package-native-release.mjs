import {
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { createHash } from 'node:crypto'
import { basename, join, resolve } from 'node:path'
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
function replaceWithHardlink(source, target) {
  const replacement = `${target}.hardlink-${process.pid}`
  rmSync(replacement, { force: true })
  linkSync(source, replacement)
  renameSync(replacement, target)
}

/** Keep byte-identical runtime copies as hardlinks so tar stores libnode and the daemon once. */
function dedupeHardlinks(directory) {
  const byHash = new Map()
  const scan = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) {
        scan(path)
        continue
      }
      if (!entry.isFile() || statSync(path).size < 1024 * 1024) {
        continue
      }
      const hash = createHash('sha256').update(readFileSync(path)).digest('hex')
      const prior = byHash.get(hash)
      if (prior) {
        replaceWithHardlink(prior, path)
      } else {
        byHash.set(hash, path)
      }
    }
  }
  scan(directory)
}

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
cpSync(`${backend}.libnode`, join(outputDir, `${basename(backend)}.libnode`), {
  recursive: true,
  verbatimSymlinks: true
})
cpSync(cli, join(outputDir, 'orca'))
if (existsSync(`${cli}.libnode`)) {
  cpSync(`${cli}.libnode`, join(outputDir, `${basename(cli)}.libnode`), {
    recursive: true,
    verbatimSymlinks: true
  })
}
cpSync(daemon, join(outputDir, 'orca-daemon-native'))
if (existsSync(`${daemon}.libnode`)) {
  cpSync(`${daemon}.libnode`, join(outputDir, 'orca-daemon-native.libnode'), {
    recursive: true,
    verbatimSymlinks: true
  })
}
mkdirSync(join(outputDir, 'node-runtime'), { recursive: true })
cpSync(nodeRuntime, join(outputDir, 'node-runtime/node'))
cpSync(join(root, 'out/web'), join(outputDir, 'web'), { recursive: true })
dedupeHardlinks(outputDir)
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
  `Orca scriptc native preview (Linux x64)\n\nRun the headless Orca server and web client:\n  ./orca-server --port 6768\n\nThen open the pairing webClientUrl printed in the server's orca_server_ready line.\nUse the native CLI in a second terminal:\n  ./orca status --json\n\nIf you run the server with ORCA_USER_DATA set to a non-default profile, also set ORCA_USER_DATA_PATH to that directory for CLI commands.\n\nThis preview contains the scriptc-native CLI, production backend package island, terminal daemon, Node child runtime, and web client.\n`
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
