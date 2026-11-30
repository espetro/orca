# Execution plan for a cloud agent picking up Track A

Scope: everything after the harness commit on `scriptc/native-cli-backend` (head `0528e954ae`).
This is the ordered, resumable list. Each step states its precondition, the exact command, and the artifact that proves it done.

Read [00-status.md](./00-status.md) first, then this, then [03-handoff.md](./03-handoff.md) for session setup.

## Rules of engagement

- Work only in `espetro/orca`. `upstream` is `stablyai/orca`: never push there, never open a PR there.
- One branch per step, branched from `scriptc/native-cli-backend`. Rebase that branch onto fresh `upstream/main` first if `upstream/main` has moved more than a few commits since `306337bae6`.
- One PR per step, targeting `main`.
- Never commit secrets, never force-push `scriptc/native-cli-backend` itself.
- Keep the relay's runtime behavior identical to Node. Every source rewrite needs a `// scriptc:` comment and a row in [02-patch-inventory.md](./02-patch-inventory.md).
- Heavy builds are memory-hungry: coverage peaks ~1.6 GB, native build ~2.5 GB. Set `NODE_OPTIONS=--max-old-space-size=6144`.

## Step 0 — Orient (no code changes)

```sh
git clone https://github.com/espetro/orca && cd orca
git checkout scriptc/native-cli-backend
git log --oneline -6
gh pr view 47
gh release view v0.0.0-relay-native.1
```

Done when: you can state the head SHA, the PR base/head, and the three pending items from [00-status.md](./00-status.md).

## Step 1 — Get PR #47 green (blocking for everything else)

Precondition: PR #47 checks have settled.

```sh
gh pr checks 47 --repo espetro/orca
gh run view <run-id> --repo espetro/orca --log-failed
```

For each remaining failure, in this order of priority:

1. **cross-version wire compatibility** — suspect the dependency bumps in `cloud/pnpm-lock.yaml` (zod 3.25 to 4.6.7, hono 4.13.10 to 4.13.17, pg 8.22 to 8.23.1). Reproduce locally with the relay test runner: `cd cloud && pnpm --filter @orca/relay test`. Fix by pinning back to the version the upstream `main` lockfile used, unless the newer version is required by a patched dependency.
2. **package: "Verify headless serve signal shutdown"** — check whether it fails on plain `upstream/main` too. `git checkout upstream/main && <run the same step>` is the deciding experiment. If it fails on `main`, it is pre-existing: say so in a PR comment and do not fix it here.
3. **code quality: React Doctor** — this change set touches no React code. Same `upstream/main` control experiment applies.
4. **static analysis** — should already be fixed by `0528e954ae`. Verify with `node node_modules/oxfmt/bin/oxfmt --check .` from the repo root.

Guardrail: separate pre-existing failures from regressions. A step that only reports "fails on `main` as well" is a valid outcome and must be written up, not silently ignored.

Done when: every check on PR #47 is either green or annotated with proof that it fails identically on `upstream/main`.

## Step 2 — Reconcile the release notes with reality

The prerelease notes promise Linux x64 artifacts attached from CI. No release workflow exists, so nothing is attached.

Pick exactly one and land it:

- **Option A (preferred):** add `.github/workflows/cloud-scriptc-relay-release.yml` that builds the native relay on `ubuntu-22.04` and `windows-latest` and uploads `relay-native-e2e-linux-x64` to the existing tag `v0.0.0-relay-native.1`, then confirm the notes are true. Cheapest path: reuse `cloud/dev/scripts/build-scriptc-native-relay.mjs` unchanged.
- **Option B:** edit the release body with `gh release edit v0.0.0-relay-native.1 --repo espetro/orca --notes-file <file>` to state that only darwin-arm64 is attached and Linux users build from source.

Do not leave the notes and the assets inconsistent.

Done when: the release page claims exactly what is attached, and `shasum -a 256 -c SHA256SUMS` passes for every attached asset.

## Step 3 — Land the A3 CI workflow

