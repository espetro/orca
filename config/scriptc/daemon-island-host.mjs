// Loaded inside the scriptc Node island; keep daemon modules out of the static compile graph.
export async function start(args) {
  process.argv = [
    process.argv[0] ?? 'node',
    new URL('./src/main/daemon/daemon-entry.js', import.meta.url).pathname,
    ...args
  ]
  await import('./src/main/daemon/daemon-entry.js')
  return { started: true }
}
