import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  symlinkSync,
  readdirSync,
  statSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = resolve(import.meta.dirname, '../..')
const scriptcRepo = process.env.SCRIPTC_REPO ?? resolve(root, '../scriptc')
const node = process.execPath
const pnpm = process.env.PNPM ?? 'pnpm'
const scriptcCompiler = process.env.SCRIPTC_CLI ?? null
function resolveLibnodeTarget(environment, platform, arch) {
  const requested = environment.SCRIPTC_TARGET ?? ''
  const targetArch =
    requested === ''
      ? arch
      : requested.startsWith('x86_64')
        ? 'x64'
        : requested.startsWith('arm64') || requested.startsWith('aarch64')
          ? 'arm64'
          : arch
  const targetPlatform =
    requested.includes('macos') || requested.includes('apple') ? 'darwin' : platform
  return targetPlatform === 'darwin'
    ? `darwin-${targetArch}`
    : `${targetPlatform}-${targetArch}-gnu`
}
const libnodeTarget = resolveLibnodeTarget(process.env, process.platform, process.arch)
const libnode =
  process.env.SCRIPTC_LIBNODE ?? join(scriptcRepo, `packages/libnode-${libnodeTarget}`)
const targets = process.argv.slice(2)
if (targets.length === 0) {
  throw new Error(
    'usage: node config/scriptc/build-native.mjs <cli|cli-static|daemon|daemon-static|orcad|orcad-thin|all> [more targets]'
  )
}
const selected = targets.includes('all') ? ['runtime'] : targets
if (selected.includes('runtime') && selected.includes('daemon')) {
  throw new Error('runtime and daemon both write /tmp/daemon-entry; build only one of them')
}

function syncExecutableModes(sourceDir, targetDir) {
  for (const entry of readdirSync(sourceDir, { withFileTypes: true })) {
    const source = join(sourceDir, entry.name)
    const target = join(targetDir, entry.name)
    if (entry.isDirectory()) {
      if (existsSync(target)) {
        syncExecutableModes(source, target)
      }
      continue
    }
    if (existsSync(target) && (statSync(source).mode & 0o111) !== 0) {
      chmodSync(target, 0o755)
    }
  }
}

function run(command, args, env = {}) {
  console.log(`+ ${command} ${args.join(' ')}`)
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ...env }
  })
  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

// scriptc: the runtime-pack link binds the host's glibc symbol versions; zig cc caps them at Orca's Ubuntu 20.04 floor.
function linuxFloorLinker() {
  if (process.platform !== 'linux' || process.env.SCRIPTC_LINKER) {
    return null
  }
  const zig = process.env.ORCA_ZIG ?? process.env.SCRIPTC_ZIG ?? 'zig'
  const probe = spawnSync(zig, ['version'], { stdio: 'ignore' })
  if (probe.error || probe.status !== 0) {
    return null
  }
  const target = process.arch === 'arm64' ? 'aarch64-linux-gnu.2.31' : 'x86_64-linux-gnu.2.31'
  const wrapper = join(root, 'out/scriptc-linux-floor-linker.sh')
  mkdirSync(dirname(wrapper), { recursive: true })
  writeFileSync(wrapper, `#!/bin/sh\nexec "${zig}" cc "$@" -target ${target}\n`)
  chmodSync(wrapper, 0o755)
  return wrapper
}
const floorLinker = linuxFloorLinker()

// scriptc: fresh checkouts do not depend on @scriptc/node; make the workspace compiler-visible.
const scriptcNodePackage = process.env.SCRIPTC_NODE_PACKAGE ?? join(scriptcRepo, 'packages/node')
const scriptcNodeLink = join(root, 'node_modules/@scriptc/node')
if (!existsSync(scriptcNodeLink) && existsSync(scriptcNodePackage)) {
  rmSync(scriptcNodeLink, { force: true })
  mkdirSync(dirname(scriptcNodeLink), { recursive: true })
  symlinkSync(scriptcNodePackage, scriptcNodeLink, 'dir')
}

