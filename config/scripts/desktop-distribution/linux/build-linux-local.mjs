#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const {
  ELF_MACHINE_BY_ARCH,
  readElfMachine
} = require('../../native-build/linux/verify-linux-glibc-floor.cjs')

function pruneForeignArchLinuxBinaries(rootDir, arch) {
  const expectedMachine = ELF_MACHINE_BY_ARCH[arch]
  if (expectedMachine === undefined || !existsSync(rootDir)) {
    return
  }
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name)
      if (entry.isSymbolicLink()) {
        continue
      }
      if (entry.isDirectory()) {
        walk(fullPath)
        continue
      }
      if (!entry.isFile()) {
        continue
      }
      const machine = readElfMachine(fullPath)
      if (machine !== null && machine !== expectedMachine) {
        rmSync(fullPath, { force: true })
      }
    }
  }
  walk(rootDir)
}

const SUPPORTED_ARCHES = new Set(['x64', 'arm64'])

/** Select the local Linux package architecture without relying on builder defaults. */
export function resolveLinuxBuildArch({
  platform = process.platform,
  hostArch = process.arch,
  requestedArch = process.env.ORCA_LINUX_BUILD_ARCH
} = {}) {
  const arch = requestedArch ?? (platform === 'linux' ? hostArch : 'x64')
  if (!SUPPORTED_ARCHES.has(arch)) {
    throw new Error(
      `Unsupported Linux build architecture: ${arch}. Use ORCA_LINUX_BUILD_ARCH=x64|arm64.`
    )
  }
  return arch
}

/** Stage optional scriptc-native binaries immediately before packaging; out/ is rebuilt before this script runs. */
export function stageScriptcLinuxArtifacts({
  environment = process.env,
  cwd = resolve(import.meta.dirname, '../../../..')
} = {}) {
  if (environment.ORCA_SCRIPTC_NATIVE_RELEASE !== '1') {
    return []
  }
  const staged = []
  const daemonSource = environment.ORCA_SCRIPTC_DAEMON ?? '/tmp/daemon-entry'
  const stagingDir = resolve(cwd, 'out/native/scriptc-daemon')
  const daemonTarget = join(stagingDir, 'daemon-entry')
  rmSync(resolve(cwd, 'out/main/daemon-entry'), { force: true })
  rmSync(resolve(cwd, 'out/main/daemon-entry.libnode'), { recursive: true, force: true })
  rmSync(stagingDir, { recursive: true, force: true })
  mkdirSync(dirname(daemonTarget), { recursive: true })
  copyFileSync(daemonSource, daemonTarget)
  chmodSync(daemonTarget, 0o755)
  staged.push(daemonTarget)
  const daemonIslandSource = `${daemonSource}.libnode`
  const daemonIslandTarget = `${daemonTarget}.libnode`
  if (existsSync(daemonIslandSource)) {
    cpSync(daemonIslandSource, daemonIslandTarget, { recursive: true, verbatimSymlinks: true })
    pruneForeignArchLinuxBinaries(
      daemonIslandTarget,
      resolveLinuxBuildArch({ requestedArch: environment.ORCA_LINUX_BUILD_ARCH })
    )
    staged.push(daemonIslandTarget)
  }
  return staged
}

export function buildLinuxElectronBuilderArgs(arch, extraArgs = []) {
  if (!SUPPORTED_ARCHES.has(arch)) {
    throw new Error(`Unsupported Linux build architecture: ${arch}`)
  }
  return [
    'exec',
    'electron-builder',
    '--config',
    'config/electron-builder.config.cjs',
    '--linux',
    'AppImage',
    'deb',
    'rpm',
    `--${arch}`,
    ...extraArgs
  ]
}

export function runLocalLinuxBuild({
  arch = resolveLinuxBuildArch(),
  extraArgs = [],
  environment = process.env,
  execFile = execFileSync,
  platform = process.platform,
  cwd = resolve(import.meta.dirname, '../../../..')
} = {}) {
  const env = { ...environment }
  if (arch === 'arm64') {
    env.ORCA_LINUX_ARM64_RELEASE = '1'
  } else {
    delete env.ORCA_LINUX_ARM64_RELEASE
  }
  stageScriptcLinuxArtifacts({ environment, cwd })
  const pnpm = platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
  execFile(pnpm, buildLinuxElectronBuilderArgs(arch, extraArgs), {
    cwd,
    env,
    stdio: 'inherit'
  })
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  runLocalLinuxBuild({ extraArgs: process.argv.slice(2) })
}
