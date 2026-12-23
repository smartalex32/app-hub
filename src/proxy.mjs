import http from 'node:http'
import net from 'node:net'
import { sendText } from './files.mjs'

const HOP = ['connection', 'keep-alive', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade']

// Dev servers check that the address is localhost, so present it that way.
function headersFor(req, port, keepUpgrade) {
  const headers = { ...req.headers }
  if (!keepUpgrade) for (const name of HOP) if (name !== 'transfer-encoding') delete headers[name]
  const proto = req.headers['x-forwarded-proto'] ?? 'http'
  headers['x-forwarded-host'] = req.headers.host
  headers['x-forwarded-proto'] = proto
  headers.host = `localhost:${port}`
  if (headers.origin === `${proto}://${req.headers.host}`) headers.origin = `http://localhost:${port}`
  return headers
}

export function proxy(req, res, { host, port }) {
  const upstream = http.request({ host, port, method: req.method, path: req.url, headers: headersFor(req, port), agent: false }, reply => {
    const headers = { ...reply.headers }
    for (const name of HOP) delete headers[name]
    if (headers.location) headers.location = headers.location.replace(new RegExp(`^https?://(localhost|127\\.0\\.0\\.1|\\[::1\\]):${port}(?=/|$)`), '') || '/'
    res.writeHead(reply.statusCode, reply.statusMessage, headers)
    reply.on('error', () => res.destroy())
    reply.pipe(res)
  })
  upstream.on('error', error => res.headersSent ? res.destroy() : sendText(res, 502, `The app did not answer: ${error.message}`))
  res.on('close', () => upstream.destroy())
  req.pipe(upstream)
}

export function proxyUpgrade(req, socket, head, { host, port }) {
  const upstream = net.connect({ host, port }, () => {
    const lines = Object.entries(headersFor(req, port, true)).map(([name, value]) => `${name}: ${value}`)
    upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`)
    if (head.length) upstream.write(head)
    upstream.pipe(socket).pipe(upstream)
  })
  const end = () => { upstream.destroy(); socket.destroy() }
  for (const side of [upstream, socket]) side.on('error', end).on('close', end)
}
