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
| unified backend/CLI/daemon runtime, warm release build |      13.4–15.5 s | under 5 min   |
| legacy fully static daemon, warm small-edit rebuild    |          232.9 s | under 5 min   |
| legacy fully static daemon, cold rebuild               |  about 304–318 s | under 10 min  |

The previous monolithic backend/native CLI approach cost about 45 minutes for backend exploration and about 16 minutes uncached for the static CLI. Thin native launchers plus package-scoped Node islands are the compile-time fix, consistent with the doop/t3code fork learnings. `tsgo`, stream checking, incremental lowering, release optimization, `--strip`, and native partition caching remain enabled.

## Important runtime requirements

- Linux proof currently uses `ulimit -s 32768` and `SCR_SA_PREFAULT=0` around native daemon launch.
- `ORCA_NODE_RUNTIME` points to the hardlinked `orca-node` copy of the unified runtime; it executes Orca-owned child scripts inside the same embedded-Node island.
- Package-island executables use adjacent `<output>.libnode` trees; those trees are required at runtime.
- scriptc package snapshots do not preserve the daemon executable bit; `config/scriptc/build-native.mjs` restores it after packaging.

## Size, update, and throughput evidence

Linux x64 headless release after libnode export hiding, compile-time visibility, `--gc-sections`, and the four-worker bridge:

- Core payload excluding the web client: gzip 61,363,150 bytes versus 66,846,787 for the same-payload upstream Node baseline (0.918x); zstd 47,990,055 versus 50,636,471 bytes (0.948x). Core artifact size now beats baseline.
- Full headless archive including the 85 MB uncompressed web client: gzip 88,662,938 bytes; zstd 68,805,071 bytes. This is the user-runnable web/CLI artifact, not an apples-to-apples server-core comparison.
- Electron AppImage: 265,653,769 bytes including the embedded blockmap versus 274,842,875 bytes for upstream v1.4.284 (0.967x). Unpacked disk use is about 719 MB versus about 757 MB upstream. Packaged verification passes the Ubuntu 20.04/glibc 2.31 probe, shared-node PTY probe, daemon-entry load check, plugin resources, and serve-payload checks; a launch smoke starts the packaged scriptc daemon successfully.

Update evidence is the main adversarial caveat. The pre-hidden-to-hidden scriptc transition reused 77.84% of blockmap content, an estimated 56.07 MB download, because the libnode bytes changed. Migrating directly from upstream v1.4.284 to the scriptc hidden build reuses 69.82%, an estimated 76.37 MB download. Real upstream Linux transitions measure 42.63 MB for v1.4.282→v1.4.283 and 40.38 MB for v1.4.283→v1.4.284. Therefore the update-size objective is not yet proven: a steady hidden-to-hidden pair has not been measured, and compressed-SquashFS byte positioning can defeat reuse even when large inputs are unchanged.

Latest three-repetition interleaved same-code sustained Linux benchmark after batching bridge synchronization, zero request errors. Native/Node ratios below 1 mean lower throughput; p95 ratios above 1 mean worse tail latency:

| Lane                           | Throughput ratio | p95 ratio |
| ------------------------------ | ---------------: | --------: |
| connect-per-request sequential |           1.024x |    0.949x |
| connect-per-request concurrent |           1.044x |    0.793x |
| persistent sequential          |           0.994x |    0.994x |
| persistent concurrent          |           0.971x |    1.034x |

Cold startup remains faster at 0.602x Node time. Persistent throughput is now effectively parity on Linux, though not a strict throughput win. The artificial outer-runtime keepalive was unnecessary for process lifetime and removing it preserves the full native proof, but it is not the proven throughput fix: Linux was already near parity before removal, and the initially alarming macOS post-removal comparison was later invalidated by launcher respawn contamination. Raw embedded-runtime microbenchmarks are at parity. The remaining macOS question has also been corrected: the supposed modular-entry control was contaminated because `orcad.js` is a launcher that respawns pinned Node and then loads the same monolithic server bundle. Truly direct same-bundle macOS controls show persistent and connect-per-request parity across official Node, direct embedded libnode, and scriptc native.

