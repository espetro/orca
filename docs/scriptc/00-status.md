# Status as of 2026-11-30: native core proof green

Single source of truth for the scriptc-native Orca core lane. The older relay-only handoff remains in [03-handoff.md](./03-handoff.md) and [04-execution-plan.md](./04-execution-plan.md), but this page now reflects the broader core-backend goal.

## Current result

The core Orca backend, CLI, workflow mutation path, and native terminal daemon run through latest `scriptc` `main` without Desktop/Web/Mobile UI. The repeatable proof is:

```sh
node config/scriptc/build-native.mjs daemon orcad-island cli
ORCA_PROOF_NATIVE_DAEMON=1 node config/scriptc/prove-native-full-core.mjs
```

Latest proof artifact: `/tmp/orca-native-full-core-proof.json`, `ok: true`.

- Native CLI ↔ scriptc package-island backend ↔ native static daemon.
- Daemon state `live`; `nativeDaemon: true`.
- PTY self-test `healthy`, coverage `pty-spawn`, about 15 ms.
- CLI commands exit 0: `status`, empty automation list, project list, `repo add`, automation create, automation list.
- The automation path performs real mutation and persistence: it creates disabled automation `scriptc-native-proof` and then observes it in the automation list.

## Architecture

- Unified runtime: `config/scriptc/orca-runtime-island` builds one strict native executable. Hardlinked/copied executable names dispatch server, CLI, daemon, or Orca-owned child-script mode; all share one adjacent `.libnode` tree and the internal `orca-node` shim, eliminating the separate pinned Node runtime.
- Daemon launch: production daemon work runs through the same unified runtime with narrow platform islands (`node-pty`, bigint stat identity, xterm, process system version).

## Compile-time status

scriptc wall time excludes the Orca TypeScript emission step.

| Lane                                           | Latest wall time | Target status                     |
| ---------------------------------------------- | ---------------: | --------------------------------- |
| CLI package island                             |           18.5 s | under 5 min                       |
| orcad backend package island                   |      40.5–42.2 s | under 5 min                       |
| static daemon, warm small-edit rebuild         |          232.9 s | under 5 min                       |
| static daemon, cold/cache-invalidating rebuild |  about 304–318 s | under 10 min, slightly over 5 min |

The previous monolithic backend/native CLI approach cost about 45 minutes for backend exploration and about 16 minutes uncached for the static CLI. Thin native launchers plus package-scoped Node islands are the compile-time fix, consistent with the doop/t3code fork learnings. `tsgo`, stream checking, incremental lowering, release optimization, `--strip`, and native partition caching remain enabled.

## Important runtime requirements

- Linux proof currently uses `ulimit -s 32768` and `SCR_SA_PREFAULT=0` around native daemon launch.
- `ORCA_NODE_RUNTIME` points to the system Node executable so embedded-island children that require a Node interpreter receive one explicitly.
- Package-island executables use adjacent `<output>.libnode` trees; those trees are required at runtime.
- scriptc package snapshots do not preserve the daemon executable bit; `config/scriptc/build-native.mjs` restores it after packaging.

## Size, update, and throughput evidence

Linux x64 headless release, unified runtime: 289 MB uncompressed / 103 MB compressed including the 87 MB web client. Excluding web, the compressed core is about 76 MB versus about 74 MB for the same-payload Node baseline (production orcad payload plus pinned Node runtime).

Linux x64 Electron AppImage, unified runtime: 301 MB compressed / 887 MB unpacked, versus about 275 MB compressed for the upstream Node baseline. The packaged AppImage launches in an isolated E2E profile and starts `resources/scriptc-daemon/daemon-entry` as the live terminal daemon; the generated `.blockmap` sidecar is 324 KB. This is 1.09x baseline rather than strict parity; the remaining structural headroom is deduplicating embedded libnode with the separately packaged pinned Node runtime.

Differential xdelta measurements on uncompressed same-layout tar trees: a no-source-change rebuild differs by 221 KB, mostly tar metadata; a one-line backend-code probe differs by 693 KB and reconstructs byte-identically. The migration-layout jump from the first released island architecture to the unified layout is effectively a full download (102 MB xdelta versus a 103 MB compressed archive), so steady-state updates are small but the architecture-transition update is not.

Larger sustained benchmark (500 sequential, 1600 concurrent, concurrency 16, reverse-order run) on persistent Unix-socket transport: native sequential 4322 versus Node 4159 req/s with p95 0.272 versus 0.369 ms; native concurrent 7215 versus Node 6384 req/s with p95 3.924 versus 4.163 ms. Connect-per-request load remains the adversarial residual: native is about 86% of Node throughput in the reverse-order run because every request pays connection setup through the embedded-island event-loop path.

## Remaining gaps

- The static daemon cold rebuild is still slightly above five minutes even though warm small-edit rebuilds are below five minutes.
- Actual interactive terminal creation beyond the daemon PTY health probe is not yet proven end-to-end.
- Automation creation/list persistence is proven; execution of a real automation run is not yet proven.
- Pairing/WebSocket behavior is emitted by the backend but not externally paired/tested.
- Windows-native PTY behavior is unproven.
- A4 valid-token jose relay verification remains unproven.
- Only Linux x64 is measured; macOS/Windows artifact, update, and performance evidence is still missing.
- Electron blockmap updates with the unified runtime have packaging evidence but no two-release differential measurement yet.

## Non-negotiable constraints

- Work only in `espetro/orca`; never push to or open PRs on `stablyai/orca`.
- Keep Node behavior unchanged. Every source rewrite needs a `// scriptc:` explanation and a row in [02-patch-inventory.md](./02-patch-inventory.md).
- Do not merge an A4 claim while valid-token jose verification is unproven.
