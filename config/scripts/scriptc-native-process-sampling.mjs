import { spawn, execFile } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export function parsePosixProcessTable(stdout) {
  const rows = []
  for (const line of stdout.split('\n')) {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 3) {
      continue
    }
    const [pid, ppid, rssKb] = parts.map(Number)
    if (Number.isInteger(pid) && Number.isInteger(ppid) && Number.isFinite(rssKb)) {
      rows.push({ pid, ppid, rssBytes: rssKb * 1024 })
    }
  }
  return rows
}

export function parseWindowsProcessTable(stdout) {
  const rows = []
  for (const line of stdout.split(/\r?\n/)) {
    const parts = line.trim().split('\t')
    if (parts.length < 3) {
      continue
    }
    const [pid, ppid, rssBytes] = parts.map(Number)
    if (Number.isInteger(pid) && Number.isInteger(ppid) && Number.isFinite(rssBytes)) {
      rows.push({ pid, ppid, rssBytes })
    }
  }
  return rows
}

export function sumProcessTreeRss(rows, rootPid) {
  const byPid = new Map()
  const childrenByPpid = new Map()
  for (const row of rows) {
    if (!byPid.has(row.pid)) {
      byPid.set(row.pid, row)
    }
    const children = childrenByPpid.get(row.ppid) ?? []
    children.push(row.pid)
    childrenByPpid.set(row.ppid, children)
  }
  if (!byPid.has(rootPid)) {
    return null
  }
  let rssBytes = 0
  let processCount = 0
  const queue = [rootPid]
  const seen = new Set()
  while (queue.length > 0) {
    const pid = queue.shift()
    if (seen.has(pid)) {
      continue
    }
    seen.add(pid)
    const row = byPid.get(pid)
    if (!row) {
      continue
    }
    rssBytes += row.rssBytes
    processCount += 1
    queue.push(...(childrenByPpid.get(pid) ?? []))
  }
  return { rssBytes, processCount }
}

export async function processTreeSample(rootPid, platform = process.platform) {
  if (platform === 'win32') {
    const command =
      "$ErrorActionPreference = 'Stop'; Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,WorkingSetSize | ForEach-Object { [string]::Join([char]9, @($_.ProcessId, $_.ParentProcessId, $_.WorkingSetSize)) }"
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command],
      { maxBuffer: 16 * 1024 * 1024 }
    )
    return sumProcessTreeRss(parseWindowsProcessTable(stdout), rootPid)
  }
  const { stdout } = await execFileAsync('ps', ['-axo', 'pid=,ppid=,rss='], {
    maxBuffer: 16 * 1024 * 1024
  })
  return sumProcessTreeRss(parsePosixProcessTable(stdout), rootPid)
}

export function spawnMeasured(config, env = process.env) {
  return new Promise((resolvePromise, rejectPromise) => {
    const started = performance.now()
    let firstByteMs = null
    const stdoutChunks = []
    const stderrChunks = []
    const child = spawn(config.command, config.args, {
      env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      rejectPromise(new Error(`command timed out after ${config.timeoutMs}ms`))
    }, config.timeoutMs)
    const firstByte = () => {
      if (firstByteMs == null) {
        firstByteMs = performance.now() - started
      }
    }
    child.stdout.on('data', (chunk) => {
      firstByte()
      stdoutChunks.push(chunk)
    })
    child.stderr.on('data', (chunk) => {
      firstByte()
      stderrChunks.push(chunk)
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      rejectPromise(error)
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      resolvePromise({
        exitCode: code,
        signal,
        wallMs: performance.now() - started,
        firstByteMs,
        stdout: Buffer.concat(stdoutChunks),
        stderr: Buffer.concat(stderrChunks)
      })
    })
  })
}

export async function stopChild(child) {
  if (child.exitCode != null || child.signalCode != null) {
    return
  }
  const exitedPromise = new Promise((resolvePromise) =>
    child.once('exit', () => resolvePromise(true))
  )
  if (process.platform === 'win32') {
    try {
      await execFileAsync('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'])
      await Promise.race([exitedPromise, sleep(2_000)])
      return
    } catch {
      // Fall through to Node's handle if the tree is already gone.
    }
  }
  child.kill('SIGTERM')
  const exited = await Promise.race([exitedPromise, sleep(500).then(() => false)])
  if (!exited) {
    child.kill('SIGKILL')
    await Promise.race([exitedPromise, sleep(2_000)])
  }
}

export function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms))
}
