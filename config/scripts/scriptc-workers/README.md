# scriptc worker compilation (experimental)

Compile orca's worker entries to zero-dependency native binaries with the
[scriptc](https://github.com/espetro/scriptc) beta compiler (`develop`
branch). This is research infrastructure, not the shipping distribution.

## Proven so far

| worker entry | graph size | compile time | binary | status |
|---|---|---|---|---|
| ports/port-scan-command-worker-entry.ts | 107KB | 16s | 4.8MB | end-to-end protocol round-trip byte-identical with Node |
| ipc/command-path/command-path-directory-worker-entry.ts | 8KB | 5s | 1.7MB | compiles |
| codex/history/disk-usage worker | 17KB | 7s | 1MB | compiles |
| agent-hooks/identity worker | 27KB | 10s | 2MB | compiles |
| worker-thread-child-process entry | 93KB | 17s | 5MB | compiles |
| ai-vault/scan-service/session-scanner entry | 850KB | 167s | 38MB | compiles |
| persistence/profile-state writer | 237KB | 38s | 9MB | compiles |

The port-scan verification shape is the target architecture: the host and
its workers compile into ONE binary, with worker_threads running as real
native threads — no child processes, no bundled Node.

## Walls this hits (all upstream in vercel-labs/scriptc)

- Typed-array constructors do not materialize `.prototype` objects; the
  message-size accounting's `byteLength` descriptor read is probe-patched
  here (its fallback path already handles absence).
- `execFile` env with a non-pure optional read (our `psLocaleEnvironment()`
  shape) — fixed upstream in PR #5429, merged in the beta.
- Frontend compile memory scales past 20–50GB for application-scale
  programs (#5427), which is why workers compile but orcad itself does
  not yet.

## Use

```
node config/scripts/scriptc-workers/compile-worker.mjs \
  src/main/ports/port-scan-command-worker-entry.ts /tmp/out-dir
node /path/to/scriptc/packages/cli/dist/main.js build /tmp/out-dir/bundle.cjs -o worker-native
```
