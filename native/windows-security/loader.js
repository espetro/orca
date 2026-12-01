'use strict'

const { realpathSync } = require('node:fs')
const { realpath } = require('node:fs/promises')
const { createRequire } = require('node:module')
const { basename, isAbsolute, join, relative, toNamespacedPath } = require('node:path')

function isInsidePackageRoot(real, root) {
  const fromRoot = relative(root, real)
  return fromRoot !== '' && !fromRoot.startsWith('..') && !isAbsolute(fromRoot)
}

function trustedPackagePath(resolved, roots) {
  const real = realpathSync(resolved)
  if (roots.some((root) => isInsidePackageRoot(real, realpathSync(root)))) {
    return real
  }
  throw new Error(`refusing @orca/windows-security outside the app: ${real}`)
}

async function trustedPackagePathAsync(resolved, roots) {
  const real = await realpath(resolved)
  for (const root of roots) {
    if (isInsidePackageRoot(real, await realpath(root))) {
      return real
    }
  }
  throw new Error(`refusing @orca/windows-security outside the app: ${real}`)
}

/** Namespace paths once for MAX_PATH-limited Win32 APIs, and serialize async writes per path. */
function prepareWindowsSecurityAddon(raw) {
  const writes = new Map()
  const inPathOrder = (path, write) => {
    const namespaced = toNamespacedPath(path)
    const key = namespaced.toLowerCase()
    const run = () => write(namespaced)
    const next = (writes.get(key) ?? Promise.resolve()).then(run, run)
    const settled = next.catch(() => undefined)
    writes.set(key, settled)
    void settled.then(() => {
      if (writes.get(key) === settled) {
        writes.delete(key)
      }
    })
    return next
  }
  return {
    userSid: raw.currentUserSid(),
    addon: {
      getDaclAces: (path) => raw.getDaclAces(toNamespacedPath(path)),
      setDaclSddl: (path, sddl) => raw.setDaclSddl(toNamespacedPath(path), sddl),
      setDaclSddlAsync: (path, sddl) =>
        inPathOrder(path, (namespaced) => raw.setDaclSddlAsync(namespaced, sddl)),
      createFileWithDacl: (path, sddl, data, strict) =>
        raw.createFileWithDacl(toNamespacedPath(path), sddl, data, strict),
      readFileWithDacl: (path, maxBytes) => raw.readFileWithDacl(toNamespacedPath(path), maxBytes),
      readGenericCredential: (target) => raw.readGenericCredential(target),
      writeGenericCredential: (target, user, data) =>
        raw.writeGenericCredential(target, user, data),
      grantAccess: (path, sid, mask, options) =>
        raw.grantAccess(toNamespacedPath(path), sid, mask, options),
      grantAccessAsync: (path, sid, mask, options) =>
        inPathOrder(path, (namespaced) => raw.grantAccessAsync(namespaced, sid, mask, options)),
      clearStdHandleInheritance: () => raw.clearStdHandleInheritance(),
      spawnDetachedIsolated: (file, commandLine, cwd, environmentBlock, onExit) =>
        raw.spawnDetachedIsolated(file, commandLine, cwd, environmentBlock, onExit),
      isolatedSpawnBreaksAwayFromJob: () => raw.isolatedSpawnBreaksAwayFromJob(),
      tcpClientOwnerAsync: (clientHost, clientPort, serverHost, serverPort) =>
        raw.tcpClientOwnerAsync(clientHost, clientPort, serverHost, serverPort),
      hasNativeExport: (name) => raw.hasNativeExport(name)
    }
  }
}

function createWindowsSecurityLoader({ stagedFilename, moduleFile, moduleDirectory }) {
  const nativeLookupDirectory =
    basename(moduleDirectory) === 'secure-storage' &&
    (basename(moduleFile) === 'windows-security-addon.ts' ||
      basename(moduleFile) === 'windows-security-addon.js')
      ? join(moduleDirectory, '..')
      : moduleDirectory
  // The loader is itself inside @orca/windows-security, so its own filename is a stable
  // resolution base even when the caller is ESM and has no CommonJS module filename.
  const requireFromHere = createRequire(__filename)

  /** Packaged resources or checkout root; electron-vite chunks sit one level deeper in out/main/chunks. */
  const appRoots = () => {
    const checkout =
      basename(nativeLookupDirectory) === 'chunks'
        ? join(nativeLookupDirectory, '..', '..', '..')
        : join(nativeLookupDirectory, '..', '..')
    const loaderPackageRoot = __dirname
    const loaderAppRoot = loaderPackageRoot.includes(`${join('node_modules', '@orca')}`)
      ? join(loaderPackageRoot, '..', '..', '..')
      : join(loaderPackageRoot, '..', '..')
    const roots = [checkout, loaderAppRoot]
    return 'resourcesPath' in process && typeof process.resourcesPath === 'string'
      ? [process.resourcesPath, ...roots]
      : roots
  }

  const loadOnce = () => {
    if (process.platform !== 'win32') {
      return { error: `unsupported on ${process.platform}` }
    }
    const failures = []
    const candidates = [
      () => join(nativeLookupDirectory, stagedFilename),
      () => join(nativeLookupDirectory, '..', '..', stagedFilename),
      () => trustedPackagePath(requireFromHere.resolve('@orca/windows-security'), appRoots())
    ]
    for (const candidate of candidates) {
      try {
        const modulePath = candidate()
        return { ...prepareWindowsSecurityAddon(requireFromHere(modulePath)), modulePath }
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error))
      }
    }
    return { error: failures.join('; ') }
  }

  const loadOnceAsync = async () => {
    if (process.platform !== 'win32') {
      return { error: `unsupported on ${process.platform}` }
    }
    const failures = []
    const candidates = [
      () => join(nativeLookupDirectory, stagedFilename),
      () => join(nativeLookupDirectory, '..', '..', stagedFilename),
      () => trustedPackagePathAsync(requireFromHere.resolve('@orca/windows-security'), appRoots())
    ]
    for (const candidate of candidates) {
      try {
        const modulePath = await candidate()
        return { ...prepareWindowsSecurityAddon(requireFromHere(modulePath)), modulePath }
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error))
      }
    }
    return { error: failures.join('; ') }
  }

  return { loadOnce, loadOnceAsync }
}

module.exports = {
  createWindowsSecurityLoader,
  prepareWindowsSecurityAddon,
  trustedPackagePath,
  trustedPackagePathAsync
}
