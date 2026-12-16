import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export function createLocalBuildVersion(baseVersion, timestamp, commit) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(baseVersion)) {
    throw new Error(`Package version is not valid semver: ${baseVersion}`)
  }
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
    throw new Error('Local build timestamp is invalid.')
  }
  const sanitizedCommit = commit.replace(/[^0-9A-Za-z-]/g, '').slice(0, 12)
  if (!sanitizedCommit) {
    throw new Error('Git commit identity is empty.')
  }
  const suffix = `local.${timestamp}.${sanitizedCommit}`
  return baseVersion.includes('-') ? `${baseVersion}.${suffix}` : `${baseVersion}-${suffix}`
}

function resolveScriptcMacArch(environment) {
  const arch = environment.ORCA_MAC_BUILD_ARCH ?? process.arch
  if (!['x64', 'arm64'].includes(arch)) {
    throw new Error(`Unsupported macOS scriptc build architecture: ${arch}`)
  }
  return arch
}

/** Stage optional scriptc-native daemon artifacts immediately before packaging; out/ is rebuilt earlier. */
export function stageScriptcMacArtifacts({
  environment = process.env,
  cwd = resolve(import.meta.dirname, '../../../..')
} = {}) {
  if (environment.ORCA_SCRIPTC_NATIVE_RELEASE !== '1') {
    return []
  }
  rmSync(resolve(cwd, 'out/main/daemon-entry'), { force: true })
  rmSync(resolve(cwd, 'out/main/daemon-entry.libnode'), { recursive: true, force: true })
  const sources = Object.entries({
    arm64: environment.ORCA_SCRIPTC_DAEMON_ARM64,
    x64: environment.ORCA_SCRIPTC_DAEMON_X64
  }).filter((entry) => entry[1])
  if (sources.length === 0) {
    sources.push([
      resolveScriptcMacArch(environment),
      environment.ORCA_SCRIPTC_DAEMON ?? '/tmp/daemon-entry'
    ])
  }
  const staged = []
  for (const [arch, daemonSource] of sources) {
    const stagingDir = resolve(cwd, `out/native/scriptc-daemon-${arch}`)
    const daemonTarget = join(stagingDir, 'daemon-entry')
    rmSync(stagingDir, { recursive: true, force: true })
    mkdirSync(dirname(daemonTarget), { recursive: true })
    copyFileSync(daemonSource, daemonTarget)
    chmodSync(daemonTarget, 0o755)
    staged.push(daemonTarget)
    const islandSource = `${daemonSource}.libnode`
    if (existsSync(islandSource)) {
      cpSync(islandSource, `${daemonTarget}.libnode`, { recursive: true, verbatimSymlinks: true })
      staged.push(`${daemonTarget}.libnode`)
    }
  }
  return staged
}

export function getLocalBuildIdentity() {
  const packageJson = JSON.parse(readFileSync(resolve('package.json'), 'utf8'))
  const commit = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
    encoding: 'utf8'
  }).trim()
  return {
    commit,
    version: createLocalBuildVersion(packageJson.version, Date.now(), commit)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const identity = getLocalBuildIdentity()
  console.log(`[build:mac] local update version ${identity.version}`)
  stageScriptcMacArtifacts()
  const nativeArch =
    process.env.ORCA_SCRIPTC_NATIVE_RELEASE === '1'
      ? resolveScriptcMacArch(process.env)
      : process.arch
  const archArgs = process.env.ORCA_SCRIPTC_NATIVE_RELEASE === '1' ? [`--${nativeArch}`] : []
  execFileSync(
    process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
    [
      'exec',
      'electron-builder',
      '--config',
      'config/electron-builder.config.cjs',
      '--mac',
      ...archArgs,
      '--publish',
      'never'
    ],
    {
      env: {
        ...process.env,
        ORCA_BUILD_COMMIT: identity.commit,
        ORCA_LOCAL_BUILD_VERSION: identity.version
      },
      stdio: 'inherit'
    }
  )
}
