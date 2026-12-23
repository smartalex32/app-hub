import { readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'

const IMAGE = /\.(svg|png|ico|webp|jpe?g|gif)$/i
// Where common tools keep their page and icons, relative to the project folder.
const FOLDERS = ['', 'public', 'static', 'app', 'src/app', 'src', 'client', 'client/public', 'web', 'web/public', 'apps/web', 'apps/web/public', 'assets/images', 'assets/brand', 'src-tauri/icons']
const NAMES = ['apple-touch-icon.png', 'apple-icon.png', 'icon.svg', 'icon-512.png', 'icon-512x512.png', 'icon.png', 'favicon.svg', 'logo.svg', 'favicon.png', 'favicon-32x32.png', 'favicon.ico', 'icon.ico']

const read = path => { try { return readFileSync(path, 'utf8') } catch { return '' } }
const attribute = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)?.slice(1).find(Boolean)

// Sizes: prefer the home screen icon, then drawings, then the biggest picture.
const score = (href, rel, sizes) => rel.includes('apple') ? 1000 : /svg/i.test(href.slice(0, 40)) || /\.svg/i.test(href) ? 900 : Math.min(800, parseInt(sizes) || (/\.ico/i.test(href) ? 16 : 100))

function declared(html) {
  const found = []
  for (const [tag] of html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<link\b[^>]*>/gi)) {
    const rel = (attribute(tag, 'rel') ?? '').toLowerCase(), href = attribute(tag, 'href')
    if (href && /(^|\s)(icon|apple-touch-icon(-precomposed)?)(\s|$)/.test(rel)) found.push({ href, score: score(href, rel, attribute(tag, 'sizes')) })
  }
  return found.sort((a, b) => b.score - a.score).map(icon => icon.href)
}

function fromData(href) {
  const [, type, base64, body] = /^data:(image\/[a-z.+-]+)[^,]*?(;base64)?,([\s\S]+)$/i.exec(href) ?? []
  if (!body) return null
  try { return { type, data: Buffer.from(base64 ? body : decodeURIComponent(body), base64 ? 'base64' : 'utf8') } } catch { return null }
}

// The app's own icon: what its page declares, else a file with a usual name.
// Returns { path } or { type, data }, or null. Never reads outside the project.
export function findIcon({ icon, page, dir }) {
  if (icon) return { path: icon }
  let root = dir ?? page, html = null
  try { if (statSync(root).isFile()) { html = root; root = dirname(root) } root = realpathSync(root) } catch { return null }
  const usable = path => {
    if (!IMAGE.test(path)) return null
    try { const real = realpathSync(path); return real.startsWith(root + sep) && statSync(real).size ? { path: real } : null } catch { return null }
  }
  const fromPage = folder => {
    const base = join(root, folder)
    for (const href of declared(read(html ?? join(base, 'index.html')))) {
      if (href.startsWith('data:')) { const inline = fromData(href); if (inline) return inline; continue }
      // vite.svg is the logo every new Vite project starts with.
      if (/^(https?:)?\/\//.test(href) || /(^|\/)vite\.svg$/.test(href)) continue
      let name
      try { name = decodeURIComponent(href.split(/[?#]/)[0]) } catch { continue }
      const icon = usable(join(base, name)) ?? usable(join(base, 'public', name))
      if (icon) return icon
    }
    return null
  }
  if (html) return fromPage('')
  for (const folder of FOLDERS) { const icon = fromPage(folder); if (icon) return icon }
  for (const folder of FOLDERS) for (const name of NAMES) { const icon = usable(join(root, folder, name)); if (icon) return icon }
  return fromPage('dist')
}
