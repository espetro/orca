# Status as of 2026-11-30: everything pushed, what is pending

Single source of truth for "what is already done and pushed" versus "what a cloud agent must still do".
Read this before [PLAN.md](./PLAN.md) and [03-handoff.md](./03-handoff.md).

## Pushed state

- Branch: `scriptc/native-cli-backend` in `espetro/orca`.
- Head SHA: `0528e954ae` (`style(scriptc): format handoff docs`).
- `origin/scriptc/native-cli-backend` == local HEAD. The worktree is clean; nothing is uncommitted.
- Commits on the branch, oldest first:

| SHA          | Subject                                                                        |
| ------------ | ------------------------------------------------------------------------------ |
| `dc06603946` | `feat(cloud): add scriptc-native relay harness and CI lane`                    |
| `8b540cbc99` | Merge `upstream/main` into `scriptc/native-cli-backend` (sync at `306337bae6`) |
| `47922ff516` | `docs(scriptc): add Track A plan, evidence, patch inventory and handoff`       |
| `44534103c7` | `fix(cloud): measure relay startup best-of-N in scriptc CI lane`               |
| `9ae274dce2` | `docs(scriptc): record warm best-of-3 startup numbers`                         |
| `0528e954ae` | `style(scriptc): format handoff docs`                                          |

- Pull request: https://github.com/espetro/orca/pull/47 — base `main`, head `scriptc/native-cli-backend`, state OPEN, mergeable.
- Prerelease: https://github.com/espetro/orca/releases/tag/v0.0.0-relay-native.1 — fork only, assets `relay-native-e2e-darwin-arm64`, `metrics.json`, `probe-results.json`, `SHA256SUMS`. Checksums verified with `shasum -a 256 -c SHA256SUMS`.
- Nothing was pushed to `stablyai/orca`. No PR against upstream exists. Keep it that way.

## What is already done

- Harness, build script, probe script, and CI lane are committed and reproducible with one command (see [03-handoff.md](./03-handoff.md)).
- Five parity probes pass with `parity: true`; static coverage is 99% with 41 deferred-runtime fences.
- Measured startup: native 51 ms vs Node 558 ms (warm, best-of-3). Idle RSS: native 37.3 MB vs Node 60.9 MB.
- Full-tree formatting passes: `node node_modules/oxfmt/bin/oxfmt --check .` (36,097 files).
- Relay typecheck passes: `tsc -p apps/relay/tsconfig.json --noEmit` from `cloud/`.

## What is still pending (pick up here)

1. **PR #47 CI is not green yet.** At the time of writing, the checks were queued/pending. Known failure classes from the previous run:
   - `static analysis` — was a formatting failure, since fixed by `0528e954ae`. Recheck.
   - `code quality` — the React Doctor step failed. The change set touches no React code, so establish whether this is a pre-existing failure on `main` before chasing it.
   - `package` — "Verify headless serve signal shutdown" failed. Same question: pre-existing on `main`, or caused by the relay dependency bumps?
   - `cross-version wire compatibility` — old/new client/server journeys failed. Highest-value target: the zod 3.25 to 4.6.7 and hono bumps in `cloud/pnpm-lock.yaml` are the plausible cause.
2. **Linux artifacts are not published.** The release notes promise Linux x64 binaries produced by CI, but no release workflow exists yet. Either add `.github/workflows/` publishing to the same tag, or correct the release notes. A cloud agent should decide and land one of the two; it must not leave the two inconsistent.
3. **A3 has no workflow.** The CI lane runner exists as a script but no GitHub Actions workflow calls it. Add `.github/workflows/cloud-scriptc-relay.yml` (non-blocking on relay-touching PRs, uploads the artifact dir with `metrics.json`).
4. **A4 is unstarted and is the critical path.** Valid-token verification through jose's remote-JWKS reload path is still unproven natively. Nothing downstream of A4 (A9 canary) may be claimed until this is proven.
5. **A7 CLI smoke is unstarted** and needs the `argv[1]` shim.
6. **A6 strictNullChecks** is the largest remaining item and should be ramped leaf-first.

## Non-negotiable constraints for the next agent

- Never push to `upstream` (`stablyai/orca`) and never open a PR there.
- Do not merge any A4 claim while valid-token jose verification is unproven.
- Keep relay runtime behavior identical to Node in every rewrite; every rewrite carries a `// scriptc:` comment and a row in [02-patch-inventory.md](./02-patch-inventory.md).
- A PR claiming native-readiness must attach `coverage.json`, `metrics.json`, and `parity: true` probe output.
- Vendor patches only through `pnpm patch` plus `patchedDependencies`; `*.patch` is globally gitignored, so force-add the patch file.
