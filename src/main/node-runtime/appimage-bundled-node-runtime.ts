import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { chmod, copyFile, mkdir, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  APPIMAGE_NODE_RUNTIME_SEGMENTS,
  appImageNodeRuntimeTarget
} from '../../shared/desktop-distribution/appimage/appimage-node-runtime'
import {
  NODE_RUNTIME_ASSETS,
  NODE_RUNTIME_PIN,
  type ServerTarget
} from '../../shared/node-runtime/node-runtime-pin'
import { verifyFileSha256 } from './pinned-runtime-materializer'

function fileSha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

export type AppImageNodeRuntime = {
  path: string
  target: ServerTarget
  executableSha256: string
  runtimeSha256: string
  sharedLibnode?: { path: string; sha256: string }
}

export function findAppImageNodeRuntime(
  resourcesPath: string | undefined,
  arch: string = process.arch,
  platform: NodeJS.Platform = process.platform
): AppImageNodeRuntime | null {
  const target = appImageNodeRuntimeTarget(arch)
  if (platform !== 'linux' || !resourcesPath || !target) {
    return null
  }
  const path = join(resourcesPath, ...APPIMAGE_NODE_RUNTIME_SEGMENTS)
  if (!existsSync(path)) {
    return null
  }
  const libnodePath = join(
    resourcesPath,
    'scriptc-daemon',
    'daemon-entry.libnode',
    'libnode.so.137'
  )
  const manifestPath = join(
    resourcesPath,
    'scriptc-daemon',
    'daemon-entry.libnode',
    'manifest.json'
  )
  // scriptc: unified native releases can share one exact-pin libnode instead of packing static Node twice.
  if (existsSync(libnodePath) && existsSync(manifestPath)) {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the scriptc pack manifest schema is validated by the compiler that produced it; only this optional hash field is consumed here.
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      nodeVersion?: unknown
      files?: { 'libnode.so.137'?: { sha256?: unknown } }
    }
    const sha256 = manifest.files?.['libnode.so.137']?.sha256
    if (typeof sha256 === 'string' && manifest.nodeVersion === NODE_RUNTIME_PIN.version) {
      const executableSha256 = fileSha256(path)
      return {
        path,
        target,
        executableSha256,
        runtimeSha256: createHash('sha256').update(`${executableSha256}:${sha256}`).digest('hex'),
        sharedLibnode: { path: libnodePath, sha256 }
      }
    }
  }
  const executableSha256 = NODE_RUNTIME_ASSETS[target].executableSha256
  return { path, target, executableSha256, runtimeSha256: executableSha256 }
}

/** Publish copied bytes only after verifying the packaged runtime payload. */
export async function copyVerifiedAppImageNodeRuntime(
  runtime: AppImageNodeRuntime,
  destination: string
): Promise<void> {
  await mkdir(dirname(destination), { recursive: true })
  const staging = `${destination}.copy-${process.pid}-${randomUUID()}`
  const libnodeStaging = `${join(dirname(destination), 'libnode.so.137')}.copy-${process.pid}-${randomUUID()}`
  try {
    await copyFile(runtime.path, staging)
    await verifyFileSha256(staging, runtime.executableSha256, 'bundled Node')
    if (runtime.sharedLibnode) {
      await copyFile(runtime.sharedLibnode.path, libnodeStaging)
      await verifyFileSha256(libnodeStaging, runtime.sharedLibnode.sha256, 'bundled libnode')
      await rename(libnodeStaging, join(dirname(destination), 'libnode.so.137'))
    }
    await chmod(staging, 0o755)
    await rename(staging, destination)
  } finally {
    await rm(libnodeStaging, { force: true })
    await rm(staging, { force: true })
  }
}