if (selected.some((target) => target !== 'orcad-thin')) {
  run(pnpm, ['--dir', 'src/packages/process-host', 'build'])
}
if (selected.includes('cli') || selected.includes('cli-static')) {
  run(pnpm, ['exec', 'tsc', '-p', 'config/scriptc/tsconfig.emit-esm.json', '--pretty', 'false'])
}
if (selected.includes('daemon') || selected.includes('daemon-static')) {
  run(pnpm, [
    'exec',
    'tsc',
    '-p',
    'config/scriptc/tsconfig.emit-daemon-esm.json',
    '--pretty',
    'false'
  ])
}
if (selected.includes('orcad')) {
  run(pnpm, [
    'exec',
    'tsc',
    '-p',
    'config/scriptc/tsconfig.emit-orcad-esm.json',
    '--pretty',
    'false'
  ])
}
if (selected.includes('orcad-thin')) {
  run(pnpm, [
    'exec',
    'tsc',
    '-p',
    'config/scriptc/tsconfig.emit-orcad-thin-esm.json',
    '--pretty',
    'false'
  ])
}
if (selected.includes('orcad-island') && !selected.includes('orcad')) {
  run(pnpm, [
    'exec',
    'tsc',
    '-p',
    'config/scriptc/tsconfig.emit-orcad-esm.json',
    '--pretty',
    'false'
  ])
}
const emittedDirs = []
if (selected.includes('cli') || selected.includes('cli-static')) {
  emittedDirs.push('out-esm')
}
if (selected.includes('daemon') || selected.includes('daemon-static')) {
  emittedDirs.push('out-daemon-esm')
}
if (selected.includes('orcad') || selected.includes('orcad-island')) {
  emittedDirs.push('out-orcad-esm')
}
if (selected.includes('orcad-thin')) {
  emittedDirs.push('out-orcad-thin-esm')
}
const preparedEmittedDirs = emittedDirs.filter((dir) => existsSync(join(root, dir)))
if (preparedEmittedDirs.length > 0) {
  run(node, ['config/scriptc/prepare-emitted-esm.mjs', ...preparedEmittedDirs])
}

if (selected.includes('cli')) {
  const cliRoot = join(root, 'out-esm')
  cpSync(join(root, 'config/scriptc/cli-island-host.mjs'), join(cliRoot, 'island-host.mjs'))
  writeFileSync(
    join(cliRoot, 'package.json'),
    `${JSON.stringify({ name: '@orca/cli-backend', type: 'module' }, null, 2)}\n`
  )
  const scopedDir = join(root, 'node_modules/@orca')
  mkdirSync(scopedDir, { recursive: true })
  const link = join(scopedDir, 'cli-backend')
  rmSync(link, { recursive: true, force: true })
  symlinkSync('../../out-esm', link, process.platform === 'win32' ? 'junction' : 'dir')
  writeFileSync(join(cliRoot, 'orca'), '')
  chmodSync(join(cliRoot, 'orca'), 0o755)
}

if (selected.includes('daemon')) {
  const daemonRoot = join(root, 'out-daemon-esm')
  cpSync(join(root, 'config/scriptc/daemon-island-host.mjs'), join(daemonRoot, 'island-host.mjs'))
  writeFileSync(
    join(daemonRoot, 'package.json'),
    `${JSON.stringify({ name: '@orca/daemon-backend', type: 'module' }, null, 2)}\n`
  )
  const scopedDir = join(root, 'node_modules/@orca')
  mkdirSync(scopedDir, { recursive: true })
  const link = join(scopedDir, 'daemon-backend')
  rmSync(link, { recursive: true, force: true })
  symlinkSync('../../out-daemon-esm', link, process.platform === 'win32' ? 'junction' : 'dir')
}