Precondition: Step 1 done.

Add `.github/workflows/cloud-scriptc-relay.yml`:

- Trigger: `pull_request` paths filter on `cloud/apps/relay/**` and `cloud/dev/scripts/*scriptc*`, plus `workflow_dispatch`.
- Checkout `espetro/orca`, checkout `espetro/scriptc` at `v0.4.17-orca.1`, `pnpm install` in `cloud/`, then `node dev/scripts/run-scriptc-native-relay-ci.mjs <scriptc-cli> <artifact-dir>`.
- Upload the artifact dir (contains `coverage.json`, `metrics.json`, probe results).
- `continue-on-error: true` at first. Promotion criterion, documented in the workflow file and in [PLAN.md](./PLAN.md): three green runs with `parity: true`, then make it blocking on coverage percentage and fence count.

Memory note: the native build needs at least 4 GB of runner RAM. Use a larger runner or `NODE_OPTIONS=--max-old-space-size=6144`.

Done when: the workflow runs on a relay-touching PR, uploads an artifact, and the promotion criterion is written down.

## Step 4 — A4: prove valid-token verification natively (critical path)

Precondition: Step 3 done, so a native binary is available in CI.

Current state: probes only prove malformed and invalid tokens are rejected. Valid-token verification through jose's remote-JWKS reload path (the `current` binding) is unproven. Nothing downstream of A4 may be claimed until this passes.

Method:

1. Stand up a local JWKS server serving a known keypair, and mint a valid token with it.
2. Point the relay at it so the remote-JWKS fetch and the `current` binding reload both happen.
3. Assert the relay accepts the valid token and that the response byte-matches the Node run.
4. Add this as a sixth probe in `cloud/dev/scripts/probe-scriptc-native-relay.mjs` and re-run the parity check.

Every remaining deferred-runtime fence (41 at the time of writing) must end with one of: a reproducible input, an unreachable-path argument, or an explicit runtime rejection. Zero fences on the probed production paths.

Done when: the probe set reports `parity: true` including the valid-token probe, and the fence report is committed to `docs/scriptc/01-evidence.md`.

## Step 5 — A7: native CLI smoke release

Precondition: Step 4 done.

- Add the `argv[1]` shim: scriptc's `process.argv` is `["scriptc", <binary>, ...args]`, not Node's `["node", <script>, ...args]`. The CLI must not treat `argv[1]` as a source path.
- Replace the lazy-zod proxy pattern and the union-spread issue flagged in the fork release notes.
- Byte-compare the `help`, `version`, spec, and suggestion matrix between Node and native.
- Publish a prerelease tag that cites the exact scriptc fork release and includes `SHA256SUMS`.

Done when: the matrix diff is empty and the tag exists with verified checksums.

## Step 6 — A6: strictNullChecks ramp

Precondition: Steps 4 and 5 done.

Largest remaining item. Ramp leaf-first from `src/cli` leaves upward, each increment keeping Node behavior identical, using per-directory typecheck lanes: `tsc -p apps/relay/tsconfig.json --noEmit` from `cloud/` after every edit.

Done when: `strictNullChecks` is on for the whole relay graph and the relay test suite plus the parity probes are green.

## Step 7 — A8 inventory, then A9 canary

A8: reuse the A1 harness pattern per daemon feature. Budget at least 8 GB for whole-graph coverage.

A9: last, and blocked on A4. Do not ship a native relay that cannot verify a real host token.

## Definition of done for the whole handoff

- Every step above has a merged PR against `main` on `espetro/orca`, or an explicit written-up reason it was skipped.
- `docs/scriptc/00-status.md`, [PLAN.md](./PLAN.md), [01-evidence.md](./01-evidence.md), and [02-patch-inventory.md](./02-patch-inventory.md) are updated to the final state.
- PR #47 is green or its remaining failures are annotated as pre-existing on `upstream/main`.
- The release page and its assets agree with each other.
- Nothing was pushed to `stablyai/orca`.
