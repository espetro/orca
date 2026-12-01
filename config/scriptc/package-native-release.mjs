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
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = resolve(new URL('..', import.meta.url).pathname, '..')
const artifactPlatform =
  process.env.ORCA_SCRIPTC_RELEASE_PLATFORM ?? `${process.platform}-${process.arch}`
const outputDir = resolve(
  process.env.ORCA_SCRIPTC_RELEASE_DIR ?? join(root, `out/scriptc-native-${artifactPlatform}`)
)
const backend = process.env.ORCA_SCRIPTC_BACKEND ?? '/tmp/orca-orcad-bundle-native'
const cli = process.env.ORCA_SCRIPTC_CLI ?? '/tmp/orca-cli-native'
const daemon = process.env.ORCA_SCRIPTC_DAEMON ?? '/tmp/daemon-entry'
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
      if (!entry.isFile() || statSync(path).size < 4096) {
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

for (const file of [backend, cli, daemon, `${daemon}.libnode`, join(root, 'out/web')]) {
  if (!existsSync(file)) {
    throw new Error(
      `missing scriptc release input ${file}; run build:scriptc-native and build:web first`
    )
  }
}
rmSync(outputDir, { recursive: true, force: true })
mkdirSync(outputDir, { recursive: true })
cpSync(backend, join(outputDir, 'orca-orcad-native'))
cpSync(cli, join(outputDir, 'orca'))
cpSync(daemon, join(outputDir, 'daemon-entry'))
if (existsSync(`${daemon}.libnode`)) {
  cpSync(`${daemon}.libnode`, join(outputDir, 'daemon-entry.libnode'), {
    recursive: true,
    verbatimSymlinks: true
  })
}
cpSync(daemon, join(outputDir, 'orca-node'))
cpSync(join(root, 'out/web'), join(outputDir, 'web'), { recursive: true })
dedupeHardlinks(outputDir)
for (const file of ['orca-orcad-native', 'orca', 'daemon-entry', 'orca-node']) {
  chmodSync(join(outputDir, file), 0o755)
}
const stackSetup =
  process.platform === 'linux'
    ? 'ulimit -s 32768 2>/dev/null || true\nexport SCR_SA_PREFAULT=0\n'
    : ''
writeFileSync(
  join(outputDir, 'orca-server'),
  `#!/bin/sh\n${stackSetup}here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\nexport ORCA_NODE_RUNTIME="$here/orca-node"\nexport ORCA_SCRIPTC_DAEMON="$here/daemon-entry"\nexport ORCA_WEB_CLIENT_ROOT="$here/web"\nexec "$here/orca-orcad-native" --web-client-root "$here/web" "$@"\n`
)
chmodSync(join(outputDir, 'orca-server'), 0o755)
writeFileSync(
  join(outputDir, 'README.txt'),
  `Orca scriptc native preview (${artifactPlatform})\n\nRun the headless Orca server and web client:\n  ./orca-server --port 6768\n\nThen open the pairing webClientUrl printed in the server's orca_server_ready line.\nUse the native CLI in a second terminal:\n  ./orca status --json\n\nIf you run the server with ORCA_USER_DATA set to a non-default profile, also set ORCA_USER_DATA_PATH to that directory for CLI commands.\n\nThis preview contains one shared scriptc-native runtime for the CLI, production backend package island, and terminal daemon, plus the shared scriptc child-runtime shim and web client.\n`
)
const archive = `${outputDir}.tar.gz`
const zstdArchive = `${outputDir}.tar.zst`
rmSync(archive, { force: true })
rmSync(zstdArchive, { force: true })
const tarArgs = (compressor, target) => [
  '-cf',
  target,
  '--use-compress-program',
  compressor,
  '-C',
  resolve(outputDir, '..'),
  outputDir.split('/').pop()
]
const compressors = [['gzip -9', archive]]
if (spawnSync('zstd', ['--version'], { stdio: 'ignore' }).status === 0) {
  compressors.push(['zstd -19 -T0 -q', zstdArchive])
}
for (const [compressor, target] of compressors) {
  const tar = spawnSync('tar', tarArgs(compressor, target), { stdio: 'inherit' })
  if (tar.status !== 0) {
    throw new Error(`tar failed with exit ${tar.status}`)
  }
}
console.log(JSON.stringify({ outputDir, archive, zstdArchive }, null, 2))