if (selected.includes('orcad-bundle-island') || selected.includes('runtime')) {
  const bundledBackendRoot = join(root, 'out-scriptc-orcad-bundle')
  rmSync(bundledBackendRoot, { recursive: true, force: true })
  cpSync(join(root, 'out/orcad'), bundledBackendRoot, { recursive: true, verbatimSymlinks: true })
  for (const marker of ['.runtime-node', '.server-target', '.version']) {
    rmSync(join(bundledBackendRoot, marker), { force: true })
  }
  // Desktop packaging already ships the driver as a top-level resource; headless parity ships none.
  for (const entry of readdirSync(bundledBackendRoot)) {
    if (entry.startsWith('agent-browser-')) {
      rmSync(join(bundledBackendRoot, entry), { recursive: true, force: true })
    }
  }
  cpSync(
    join(root, 'config/scriptc/orcad-bundle-island-host.mjs'),
    join(bundledBackendRoot, 'island-host.mjs')
  )
  if (
    selected.includes('orcad-bundle-island') &&
    !selected.includes('runtime') &&
    existsSync('/tmp/daemon-entry')
  ) {
    cpSync('/tmp/daemon-entry', join(bundledBackendRoot, 'daemon-entry'))
    chmodSync(join(bundledBackendRoot, 'daemon-entry'), 0o755)
    if (existsSync('/tmp/daemon-entry.libnode')) {
      cpSync('/tmp/daemon-entry.libnode', join(bundledBackendRoot, 'daemon-entry.libnode'), {
        recursive: true,
        verbatimSymlinks: true
      })
    }
  }
  writeFileSync(
    join(bundledBackendRoot, 'package.json'),
    `${JSON.stringify({ name: '@orca/orcad-backend', type: 'commonjs' }, null, 2)}
`
  )
  const scopedDir = join(root, 'node_modules/@orca')
  mkdirSync(scopedDir, { recursive: true })
  const link = join(scopedDir, 'orcad-backend')
  rmSync(link, { recursive: true, force: true })
  symlinkSync(
    '../../out-scriptc-orcad-bundle',
    link,
    process.platform === 'win32' ? 'junction' : 'dir'
  )
}

if (selected.includes('orcad-island')) {
  const backendRoot = join(root, 'out-orcad-esm')
  cpSync(join(root, 'config/scriptc/orcad-island-host.mjs'), join(backendRoot, 'island-host.mjs'))
  writeFileSync(
    join(backendRoot, 'package.json'),
    `${JSON.stringify({ name: '@orca/orcad-backend', type: 'module' }, null, 2)}\n`
  )
  const scopedDir = join(root, 'node_modules/@orca')
  mkdirSync(scopedDir, { recursive: true })
  const link = join(scopedDir, 'orcad-backend')
  rmSync(link, { recursive: true, force: true })
  symlinkSync('../../out-orcad-esm', link, process.platform === 'win32' ? 'junction' : 'dir')
  writeFileSync(join(backendRoot, 'orcad'), '')
  chmodSync(join(backendRoot, 'orcad'), 0o755)
  const packagedDaemonDir = join(backendRoot, 'out/main')
  mkdirSync(packagedDaemonDir, { recursive: true })
  const daemonLink = join(packagedDaemonDir, 'daemon-entry.js')
  rmSync(daemonLink, { force: true })
  writeFileSync(daemonLink, "import '../../src/main/daemon/daemon-entry.js'\n")
}

if (selected.includes('daemon') || selected.includes('orcad')) {
  const packagedDaemonDir = join(root, 'config/scriptc/orcad-esm/out/main')
  mkdirSync(packagedDaemonDir, { recursive: true })
  const link = join(packagedDaemonDir, 'daemon-entry.js')
  rmSync(link, { force: true })
  symlinkSync('../../../../out-daemon-esm/src/main/daemon/daemon-entry.js', link)
}

