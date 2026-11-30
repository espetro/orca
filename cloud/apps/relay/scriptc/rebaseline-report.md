# Relay scriptc native rebaseline

Date: 2026-11-29.
Compiler: `scriptc` fork prerelease `v0.4.17-orca.1` from `espetro/scriptc`, built locally at commit `ac619c65b3`.
Target entry: `cloud/apps/relay/scriptc/native-e2e.ts`.
Runtime platform for this evidence: macOS arm64, Node 26.13.1, pnpm 10.34.6.

## What changed

The relay now has a small dependency-injected native harness at `native-e2e.ts` that uses the real `loadRelayConfig`, the real `createRelayApp`, the real credential and assignment store classes, and a stub `RelayDatabase` whose catalog answer is limited to the region query needed by the probes.
`cloud/dev/scripts/build-scriptc-native-relay.mjs` makes the native build repeatable when given a scriptc CLI `main.js` and an output path.
`cloud/dev/scripts/probe-scriptc-native-relay.mjs` probes one server or compares two servers for byte-identical status and response-body parity.
The two required npm dependency rewrites are pinned through `cloud/pnpm-workspace.yaml` and `cloud/pnpm-lock.yaml` as `patchedDependencies`, so a clean install reproduces them.

## Current evidence

`scriptc coverage cloud/apps/relay/src/app.ts` analyzed 11,558 statements and compiled 11,526 statically, reported as 99%.
Coverage completed in 16.59 seconds with a 1.12 GB maximum resident set size.
The production app graph still reports 27 deferred-runtime sites in coverage, while the harness build reports 42 deferred-runtime statements because the build graph includes the dependency-injection entry and additional reachable dependency modules.
The harness build completed in 75.38 seconds with a 2.49 GB maximum resident set size and produced a 35 MB Mach-O arm64 executable.
The build command was run with `--npm-static=pg-connection-string,pgpass,pg-cloudflare --node-islands=off`; the island flag is report-only in this compiler version, so the island classifications below remain diagnostics to burn down rather than proof of a finished island policy.

The native binary and the same harness under `tsx` passed all five probes with byte-identical statuses and bodies: `/health` 200, `/ready` 200, `/v1/regions` 200, unauthenticated `/v1/assign` 401, and invalid-token `/v1/assign` 401.
The comparison script printed `"parity": true`.
This exercises Hono route registration and method dispatch, JSON response writing, zod-backed environment parsing including `z.preprocess`, the real region-catalog path, bearer-token rejection, and the invalid-token rejection path.

Three repeated startup measurements on this machine reached `/health` in 28.08, 23.48, and 27.18 ms for the native binary, versus 297.27, 309.71, and 296.46 ms for `tsx` under Node.
Idle RSS immediately after readiness was about 37.9 MB native and 29.4 MB under Node on macOS.
This is a startup win but not a memory win in this local harness measurement, so memory ROI must come from the A1 harness and CI-grade Linux measurements rather than from extrapolating the earlier spike.

`process.argv` does not have the Node shape under scriptc.
A compiled probe printing `process.argv` and invoked as `argv-probe alpha beta` printed `["scriptc","/tmp/orca-a2-rebaseline/argv-probe","alpha","beta"]`.
The same file under Node printed `["/Users/josocjoq/.local/share/mise/installs/node/26.13.1/bin/node","/tmp/orca-a2-rebaseline/argv-probe.ts","alpha","beta"]`.
Code that assumes `argv[1]` is a source-file path must be reviewed before native CLI migration.

## Required patch inventory

| Patch | Status | Evidence |
| --- | --- | --- |
| `cloud/apps/relay/src/app.ts` resolve fallback rewrite | Required in Orca source | The `resolve(...) ?? assign(...)` chain crosses an optional record shape that scriptc rejects in this graph; the behavior-preserving `let` plus `if` form compiles and is covered by the resolve route. |
| `pg@8.22.0`: exported mutable `user` binding becomes a const IIFE | Required vendor patch | Removes the SC1090 exported-`let` diagnostic in `lib/defaults.js`; semantics are unchanged because the value is captured once at module initialization. |
| `pg@8.22.0`: `module.exports.__defineSetter__('parseInt8', ...)` becomes `_setInt8Parsers` plus a data property | Required vendor patch | Removes the object-model setter mutation that scriptc cannot represent in `lib/defaults.js`; pg itself does not use the setter internally. |
| `pg@8.22.0`: `Client.Query = Query` becomes `static Query = Query` | Required vendor patch | Removes the SC1090 assignment-to-non-variable diagnostic in `lib/client.js` while preserving the public `Client.Query` shape for ordinary property reads. |
| `pg-types@2.2.0`: `JSON.parse.bind(JSON)` parser registrations become closures | Required vendor patch | Removes the startup-site `JSON.rawJSON` function-value diagnostic in `lib/textParsers.js`; the closure preserves the one-argument parser call shape. |

