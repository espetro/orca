# Track A plan: scriptc-native CLI and backend

State as of 2026-11-29, branch `scriptc/native-cli-backend` (synced with `upstream/main` at `306337bae6`).
Epic: espetro/orca#43. Compiler input: `espetro/scriptc` prerelease `v0.4.17-orca.1` (commit `ac619c65b3`), CLI at `packages/cli/dist/main.js` in a checkout of that release.

## Ground truth already on the branch

`feat(cloud): add scriptc-native relay harness and CI lane` (merged with latest upstream main) contains:

- `cloud/apps/relay/scriptc/native-e2e.ts` — dependency-injected harness serving the real `createRelayApp` through `@hono/node-server`, stub `RelayDatabase`, `ORCA_SCRIPTC_PROBE_PORT` picks the port.
- `cloud/dev/scripts/build-scriptc-native-relay.mjs` — repeatable native build (`--npm-static=pg-connection-string,pgpass,pg-cloudflare --node-islands=off`).
- `cloud/dev/scripts/probe-scriptc-native-relay.mjs` — five probes; two base URLs give byte-identical parity.
- `cloud/dev/scripts/run-scriptc-native-relay-ci.mjs` — one-shot CI lane: coverage → build → parity probes → `metrics.json` artifact.
- Vendor patches pinned via `cloud/pnpm-workspace.yaml` `patchedDependencies` (hono, pg, pg-types, zod), patch files committed under `cloud/patches/`.
- Five Orca source rewrites in `cloud/apps/relay/src/` (see [02-patch-inventory.md](./02-patch-inventory.md)).

The fork's `develop` branch is stale (October) and behind `main`; Track A work on `main`-based branches is deliberate. PRs #45/#46 target `develop` — retarget or leave, but new PRs should target `main`.

## Sequencing and what remains

| Issue                             | State                                                                                                                                                            | Next action                                                                                                                                                                                                                                                                                                                |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1 (#20) metrics baseline         | PR #45 open (targets `develop`)                                                                                                                                  | Retarget to `main`, rebase onto `scriptc/native-cli-backend`, merge. Fold the relay `metrics.json` schema from the CI lane into its output contract.                                                                                                                                                                       |
| A2 (#21) relay rebaseline         | PR #46 open; superseded in part by the commit above (zod moved 3.25→4.6.7, hono 4.13.10→4.13.17, pg 8.22→8.23.1 with a new pg-types patch and a zod cycle patch) | Close #46 in favor of the rebaseline report committed on this branch's lineage; keep its `process.argv` finding (argv[1] is the binary, not a source path — A7 must shim).                                                                                                                                                 |
| A3 (#22) relay native CI lane     | CI runner script committed; no GitHub workflow                                                                                                                   | Add `.github/workflows/cloud-scriptc-relay.yml`: checkout + pnpm install → run `run-scriptc-native-relay-ci.mjs` with the pinned compiler CLI → upload artifact dir. Non-blocking; needs ≥6 GB node heap for build. Promotion criterion: 3 green runs + parity=true, then block regressions on coverage % and fence count. |
| A4 (#23) runtime fences           | Unstarted                                                                                                                                                        | Audit the deferred set from `coverage --print=diagnostics` (current: 33 SC diagnostics, dominated by SC1090/SC2020 in pg host-runtime paths). Production-blocking one: jose remote-JWKS reload path (`current` binding) — valid-token verification is NOT proven native yet.                                               |
| A5 (#25) reproducible patching    | Done as part of the harness commit                                                                                                                               | Verify with a clean `pnpm install` in `cloud/` + rebuild + probes; then close with evidence.                                                                                                                                                                                                                               |
| A6 (#26) strictNullChecks         | Unstarted, largest item                                                                                                                                          | Leaf modules of `src/cli` first; each increment keeps Node behavior identical; use per-directory typecheck lanes.                                                                                                                                                                                                          |
| A7 (#27) native CLI smoke release | Unstarted                                                                                                                                                        | Needs argv[1] shim (A2 finding), lazy-zod proxy replacement, union-spread fix from fork release. Release notes must cite compiler release + checksums.                                                                                                                                                                     |
| A8 (#28) daemon inventory         | Unstarted                                                                                                                                                        | Reuse the A1 harness pattern per daemon feature; budget ≥8 GB for whole-graph coverage.                                                                                                                                                                                                                                    |
| A9 (#29) canary                   | Unstarted                                                                                                                                                        | Blocked on A4's jose verification proof — do not ship a native relay that cannot verify a real host token.                                                                                                                                                                                                                 |

## Ordering recommendation

1. Land the harness commit + A1 metrics harness (retarget #45).
2. A5 clean-install verification (small, de-risks everything).
3. A3 CI workflow (locked to the pinned compiler release).
4. A4 fence audit — jose JWKS reload is the critical path.
5. A7 CLI smoke (argv shim), then A6 strictNullChecks ramp.
6. A8 inventory, A9 canary last.
