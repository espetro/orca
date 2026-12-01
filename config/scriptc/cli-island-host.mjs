// Loaded inside the scriptc Node island; keep the CLI graph out of the static compile graph.
export async function start(args) {
  process.argv = [process.argv[0] ?? 'node', new URL('./orca', import.meta.url).pathname, ...args]
  const [{ main }, store] = await Promise.all([
    import('./cli/index.js'),
    import('./shared/remote-runtime/host-store/runtime-environment-store-execution.js')
  ])
  try {
    await main(args, undefined, (commandPath) => {
      if (commandPath[0] !== 'serve') {
        store.useInlineEnvironmentStoreForCli()
      }
    })
  } finally {
    await store.closeAdmittedEnvironmentStore()
  }
  return { exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0 }
}
