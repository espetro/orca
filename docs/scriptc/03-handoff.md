# Handoff: driving a cloud session on the scriptc Track A branch

For any agent (local or cloud) picking up Track A work. Repo: `espetro/orca` (fork), branch `scriptc/native-cli-backend`, base = current `upstream/main`.

## Inputs

- Orca fork: https://github.com/espetro/orca — branch `scriptc/native-cli-backend` carries the relay harness commit + upstream merge. PRs #45/#46 target the stale `develop`; retarget or supersede, new PRs target `main`.
- Compiler fork: https://github.com/espetro/scriptc — prerelease `v0.4.17-orca.1` (commit `ac619c65b3`). Checkout it and run `pnpm --dir packages/cli build` (or use the release npm pack) to get `packages/cli/dist/main.js`.
- Epic: espetro/orca#43, children #20–#28. Plan: [PLAN.md](./PLAN.md). Evidence: [01-evidence.md](./01-evidence.md). Patches: [02-patch-inventory.md](./02-patch-inventory.md).

## Session setup

```sh
git clone https://github.com/espetro/orca && cd orca
git checkout scriptc/native-cli-backend
# compiler
git clone https://github.com/espetro/scriptc ../scriptc && cd ../scriptc
git checkout v0.4.17-orca.1 2>/dev/null || git checkout ac619c65b3
pnpm install && pnpm --dir packages/cli build
cd ../orca/cloud && pnpm install
SC=$(pwd)/../../scriptc/packages/cli/dist/main.js
# full lane: coverage + native build + parity probes + metrics.json
node dev/scripts/run-scriptc-native-relay-ci.mjs $SC /tmp/scriptc-relay-artifacts
```

Memory: coverage peaks ~1.6 GB, build ~2.5 GB (set `NODE_OPTIONS=--max-old-space-size=6144`). Runners under 4 GB will OOM on build — the known A3 constraint.

## Guardrails

- Base everything on `scriptc/native-cli-backend` (or rebase the branch onto fresh `upstream/main` first — that merge already happened once; keep it clean).
- Any new compile blocker: apply the smallest rewrite the diagnostic hint suggests, with a one-line `// scriptc:` comment explaining why. Never weaken Node behavior. Update [02-patch-inventory.md](./02-patch-inventory.md) in the same PR.
- Vendor patches only via `pnpm patch` + `patchedDependencies`, force-add the patch file (`*.patch` is globally gitignored) and pin in `cloud/pnpm-workspace.yaml`.
- A PR touching relay that claims native-readiness must attach: `coverage.json`, `metrics.json`, and `parity: true` probe output from `run-scriptc-native-relay-ci.mjs`.
- Do not merge an A4 claim while valid-token jose verification is unproven (see 02-patch-inventory "Remaining known gaps").
- CI checks for Orca: `pnpm check:changed` before push; relay tests via `cloud/apps/relay` `pnpm test` (`run-relay-tests.mjs`, two vitest projects).

## Definitions of done per issue

- A1: harness merged, baseline report committed with machine class + versions + caveats, one command reproduces.
- A3: workflow exists, runs non-blocking on relay-touching PRs, uploads artifact dir with `metrics.json`; promotion criterion documented.
- A4: every remaining fence has a reproducible input, an unreachable-path argument, or an explicit runtime rejection; zero fences on production probed paths; coverage report attached.
- A7: `help`/`version`/spec/suggestion matrix byte-compared Node vs native; argv[1] shim committed; prerelease tag with checksums + compiler version in notes.
- Release discipline: each Orca prerelease links the exact scriptc fork release it was built with (per epic #43).

## Known session-killers

- `upstream` remote points at `stablyai/orca`; `origin` is the fork. Never push to upstream, never open PRs against stablyai/orca.
- `develop` is months stale; anything "on develop" in old issues predates the harness work.
- Build typechecks are required: after any source edit, `tsc -p apps/relay/tsconfig.json --noEmit` from `cloud/` before building native.
