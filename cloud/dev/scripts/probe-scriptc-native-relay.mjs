import process from 'node:process'

const baseUrls = process.argv.slice(2)
if (baseUrls.length < 1 || baseUrls.length > 2) {
  console.error('usage: node cloud/dev/scripts/probe-scriptc-native-relay.mjs <base-url> [parity-base-url]')
  process.exit(2)
}

async function probe(name, baseUrl, path, init) {
  const startedAt = performance.now()
  const response = await fetch(new URL(path, baseUrl), init)
  const body = await response.text()
  return {
    name,
    status: response.status,
    body,
    elapsedMs: Number((performance.now() - startedAt).toFixed(3))
  }
}

async function runProbes(baseUrl) {
  const probes = []
  probes.push(await probe('health', baseUrl, '/health'))
  probes.push(await probe('ready', baseUrl, '/ready'))
  probes.push(await probe('regions', baseUrl, '/v1/regions'))
  probes.push(
    await probe('assign-unauthenticated', baseUrl, '/v1/assign', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ v: 1, relayHostId: 'abcdefgh12345678' })
    })
  )
  probes.push(
    await probe('assign-invalid-token', baseUrl, '/v1/assign', {
      method: 'POST',
      headers: {
        authorization: 'Bearer invalid',
        'content-type': 'application/json'
      },
      body: JSON.stringify({ v: 1, relayHostId: 'abcdefgh12345678' })
    })
  )
  return { baseUrl, probes }
}

const runs = []
for (const baseUrl of baseUrls) runs.push(await runProbes(baseUrl))
const result = { runs }
if (runs.length === 2) {
  const left = runs[0].probes.map(({ name, status, body }) => ({ name, status, body }))
  const right = runs[1].probes.map(({ name, status, body }) => ({ name, status, body }))
  result.parity = JSON.stringify(left) === JSON.stringify(right)
}
console.log(JSON.stringify(result, null, 2))
if (result.parity === false) process.exit(1)
