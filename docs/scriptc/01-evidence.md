# Measured evidence: relay on scriptc v0.4.17-orca.1

All numbers measured locally on macOS arm64 (M-series), Node 26.13.1, pnpm 12.18.0, 2026-11-29.
Compiler: `espetro/scriptc` `v0.4.17-orca.1` @ `ac619c65b3`, CLI `packages/cli/dist/main.js`.
Entry: `cloud/apps/relay/scriptc/native-e2e.ts`. Machine-local paths in this doc are the author's worktrees; a reproduction script is at the bottom.

## Coverage (reached mode)

`scriptc coverage apps/relay/scriptc/native-e2e.ts --coverage=reached --print=diagnostics`:

- 14,361 statements total, 14,328 static, 99% static.
- 33 failed statements; 7,670 dynamic slots (untyped values run checked-dynamic — correctness fine, speed reduced).
- Diagnostics by code: SC1090 ×15, SC2020 ×13, SC6001 ×63 (warnings), SC6014 ×35, SC2004 ×4, SC6104 ×4, SC2009 ×3, others single.
- Wall 156 s, peak RSS 1.61 GB.

## Native build

`build apps/relay/scriptc/native-e2e.ts -o <out> --npm-static=pg-connection-string,pgpass,pg-cloudflare --node-islands=off`:

- 3 m 25 s wall, ~2.5 GB peak RSS (budget `NODE_OPTIONS=--max-old-space-size=6144`).
- 38.6 MB Mach-O arm64 executable, zero node_modules needed at runtime.

## Parity (five probes, byte-identical)

`probe-scriptc-native-relay.mjs <node-url> <native-url>` → `parity: true`:

| Probe                        | Status | Notes                                |
| ---------------------------- | ------ | ------------------------------------ |
| `/health`                    | 200    |                                      |
| `/ready`                     | 200    |                                      |
| `/v1/regions`                | 200    | real region-catalog path via stub DB |
| `/v1/assign` unauthenticated | 401    |                                      |
| `/v1/assign` invalid token   | 401    |                                      |

Exercises Hono dispatch, JSON writing, zod v4 config parsing incl. `z.preprocess`, bearer rejection.

## Startup and memory (3 runs each)

| Runtime        | Startup to healthy `/health` | Idle RSS |
| -------------- | ---------------------------- | -------- |
| scriptc-native | 118.9 / 115.3 / 220.5 ms     | 37.3 MB  |
| Node (tsx)     | 896.5 / 1277.8 / 914.7 ms    | 60.9 MB  |

Startup ~7–10x faster; native idle RSS lower by ~23 MB. The native binary's first-run outlier (220 ms) is the cold-file-cache case.

The CI lane reports warm best-of-3 (one warmup run discarded, then the minimum of three): **native 51 ms, Node 558 ms** in one lane run. The gap between cold (118 ms) and warm (51 ms) native startup is the file cache; both are far below Node.

## Earlier rebaseline evidence (still valid context)

- `scriptc coverage cloud/apps/relay/src/app.ts`: 11,558 statements, 99% static, 27 deferred sites in the production graph; harness build graph reports 42 deferred statements.
- `process.argv` under scriptc is `["scriptc", <binary>, ...args]`, not Node's `[node, script, ...]`. Anything reading `argv[1]` as a source path (the CLI) needs a shim before A7.

## Reproduce

```sh
cd <fork-orca-worktree>/cloud
pnpm install
SC=<path-to-scriptc-fork-coverage>/packages/cli/dist/main.js
node $SC build apps/relay/scriptc/native-e2e.ts -o /tmp/relay-native \
  --npm-static=pg-connection-string,pgpass,pg-cloudflare --node-islands=off
ORCA_SCRIPTC_PROBE_PORT=18080 node_modules/.bin/tsx apps/relay/scriptc/native-e2e.ts &
ORCA_SCRIPTC_PROBE_PORT=18081 /tmp/relay-native &
sleep 5
node dev/scripts/probe-scriptc-native-relay.mjs http://127.0.0.1:18080 http://127.0.0.1:18081
# or the whole lane in one go (writes metrics.json + logs to an artifact dir):
node dev/scripts/run-scriptc-native-relay-ci.mjs $SC /tmp/scriptc-relay-artifacts
```
