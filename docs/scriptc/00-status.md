# Status as of 2026-11-30: native core proof green

Single source of truth for the scriptc-native Orca core lane. The older relay-only handoff remains in [03-handoff.md](./03-handoff.md) and [04-execution-plan.md](./04-execution-plan.md), but this page now reflects the broader core-backend goal.

## Current result

The core Orca backend, CLI, workflow mutation path, and native terminal daemon run through latest `scriptc` `main` without Desktop/Web/Mobile UI. The repeatable proof is:

```sh
pnpm build:orcad # after backend source changes
node config/scriptc/build-native.mjs runtime
cp /tmp/daemon-entry /tmp/orca-node
node config/scriptc/prove-native-full-core.mjs /tmp/orca-cli-native /tmp/orca-orcad-bundle-native
```

Latest proof artifact: `/tmp/orca-native-full-core-proof.json`, `ok: true`.

- Native CLI ↔ scriptc package-island backend ↔ native terminal-daemon mode in the unified runtime.
- Daemon state `live`; the unified child-runtime architecture reports `nativeDaemon: false` even though daemon work is inside the scriptc island.
- PTY self-test `healthy`, coverage `pty-spawn`.
- CLI commands exit 0: `status`, empty automation list, project list, `repo add`, automation create, automation list.
- The automation path performs real mutation and persistence: it creates disabled automation `scriptc-native-proof` and then observes it in the automation list.

## Architecture

- Unified runtime: `config/scriptc/orca-runtime-island` builds one strict native executable. Hardlinked/copied executable names dispatch server, CLI, daemon, or Orca-owned child-script mode; all share one adjacent `.libnode` tree and the internal `orca-node` shim, eliminating the separate pinned Node runtime.
- Daemon launch: production daemon work runs through the same unified runtime with narrow platform islands (`node-pty`, bigint stat identity, xterm, process system version).

## Compile-time status

scriptc wall time excludes the Orca TypeScript emission step.

| Lane                                                   | Latest wall time | Target status |
| ------------------------------------------------------ | ---------------: | ------------- |
| unified backend/CLI/daemon runtime, warm release build |      13.6–15.5 s | under 5 min   |
| legacy fully static daemon, warm small-edit rebuild    |          232.9 s | under 5 min   |
| legacy fully static daemon, cold rebuild               |  about 304–318 s | under 10 min  |

The previous monolithic backend/native CLI approach cost about 45 minutes for backend exploration and about 16 minutes uncached for the static CLI. Thin native launchers plus package-scoped Node islands are the compile-time fix, consistent with the doop/t3code fork learnings. `tsgo`, stream checking, incremental lowering, release optimization, `--strip`, and native partition caching remain enabled.

## Important runtime requirements

- Linux proof currently uses `ulimit -s 32768` and `SCR_SA_PREFAULT=0` around native daemon launch.
- `ORCA_NODE_RUNTIME` points to the hardlinked `orca-node` copy of the unified runtime; it executes Orca-owned child scripts inside the same embedded-Node island.
- Package-island executables use adjacent `<output>.libnode` trees; those trees are required at runtime.
- scriptc package snapshots do not preserve the daemon executable bit; `config/scriptc/build-native.mjs` restores it after packaging.

## Size, update, and throughput evidence

Linux x64 headless release, unified runtime after package dedupe: 266 MB uncompressed / 93 MB compressed including the 85 MB web client. Excluding web, the gzip-compressed core is 69.52 MB versus 66.85 MB for the same-payload upstream Node baseline (1.040x); uncompressed core disk use is about 187 MB versus 182 MB (1.025x). The remaining gzip gap is dominated by the shared-library libnode build, not duplicated CLI or browser-driver payloads.

Linux x64 Electron AppImage, unified exact-pin Node 24.22.3 runtime: 272,903,905 bytes including the embedded blockmap, versus 274,842,875 bytes for upstream v1.4.284. Packaged verification passes the Ubuntu 20.04/glibc 2.31 probe, shared-node PTY probe, daemon-entry load check, plugin resources, and serve-payload checks.

Differential update evidence is promising but not yet an apples-to-apples product claim. The final scriptc transition build reuses 96.78% of blockmap content, an estimated 8.79 MB download. Two real upstream Linux release transitions measure 44.71 MB for v1.4.282→v1.4.283 (83.71% reuse) and 42.34 MB for v1.4.283→v1.4.284 (84.58% reuse). The scriptc pair is not the same source delta, so this proves the layout can produce small content-defined updates, not that every scriptc update will be 5x smaller.

Five-repetition interleaved sustained benchmark, zero request errors: startup time ratio 0.616x Node; connect concurrent throughput ratio 0.999x and p95 ratio 0.978x; persistent sequential throughput ratio 1.052x; persistent concurrent throughput ratio 1.007x and p95 ratio 0.999x. Connect-per-request sequential remains the residual regression: native median 2152.77 req/s and p95 0.725 ms versus Node 2403 req/s and p95 0.589 ms. One of five native repetitions degraded severely across all lanes without request errors; host telemetry did not identify a deterministic runtime cause, so broad production claims remain qualified.

## Remaining gaps

- Headless gzip core size is 1.040x baseline; strict gzip parity needs either further libnode link-size reduction or about 2 MB of additional payload reduction. The Electron artifact is already smaller than baseline.
- Connect-per-request sequential throughput/p95 remains below strict parity even though persistent transport and concurrent lanes are at or near parity.
- macOS scriptc libnode pack definitions and workflow lanes exist for x64/arm64, but the current public development packs predate the exact Node 24.22.3 pin and the exact-pin workflow builds were still pending/in progress when Linux evidence was produced; macOS artifacts, updates, and performance are therefore unproven rather than impossible.
- scriptc itself has a win32 x64 native runtime/toolchain target, but no win32 shared-libnode package or Windows bridge pack exists. Orca’s package-island architecture cannot be reproduced on Windows without upstream Windows libnode/bridge work, so Windows artifacts, updates, PTY behavior, and performance are impossible to validate in the current architecture.
- Actual interactive terminal creation beyond the daemon PTY health probe is not yet proven end-to-end.
- Automation creation/list persistence is proven; execution of a real automation run is not yet proven.
- Pairing/WebSocket behavior is emitted by the backend but not externally paired/tested.
- A4 valid-token jose relay verification remains unproven.

## Non-negotiable constraints

- Work only in `espetro/orca`; never push to or open PRs on `stablyai/orca`.
- Keep Node behavior unchanged. Every source rewrite needs a `// scriptc:` explanation and a row in [02-patch-inventory.md](./02-patch-inventory.md).
- Do not merge an A4 claim while valid-token jose verification is unproven.
