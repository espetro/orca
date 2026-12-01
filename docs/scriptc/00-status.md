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

- CLI: `config/scriptc/cli-island` is a tiny strict native launcher. The production emitted CLI runs in package island `@orca/cli-backend` through embedded libnode. `cli-static` remains available as the fully static experimental lane.
- Backend: `config/scriptc/orcad-island` is a tiny strict native launcher. The production emitted backend runs in package island `@orca/orcad-backend`; `--libnode beside` ships the module tree beside the executable.
- Daemon: `config/scriptc/daemon-esm` is statically compiled native code, with narrow Node islands only where live objects or platform facilities cannot cross scriptc's JSON island boundary (`node-pty`, bigint stat identity, xterm, process system version).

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

## Remaining gaps

- The static daemon cold rebuild is still slightly above five minutes even though warm small-edit rebuilds are below five minutes.
- Actual interactive terminal creation beyond the daemon PTY health probe is not yet proven end-to-end.
- Automation creation/list persistence is proven; execution of a real automation run is not yet proven.
- Pairing/WebSocket behavior is emitted by the backend but not externally paired/tested.
- Windows-native PTY behavior is unproven.
- A4 valid-token jose relay verification remains unproven.
- The adjacent `.libnode` trees are large and need packaging/distribution pruning.

## Non-negotiable constraints

- Work only in `espetro/orca`; never push to or open PRs on `stablyai/orca`.
- Keep Node behavior unchanged. Every source rewrite needs a `// scriptc:` explanation and a row in [02-patch-inventory.md](./02-patch-inventory.md).
- Do not merge an A4 claim while valid-token jose verification is unproven.
