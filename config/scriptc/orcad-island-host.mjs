// Loaded inside the scriptc Node island; keep every backend module out of the static compile graph.
export async function start(args) {
  process.argv = [process.argv[0] ?? 'node', new URL('./orcad', import.meta.url).pathname, ...args]
  await import('./src/main/orcad/main.js')
  return { started: true }
}