const entries = {
  cli: ['config/scriptc/cli-island/index.mjs', '/tmp/orca-cli-native'],
  'cli-static': ['config/scriptc/cli-esm/index.mjs', '/tmp/orca-cli-static-native'],
  daemon: ['config/scriptc/daemon-island/index.mjs', '/tmp/daemon-entry'],
  'daemon-static': ['config/scriptc/daemon-esm/index.mjs', '/tmp/orca-daemon-static-native'],
  orcad: ['config/scriptc/orcad-esm/index.mjs', '/tmp/orca-orcad-native'],
  runtime: ['config/scriptc/orca-runtime-island/index.mjs', '/tmp/daemon-entry'],
  'orcad-island': ['config/scriptc/orcad-island/index.mjs', '/tmp/orca-orcad-island-native'],
  'orcad-bundle-island': ['config/scriptc/orcad-island/index.mjs', '/tmp/orca-orcad-bundle-native'],
  'orcad-thin': ['config/scriptc/orcad-thin-esm/index.mjs', '/tmp/orca-orcad-thin-native']
}
const compileOrder = [...selected].sort((a, b) => (a === 'daemon' ? -1 : b === 'daemon' ? 1 : 0))
for (const target of compileOrder) {
  const entry = entries[target]
  if (!entry) {
    throw new Error(`unknown target ${target}`)
  }
  const targetStarted = Date.now()
  if (target === 'orcad-island' && existsSync(entries.daemon[1])) {
    const packagedDaemon = join(root, 'out-orcad-esm/out/main/daemon-entry')
    cpSync(entries.daemon[1], packagedDaemon)
    chmodSync(packagedDaemon, 0o755)
  }
  const compilerCommand = scriptcCompiler ?? node
  const compilerArgs = scriptcCompiler
    ? []
    : [
        '--stack-size=8192',
        '--import',
        join(scriptcRepo, 'node_modules/tsx/dist/loader.mjs'),
        join(scriptcRepo, 'packages/cli/src/main.ts')
      ]
  run(
    compilerCommand,
    [
      ...compilerArgs,
      'build',
      entry[0],
      '-o',
      entry[1],
      '--optimization',
      'release',
      '--strip',
      '--libnode',
      target === 'orcad-island' ||
      target === 'orcad-bundle-island' ||
      target === 'runtime' ||
      target === 'cli' ||
      target === 'daemon'
        ? 'beside'
        : libnode
    ],
    {
      NODE_OPTIONS: '--max-old-space-size=16384',
      SCRIPTC_CHECKER: 'tsgo',
      SCRIPTC_CHECKER_SERVER: '0',
      GOMAXPROCS: '1',
      GOMEMLIMIT: '2500MiB',
      GOGC: '50',
      SCRIPTC_CHECK_STREAM_MODE: '1',
      SCRIPTC_INCR_LOWERING: '1',
      SCRIPTC_INCR_LOWERING_FIRST: '1',
      SCRIPTC_LIBNODE: libnode,
      ...(floorLinker === null ? {} : { SCRIPTC_LINKER: floorLinker }),
      SCRIPTC_TIMING: '1'
    }
  )
  if (target === 'orcad-bundle-island' || target === 'runtime') {
    // scriptc: package snapshots do not preserve executable bits.
    syncExecutableModes(
      join(root, 'out-scriptc-orcad-bundle'),
      `${entry[1]}.libnode/modules/repos/orca/out-scriptc-orcad-bundle`
    )
  }
  if (target === 'runtime') {
    for (const copy of [
      '/tmp/orca-orcad-bundle-native',
      '/tmp/orca-cli-native',
      '/tmp/orca-node'
    ]) {
      cpSync(entry[1], copy)
      chmodSync(copy, 0o755)
    }
  }
  console.log(`${target} scriptc wall seconds: ${((Date.now() - targetStarted) / 1000).toFixed(1)}`)
}
