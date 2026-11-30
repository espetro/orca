import { createServer } from 'node:http'

const port = Number(process.argv[2])
if (!Number.isInteger(port) || port <= 0) {
  throw new Error('pass a loopback port as the first argument')
}

createServer((request, response) => {
  response.writeHead(200, { 'content-type': 'application/json' })
  response.end(JSON.stringify({ fixture: 'scriptc-native-server', ok: true }))
}).listen(port, '127.0.0.1', () => console.log('scriptc native fixture ready'))
