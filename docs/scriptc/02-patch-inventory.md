# Patch inventory: relay on scriptc v0.4.17-orca.1

Two groups: Orca source rewrites (committed in `cloud/apps/relay/src/`) and vendor patches (committed as `cloud/patches/*.patch`, pinned in `cloud/pnpm-workspace.yaml` `patchedDependencies`). Every rewrite follows a hint the compiler printed at the error site; none changes observable behavior on Orca's paths.

## Orca source rewrites

| File                                        | Blocker                                                                                        | Rewrite                                                                                                                                                                                                     |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app.ts`                                | SC1090: generic function value in a reassigned `let` (`measureHeld`)                           | `identityMeasure` helper + immutable `stickyMeasure` property; `measureHeld` becomes a `const`.                                                                                                             |
| `src/assignment/assignment-store.ts`        | `??` chains over optional record shapes in the assign path; reserve-mode in-flight guard       | `resolved ?? assign` → `let` + `if`; `bookReserve(regionReserve) ?? placeOrSpill(true)` → `if (reserved) return reserved`; reserve-mode `.finally` clears unconditionally (the guard above proves no race). |
| `src/authentication/stale-if-error-jwks.ts` | SC2020: function-with-properties value                                                         | Rename `getKey` → `verify`, then set `.jwks` / `.reload` directly instead of `Object.assign`.                                                                                                               |
| `src/cell/control-flags/cell-flags.ts`      | `instanceof z.ZodDefault/…` — native build keeps zod class identity across the module boundary | Shape-based discrimination: `_zod.def.type` kind checks + a `FlagSchemaView` structural type; no `instanceof`.                                                                                              |
| `src/config.ts`                             | SC1090: `Set` built from generic array                                                         | `new Set<RelayRegion>(regions)` annotation.                                                                                                                                                                 |

## Vendor patches (pinned via patchedDependencies)

| Patch                            | Diagnostic                                                                                                                              | Change                                                                                                                               |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `pg@8.23.1`                      | SC1090 exported mutable `let user`; `__defineSetter__('parseInt8')` object-model mutation; `Client.Query = Query` post-class assignment | `let user` → const IIFE capture; setter → `_setInt8Parsers` data property + method; `Client.Query = Query` → `static Query = Query`. |
| `pg-types@2.2.0`                 | Startup-site `JSON.parse.bind(JSON)` function-value in `lib/textParsers.js`                                                             | `register(114/3802, v => JSON.parse(v))` closures.                                                                                   |
| `hono@4.13.17`                   | RegExpRouter static-table build: `path.match(regexp).slice(...)` unguarded match result                                                 | Hoist `const matched = path.match(regexp)` and build the slice from it.                                                              |
| `zod@4.6.7`                      | SC1016: same-module reference inside an import cycle (`fn[CONSTANT_CATCH]` in `v4/core/util.js`)                                        | Use the literal `"~constantCatch"` instead of the constant binding.                                                                  |
| `picomatch@4.0.7` (pre-existing) | —                                                                                                                                       | Unrelated, already on main.                                                                                                          |

## Disposition of the earlier spike inventory (P1–P10)

P1 (measureHeld record), P3 (Set annotation), P4 (zod preprocess removal), P5 (zod-instanceof duck typing), P9 (Hono RegExpRouter slice rewrite): **obsolete** — superseded by the rewrites above or by upstream changes (zod v4 graph, hono 4.13.17 shape).
P2 (JWKS function-with-properties): **replaced** by the `stale-if-error-jwks.ts` rewrite.
P7 (pg exported `let user`), P8 (pg parseInt8 setter), P10 (pg `Client.Query`): **still required**, in `pg@8.23.1.patch` (versions rebased from 8.22.0).
P6 (zod v4 import-cycle patch): **now applicable again** — the relay moved to zod 4.6.7, hence `zod@4.6.7.patch`.

## Remaining known gaps (not patched)

- **jose remote-JWKS reload path**: `createRemoteJWKSet` constructs, malformed-token rejection is proven, but a valid token requiring a remote fetch enters a deferred reload path (`current` binding diagnostic). Valid-token verification is NOT production-proven native. This is A4's critical item.
- zod `ZodError` `__proto__` fallback and async `z.custom` `.then` receiver: deferred, unreachable on probed paths; a schema-invalid authenticated request still needs an explicit native test.
- Hono multipart parsing, `Response.formData`, HTML render helper: deferred; probed routes don't execute them.
- pg real-network-client paths (sockets, `process.domain`, pg-protocol buffer writing, date/interval parsers): harness uses a stub database; no native PostgreSQL connection proven yet.
- `process.argv` shape: `[scriptc, <binary>, ...args]` — see [01-evidence.md](./01-evidence.md); blocks A7 until shimmed.
