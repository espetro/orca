#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { gunzipSync, inflateRawSync } from 'node:zlib'

const [beforePath, afterPath] = process.argv.slice(2)
if (!beforePath || !afterPath) {
  console.error(
    'usage: node config/scriptc/compare-blockmaps.mjs <before.blockmap> <after.blockmap>'
  )
  process.exit(1)
}

function readBlockmap(path) {
  const compressed = readFileSync(path)
  let decompressed
  try {
    decompressed = gunzipSync(compressed)
  } catch {
    decompressed = inflateRawSync(compressed)
  }
  const parsed = JSON.parse(decompressed.toString('utf8'))
  const file = parsed.files?.[0]
  if (!file || !Array.isArray(file.checksums) || !Array.isArray(file.sizes)) {
    throw new Error(`${path} is not a version-2 blockmap`)
  }
  const chunks = new Map()
  for (let index = 0; index < file.checksums.length; index += 1) {
    chunks.set(file.checksums[index], (chunks.get(file.checksums[index]) ?? 0) + file.sizes[index])
  }
  return { chunks, total: file.sizes.reduce((sum, size) => sum + size, 0) }
}

const before = readBlockmap(beforePath)
const after = readBlockmap(afterPath)
let reusableBytes = 0
for (const [checksum, size] of after.chunks) {
  reusableBytes += Math.min(size, before.chunks.get(checksum) ?? 0)
}
const result = {
  beforeBytes: before.total,
  afterBytes: after.total,
  reusableBytes,
  estimatedDownloadBytes: after.total - reusableBytes,
  reusableRatio: Number((reusableBytes / Math.max(1, after.total)).toFixed(4))
}
console.log(JSON.stringify(result, null, 2))
