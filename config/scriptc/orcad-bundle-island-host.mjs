// Loaded inside the scriptc Node island; the production bundle keeps Orca's backend out of the static graph.
import { createRequire } from 'node:module'

export async function start(args) {
  const serverPath = new URL('./orcad-server.js', import.meta.url).pathname
  process.argv = [process.argv[0] ?? 'node', serverPath, ...args]
  createRequire(import.meta.url)('./orcad-server.js')
  return { started: true }
}
