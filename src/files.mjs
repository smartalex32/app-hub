import { createReadStream } from 'node:fs'
import { stat, realpath } from 'node:fs/promises'
import { extname, join, relative, sep } from 'node:path'

const TYPES = {
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  json: 'application/json', map: 'application/json', webmanifest: 'application/manifest+json', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', wasm: 'application/wasm', pdf: 'application/pdf',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm', glb: 'model/gltf-binary',
}

export function sendText(res, status, text, type = 'text/plain; charset=utf-8', headers = {}) {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...headers })
  res.end(text)
}

export async function sendFile(req, res, path) {
  const info = await stat(path).catch(() => null)
  if (!info?.isFile()) return sendText(res, 404, 'Not found')
  // no-cache makes browsers ask each time, so a rebuilt file shows up on reload.
  const headers = { 'content-type': TYPES[extname(path).slice(1).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-cache', 'last-modified': info.mtime.toUTCString(), 'accept-ranges': 'bytes' }
  if (!req.headers.range && req.headers['if-modified-since'] === headers['last-modified']) return res.writeHead(304, headers).end()
  let status = 200, start = 0, end = info.size - 1
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '')
  if (range && (range[1] || range[2])) {
    if (range[1]) { start = +range[1]; if (range[2]) end = Math.min(end, +range[2]) } else start = Math.max(0, info.size - +range[2])
    if (start > end) return res.writeHead(416, { 'content-range': `bytes */${info.size}` }).end()
    status = 206
    headers['content-range'] = `bytes ${start}-${end}/${info.size}`
  }
  headers['content-length'] = end - start + 1
  res.writeHead(status, headers)
  if (req.method === 'HEAD' || end < start) return res.end()
  createReadStream(path, { start, end }).on('error', () => res.destroy()).pipe(res)
}

// page is one HTML file, or a folder with an index.html.
export async function servePage(req, res, page) {
  if (!['GET', 'HEAD'].includes(req.method)) return sendText(res, 405, 'Not allowed')
  let path
  try { path = decodeURIComponent(req.url.split('?')[0]) } catch { return sendText(res, 400, 'Bad address') }
  const info = await stat(page).catch(() => null)
  if (!info) return sendText(res, 404, `The file ${page} does not exist.`)
  if (info.isFile()) return path === '/' ? sendFile(req, res, page) : sendText(res, 404, 'Not found')
  if (path.includes('\0') || path.split(/[\\/]/).some(part => part.startsWith('.'))) return sendText(res, 404, 'Not found')

  const root = await realpath(page)
  // Checked again on the real path, because links and Windows short names can hide where a file is.
  const inside = async file => {
    const real = await realpath(file).catch(() => null)
    return real === root || (real?.startsWith(root + sep) && !relative(root, real).split(sep).some(part => part.startsWith('.'))) ? real : null
  }
  let file = await inside(join(root, path))
  if (file && (await stat(file)).isDirectory()) {
    if (!path.endsWith('/')) return res.writeHead(302, { location: './' + encodeURIComponent(path.split('/').pop()) + '/' }).end()
    file = await inside(join(file, 'index.html'))
  }
  // Built single-page apps handle their own routes.
  if (!file && !extname(path)) file = await inside(join(root, 'index.html'))
  return file ? sendFile(req, res, file) : sendText(res, 404, 'Not found')
}