The two vendor patches are pinned in `cloud/patches/pg@8.22.0.patch` and `cloud/patches/pg-types@2.2.0.patch`.

## Retest of the spike's P1-P10 inventory

| Spike patch | Current disposition |
| --- | --- |
| P1, `measureHeld` in `src/app.ts` | Obsolete. The current lock-measurement implementation already stores `{ fromMs, site }` in class/object state in `src/database.ts`; no reassigned generic function binding remains. |
| P2, stale-if-error JWKS function-with-properties | Obsolete. That implementation and file shape are absent; current verifiers call `createRemoteJWKSet` directly. The remaining remote-JWKS diagnostics are documented below instead of hidden by a local wrapper. |
| P3, `new Set<RelayRegion>` annotation | Obsolete. The current zod v3 graph compiles without this source annotation. |
| P4, remove zod preprocess because callbacks cannot cross an island | Obsolete for this harness. zod is reported static, the native binary starts through the real zod-backed config parser, and preprocess-backed fields are part of that schema. |
| P5, zod-instanceof duck typing in control flags | Obsolete. The referenced control-flags implementation is absent from the current relay tree. |
| P6, zod v4 import-cycle patch | Not applicable. The relay uses zod 3.25.76, not zod v4. |
| P7, pg exported `let user` | Still required and included in the pg patch. |
| P8, pg `parseInt8` setter | Still required and included in the pg patch. |
| P9, Hono RegExpRouter slice rewrite | Obsolete. Hono 4.13.10 no longer has the spike's router implementation shape, and native probes pass through the router without a Hono patch. |
| P10, pg `Client.Query` class assignment | Still required and included in the pg patch. |

## Remaining diagnostics that matter

The zod object-model report still names the `__proto__` fallback in `ZodError` and the `.then` receiver in async `z.custom` refinement.
They are not patched because native zod config parsing is proven by startup, the `__proto__` write is behind the no-`Object.setPrototypeOf` fallback, and Orca's custom checks used on the probed paths are synchronous.
A schema-invalid authenticated request still needs an explicit native test before zod error formatting is declared production-safe.

Hono still has deferred sites in `context.js` spread through an unknown call target, multipart form parsing, and `Response.formData`.
The five probed routes do not execute those paths.
No Hono vendor patch is currently pinned.

jose still has production-relevant deferred sites.
In particular, `createRemoteJWKSet` constructs successfully, and malformed-token rejection is proven, but a valid token that requires remote JWKS fetch will enter the remote reload path containing the `current` binding-form diagnostic.
Local JWKS key import, base64url helpers, `date.getTime`, and compressed-JWT handling also remain in the deferred or unreached diagnostic set.
The probes intentionally prove rejection behavior only; they are not evidence that authenticated verification is production-safe.

pg still has object-model and host-runtime diagnostics around real network clients, sockets, events, `process.domain`, `pgpass`, `pg-protocol` buffer writing, and date/interval type parsers.
The harness uses a stub database, so it proves module loading and application wiring, not a native PostgreSQL connection.
A real Postgres smoke belongs in the production-fence lane before a canary.

Coverage reports would-be island groups for Hono, jose, pg, pg-types, pg-protocol, postgres-date, postgres-interval, and zod.
These are report-only diagnostics in this compiler version.
The important operational fact for this PR is narrower: the tested binary built and served the five probes without hitting a runtime fence.

## Reproduction

From `cloud/`:

```sh
pnpm install
node dev/scripts/build-scriptc-native-relay.mjs /path/to/scriptc/packages/cli/dist/main.js /tmp/relay-native-e2e
ORCA_SCRIPTC_PROBE_PORT=18082 /tmp/relay-native-e2e
ORCA_SCRIPTC_PROBE_PORT=18083 pnpm exec tsx apps/relay/scriptc/native-e2e.ts
node dev/scripts/probe-scriptc-native-relay.mjs http://127.0.0.1:18082 http://127.0.0.1:18083
```

The expected final output includes `"parity": true`.
The compiler fork source and prerelease evidence are linked at <https://github.com/espetro/scriptc/releases/tag/v0.4.17-orca.1>.