macOS arm64 real-machine validation at `f6c98b631a` passed CLI+webapp and packaged Electron daemon/PTY checks. The macOS terminal host uses the 1.09 MB scriptc runtime instead of the roughly 98 MB pinned Node helper, inside a codesign-clean nested bundle layout. Its floor is macOS 14.0 because current scriptc macOS packs target that minimum. Interleaved production-launcher benchmarks measured server readiness in 902 ms versus 1351 ms for the original Node path and idle/peak RSS of 386/426 MB versus 557/588 MB. Early throughput lanes were invalid because the modular launcher respawned pinned Node while appearing to measure embedded libnode. Uncontaminated direct same-bundle macOS controls at exact-pin Node 24.22.3 measured persistent-concurrent throughput of 25,617/24,303 requests/sec for scriptc native, 25,005/24,603 for direct embedded libnode, and 24,605/24,877 for official Node; connect-per-request traffic was 13.3k to 14.4k connections/sec across all three. That is runtime parity within noise, though absolute numbers varied across runs. Fixed exact-pin macOS Electron packaging is at rough parity or better: x64 zip 274,391,521 bytes versus 266,464,977 bytes for the same-version local baseline (1.03x), while arm64 zip/dmg are 268,196,217/261,594,012 bytes versus 279,480,051/274,125,842 bytes for the optimized upstream v1.4.284 release. The upstream comparison is user-facing but confounded by application-version drift. macOS runtime throughput is now at measured parity in truly direct controls; remaining performance work is benchmark noise reduction and production-launcher comparison methodology, not a proven embedded-runtime deficit.

## macOS distribution path

The existing signed/notarized macOS release pipeline is technically compatible with the scriptc architecture but is not yet integrated or proven in this fork. The release host can build both daemon architectures quickly: native arm64 plus `SCRIPTC_TARGET=x86_64-apple-macosx14.0.0` cross-compilation was validated on a real arm64 Mac in 10.1 seconds. Packaging now accepts `ORCA_SCRIPTC_DAEMON_ARM64` and `ORCA_SCRIPTC_DAEMON_X64`, stages them under arch-specific directories, and electron-builder selects `out/native/scriptc-daemon-${arch}` for each slice. A production integration still needs exact-pin darwin runtime/libnode packs for both architectures, Apple signing secrets in the fork or upstream release environment, a workflow that builds/stages both daemon payloads before the existing notarized electron-builder step, and acceptance that current scriptc macOS packs raise the terminal-host floor to macOS 14.0. Until then, macOS artifacts are unsigned preview builds and users must explicitly approve/quarantine-clear them.

## Remaining gaps

- Linux headless core gzip/zstd and Electron compressed/uncompressed artifact sizes now beat their same-payload Linux baselines, but update payload size is not yet at a proven steady-state advantage and the measured migration update is worse than upstream release-to-release updates.
- Linux throughput/p95 are now effectively at baseline parity after bridge batching, and truly direct macOS controls also show persistent/connect-per-request parity across official Node, embedded libnode, and scriptc native. Treat both as parity within noise rather than a win.
- One AppImage launch smoke starts the packaged scriptc daemon, but renderer startup logs a `legacy-worker-renderer-recovery` chunk resolution error; whether that is a pre-existing packaging issue or a user-visible regression needs triage before calling the Electron preview production-ready.
- macOS CLI+webapp and Electron arm64 proofs pass on real hardware, including the exact-pin scriptc terminal host. Fixed arm64 artifacts are published as unsigned previews. macOS update payloads, signed/notarized distribution, and a clean same-version optimized arm64 baseline size comparison remain unresolved.
- scriptc itself has a win32 x64 native runtime/toolchain target, but no win32 shared-libnode package or Windows bridge pack exists. Orca’s package-island architecture cannot be reproduced on Windows without upstream Windows libnode/bridge work, so Windows artifacts, updates, PTY behavior, and performance are impossible to validate in the current architecture.
- Actual interactive terminal creation beyond the daemon PTY health probe is not yet proven end-to-end.
- Automation creation/list persistence is proven; execution of a real automation run is not yet proven.
- Pairing/WebSocket behavior is emitted by the backend but not externally paired/tested.
- A4 valid-token jose relay verification remains unproven.

## Non-negotiable constraints

- Work only in `espetro/orca`; never push to or open PRs on `stablyai/orca`.
- Keep Node behavior unchanged. Every source rewrite needs a `// scriptc:` explanation and a row in [02-patch-inventory.md](./02-patch-inventory.md).
- Do not merge an A4 claim while valid-token jose verification is unproven.
