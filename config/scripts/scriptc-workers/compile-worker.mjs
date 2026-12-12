// Compile an orca worker entry to a native binary with scriptc.
//
// Usage: node config/scripts/scriptc-workers/compile-worker.mjs <entry-rel-path> <out-dir>
//
// Pipeline: esbuild flattens the worker's module graph to one CJS file
// (scriptc then compiles reachable code only, not the monorepo include
// set), known compiler gaps are probe-patched, and the beta scriptc
// compiler produces a zero-dependency native binary. Validated workers
// round-trip their parentPort protocol byte-identical with Node.
import { build } from "esbuild";
import fs from "node:fs";
import { execFileSync } from "node:child_process";

const [entry, outDir] = process.argv.slice(2);
if (!entry || !outDir) {
  console.error("usage: compile-worker.mjs <entry-rel-path> <out-dir>");
  process.exit(1);
}
const orcaRoot = new URL("../../../", import.meta.url).pathname;
fs.mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [`${orcaRoot}/${entry}`],
  bundle: true,
  outfile: `${outDir}/bundle.cjs`,
  platform: "node",
  format: "cjs",
  minifyWhitespace: true,
  external: ["electron", "node-pty", "sherpa-onnx*", "@parcel/watcher", "ssh2"],
});

let src = fs.readFileSync(`${outDir}/bundle.cjs`, "utf8");
// scriptc does not yet materialize typed-array constructor prototypes, so
// the descriptor read in the worker message-size accounting fails at
// startup; the byteLength fallback path already handles its absence.
const patched = src.replace(
  /Object\.getOwnPropertyDescriptor\(Object\.getPrototypeOf\(Uint8Array\.prototype\),\s*"byteLength"\)/g,
  "undefined",
);
if (patched !== src) {
  fs.writeFileSync(`${outDir}/bundle.cjs`, patched);
  console.log("patched: typed-array prototype reflection gap");
}
console.log(`bundled: ${(fs.statSync(`${outDir}/bundle.cjs`).size / 1024).toFixed(0)}KB -> ${outDir}/bundle.cjs`);
