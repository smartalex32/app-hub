import { existsSync, readFileSync, writeFileSync, renameSync, statSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { homedir } from 'node:os'

const HUB_PORT = 9000
export const FIRST_PORT = 9001
export const LAST_PORT = 9199

const FIELDS = ['id', 'name', 'note', 'port', 'icon', 'page', 'dir', 'run', 'alwaysOn', 'idleMinutes', 'partOf', 'list', 'url']

export const slug = name => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

const isWeb = url => { try { return /^https?:$/.test(new URL(url).protocol) } catch { return false } }
// Only a link: a site that runs somewhere else, with nothing on this computer.
const onlyLink = app => app.url && ['port', 'page', 'dir', 'run'].every(key => app[key] == null)

// Relative paths in the config are relative to the config file.
const expand = (path, base) => resolve(base, path.replace(/^~(?=[\\/]|$)/, () => homedir()))

// Returns { port, tailscale, apps }.
export function parseConfig(text, base) {
  const { apps, port = HUB_PORT, tailscale = false, ...rest } = JSON.parse(text)
  if (!Array.isArray(apps)) throw new Error('"apps" must be a list')
  if (Object.keys(rest).length) throw new Error(`"${Object.keys(rest)[0]}" is not a known setting`)
  if (typeof tailscale !== 'boolean') throw new Error('"tailscale" must be true or false')
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || (port >= FIRST_PORT && port <= LAST_PORT)) throw new Error(`"port" must be 1024 to 65535, but not ${FIRST_PORT} to ${LAST_PORT}, which are for apps`)
  const ids = new Set(), ports = new Set()
  const partOf = new Map(apps.map(raw => [raw?.id, raw?.partOf]))
  return { port, tailscale, apps: apps.map(raw => {
    const who = raw?.name || raw?.id || 'An app'
    const fail = message => { throw new Error(`${who}: ${message}`) }
    const unknown = Object.keys(raw).find(key => !FIELDS.includes(key))
    if (unknown) fail(`"${unknown}" is not a known setting`)
    if (typeof raw.name !== 'string' || !raw.name.trim()) fail('needs a name')
    if (typeof raw.id !== 'string' || !raw.id || raw.id !== slug(raw.id)) fail('id must be lowercase letters, numbers and dashes')
    if (ids.has(raw.id)) fail(`id "${raw.id}" is used twice`)
    if (raw.list) {
      if (['port', 'page', 'dir', 'run', 'alwaysOn', 'idleMinutes', 'url'].some(key => raw[key] != null)) fail('is a list, so it can only have a name, note, icon and "partOf"')
    } else if (onlyLink(raw)) {
      if (raw.alwaysOn || raw.idleMinutes) fail('is only a link, so it cannot have "alwaysOn" or "idleMinutes"')
    } else if (!Number.isInteger(raw.port) || raw.port < FIRST_PORT || raw.port > LAST_PORT) fail(`port must be ${FIRST_PORT} to ${LAST_PORT}`)
    if (raw.port && ports.has(raw.port)) fail(`port ${raw.port} is used twice`)
    if (raw.url != null && !isWeb(raw.url)) fail('"url" must be a full address, such as https://example.com')
    if (!raw.list && !onlyLink(raw) && !raw.page === !raw.run) fail('needs either "page", or "dir" and "run"')
    if (raw.run && !raw.dir) fail('needs "dir", the folder to run in')
    if (raw.idleMinutes != null && !(raw.idleMinutes > 0)) fail('idleMinutes must be above 0')
    if (raw.partOf && !partOf.has(raw.partOf)) fail(`"partOf" is "${raw.partOf}", and no app or list has that id`)
    for (let up = raw.partOf, steps = 0; up; up = partOf.get(up)) if (up === raw.id || ++steps > apps.length) fail('cannot be part of itself')
    ids.add(raw.id); ports.add(raw.port)
    const app = { idleMinutes: 30, alwaysOn: false, note: '', ...raw }
    for (const key of ['page', 'dir', 'icon']) if (app[key]) app[key] = expand(app[key], base)
    return app
  }) }
}

// Null when it is missing or this user may not look.
export const look = path => { try { return statSync(path) } catch { return null } }
// The folder an app's files are in.
export const folderOf = ({ dir, page }) => dir ?? (!page ? null : look(page)?.isDirectory() ? page : dirname(page))

export const loadConfig = path => parseConfig(readFileSync(path, 'utf8'), dirname(path))

export function createConfig(path) { if (!existsSync(path)) writeFileSync(path, '{\n  "apps": []\n}\n') }

// Used by the command line tool. Checks the result before saving it.
export function editConfig(path, change) {
  const config = JSON.parse(readFileSync(path, 'utf8'))
  change(config)
  const text = JSON.stringify(config, null, 2) + '\n'
  parseConfig(text, dirname(path))
  writeFileSync(path + '.tmp', text)
  renameSync(path + '.tmp', path)
}
