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

Latest three-repetition interleaved same-code sustained benchmark after structural CLI projection reuse, zero request errors. Native/Node ratios below 1 mean lower throughput; p95 ratios above 1 mean worse tail latency:

| Lane                           | Throughput ratio | p95 ratio |
| ------------------------------ | ---------------: | --------: |
| connect-per-request sequential |           0.990x |    1.045x |
| connect-per-request concurrent |           1.021x |    1.033x |
| persistent sequential          |           0.965x |    1.275x |
| persistent concurrent          |           0.854x |    1.119x |

Cold startup remains faster at 0.733x Node time. These lanes are still noisy on this VM, but persistent-concurrent throughput is the clearest remaining regression. Adversarial isolation has narrowed the cause: a minimal Unix-socket echo server running inside the scriptc embedded runtime matches pinned Node at about 125–127k requests/s, so the hosted-loop integration is not intrinsically slow for simple network I/O. The same JSON-heavy workload is consistently about 8–11% slower in both raw shared `libnode` and embedded `/tmp/orca-node` than in the official static Node executable. Orca's status responses are byte-length identical across modes, and direct hosted-loop/GC instrumentation accounts for less than 1% of CPU. The leading remaining intrinsic cost is therefore shared-library/PIC codegen in libnode rather than Orca payload shape or scriptc event-loop dispatch; the exact mechanism is still unproven.

macOS arm64 real-machine validation at `f6c98b631a` passed CLI+webapp and packaged Electron daemon/PTY checks. The macOS terminal host now uses the 1.09 MB scriptc runtime instead of the roughly 98 MB pinned Node helper, inside a codesign-clean nested bundle layout. Its floor is macOS 14.0 because current scriptc macOS packs target that minimum. An interleaved three-repetition benchmark against the same-commit local Node baseline measured server readiness in 828 ms versus 1212 ms (30% faster), idle/peak RSS of 391/435 MB versus 556/577 MB (about 30% lower), connect-per-request throughput at parity to +17%, and persistent-socket RPC throughput regressions of 9% sequential and 25% concurrent with 42% worse concurrent p95. Daemon readiness, PTY round-trip, CLI status, and web serving passed on both backends with zero errors in about 49k requests. Directional same-commit local package sizes were 882 MB app, 341 MB zip, and 334 MB dmg for scriptc versus 2.4 GB, 1.37 GB, and 1.37 GB for the non-optimized local baseline; that packaging comparison is useful directionally but is not comparable to the optimized upstream release pipeline.

## macOS distribution path

The existing signed/notarized macOS release pipeline is technically compatible with the scriptc architecture but is not yet integrated or proven in this fork. The release host can build both daemon architectures quickly: native arm64 plus `SCRIPTC_TARGET=x86_64-apple-macosx14.0.0` cross-compilation was validated on a real arm64 Mac in 10.1 seconds. Packaging now accepts `ORCA_SCRIPTC_DAEMON_ARM64` and `ORCA_SCRIPTC_DAEMON_X64`, stages them under arch-specific directories, and electron-builder selects `out/native/scriptc-daemon-${arch}` for each slice. A production integration still needs exact-pin darwin runtime/libnode packs for both architectures, Apple signing secrets in the fork or upstream release environment, a workflow that builds/stages both daemon payloads before the existing notarized electron-builder step, and acceptance that current scriptc macOS packs raise the terminal-host floor to macOS 14.0. Until then, macOS artifacts are unsigned preview builds and users must explicitly approve/quarantine-clear them.

## Remaining gaps

- Linux headless core gzip/zstd and Electron compressed/uncompressed artifact sizes now beat their same-payload Linux baselines, but update payload size is not yet at a proven steady-state advantage and the measured migration update is worse than upstream release-to-release updates.
- Throughput/p95 are not yet at strict baseline parity: connect lanes hover around parity within noise, while persistent-concurrent throughput is the clearest remaining regression. The leading intrinsic suspect is shared-libnode PIC/codegen overhead; closing it likely requires either build/link-level mitigation or moving enough hot work out of the embedded island to offset it.
- One AppImage launch smoke starts the packaged scriptc daemon, but renderer startup logs a `legacy-worker-renderer-recovery` chunk resolution error; whether that is a pre-existing packaging issue or a user-visible regression needs triage before calling the Electron preview production-ready.
- macOS CLI+webapp and Electron arm64 proofs now pass on real hardware, including the scriptc terminal host. Exact-pin Node 24.22.3 darwin-x64 libnode CI output exists, darwin-arm64 exact-pin output is being rebuilt after its CI lane was cancelled, and current benchmark evidence still uses the older compatibility packs. macOS update payloads, signed/notarized distribution, and final exact-pin performance remain unproven.
- scriptc itself has a win32 x64 native runtime/toolchain target, but no win32 shared-libnode package or Windows bridge pack exists. Orca’s package-island architecture cannot be reproduced on Windows without upstream Windows libnode/bridge work, so Windows artifacts, updates, PTY behavior, and performance are impossible to validate in the current architecture.
- Actual interactive terminal creation beyond the daemon PTY health probe is not yet proven end-to-end.
- Automation creation/list persistence is proven; execution of a real automation run is not yet proven.
- Pairing/WebSocket behavior is emitted by the backend but not externally paired/tested.
- A4 valid-token jose relay verification remains unproven.

## Non-negotiable constraints

- Work only in `espetro/orca`; never push to or open PRs on `stablyai/orca`.
- Keep Node behavior unchanged. Every source rewrite needs a `// scriptc:` explanation and a row in [02-patch-inventory.md](./02-patch-inventory.md).
- Do not merge an A4 claim while valid-token jose verification is unproven.
