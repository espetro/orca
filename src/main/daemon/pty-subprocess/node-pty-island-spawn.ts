// scriptc: node-pty objects stay inside the Node island; only JSON health results cross.
import { spawn } from 'node-pty'

export type NodePtyHealthProbeIslandResult =
  | { kind: 'ok' }
  | { kind: 'spawn-error'; message: string }
  | { kind: 'exit'; exitCode: number }
  | { kind: 'timeout' }

export async function runNodePtyHealthProbeInIsland(
  file: string,
  argsJson: string,
  name: string,
  cols: number,
  rows: number,
  cwd: string,
  envJson: string,
  useConptyDll: boolean,
  timeoutMs: number
): Promise<NodePtyHealthProbeIslandResult> {
  let proc: ReturnType<typeof spawn>
  try {
    const args: string[] = JSON.parse(argsJson)
    const env: Record<string, string> = JSON.parse(envJson)
    proc = spawn(file, args, {
      name,
      cols,
      rows,
      cwd,
      env,
      ...(process.platform === 'win32' ? { useConptyDll } : {})
    })
  } catch (error) {
    return { kind: 'spawn-error', message: error instanceof Error ? error.message : String(error) }
  }

  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) {
        return
      }
      settled = true
      try {
        proc.kill()
      } catch {}
      resolve({ kind: 'timeout' })
    }, timeoutMs)
    proc.onExit(({ exitCode }) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      if (process.platform === 'win32') {
        try {
          proc.kill()
        } catch {}
      }
      resolve(exitCode === 0 ? { kind: 'ok' } : { kind: 'exit', exitCode })
    })
  })
}
