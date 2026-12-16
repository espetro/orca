# scriptc native runtime metrics baseline

Date: 2026-11-30T01:32:40Z

This is the initial local baseline for `config/scripts/scriptc-native-runtime-benchmark.mjs`.
It uses the committed deterministic fixtures in `config/fixtures/scriptc-native-benchmark/`, so the same commands can run unchanged against a Node entry point or a scriptc-native executable.

## Host and runtime

- Machine class: macOS on arm64, 10 logical CPUs, 24 GiB RAM.
- Harness runtime: Node v26.13.1.
- Measured runtime in this baseline: Node v26.13.1.
- Host class caveat: this machine is shared development hardware, so absolute values are evidence for schema and repeatability rather than a performance commitment.

## Command workload baseline

Command shape: `node config/scripts/scriptc-native-runtime-benchmark.mjs --surface cli --mode command --node-entry config/fixtures/scriptc-native-benchmark/command-fixture.mjs --iterations 5 --artifact-path config/fixtures/scriptc-native-benchmark/command-fixture.mjs`.

| Metric | Value |
|---|---:|
| coldStartupMs | 70 ms |
| timeToFirstByteMs | 57.5 ms |
| binaryBytes | 77 bytes |

## Server workload baseline

Command shape: `node config/scripts/scriptc-native-runtime-benchmark.mjs --surface relay --mode server --node-entry config/fixtures/scriptc-native-benchmark/server-fixture.mjs --arg <port> --ready-pattern "scriptc native fixture ready" --port <port> --probe-count 30 --probe-concurrency 4 --warmup-ms 100 --idle-ms 100 --artifact-path config/fixtures/scriptc-native-benchmark/server-fixture.mjs`.

| Metric | Value |
|---|---:|
| timeToReadyMs | 84.1 ms |
| timeToFirstSuccessfulResponseMs | 333.5 ms |
| idleRssBytes | 67371008 bytes |
| postLoadRssBytes | 69713920 bytes |
| idleAfterLoadRssBytes | 69713920 bytes |
| latencyP50Ms | 2.5 ms |
| latencyP95Ms | 6.3 ms |
| latencyP99Ms | 6.4 ms |
| throughputOpsPerSecond | 1234.2 ops/s |
| binaryBytes | 453 bytes |

## Schema coverage and caveats

The artifact schema also records buildMs, staticCoveragePercent, deferredRuntimeFenceCount, and nodeIslandCount when those inputs are supplied by a scriptc build lane.
The fixture baseline intentionally omits those four values because the fixture is interpreted directly and has no scriptc coverage report.
Binary bytes measure the fixture file here; production lanes should pass the compiled executable, bundle, or image directory to `--artifact-path`.
Server RSS is the sum of the measured process tree on macOS and Linux, and the Win32 process working-set sum on Windows.
Latency and throughput use loopback HTTP probes after unmeasured warmup probes, so they exercise runtime behavior without depending on shell timing output.
For daemon paths that do not expose HTTP, `--probe-kind command` measures an end-to-end probe command against the running server instead; those values intentionally include probe-process startup because that is the user-visible path.
Absolute numbers compare only runs with the same fixture, probe count, concurrency, machine class, and runtime version.

## scriptc-native run shape

A native lane changes only the executable and runtime metadata.
For example, replace `--node-entry config/fixtures/scriptc-native-benchmark/command-fixture.mjs` with `--command <native-binary> --runtime scriptc-native --runtime-version <compiler-or-binary-version>` and pass the native binary to `--artifact-path`.
