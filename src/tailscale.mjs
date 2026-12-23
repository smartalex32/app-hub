import { FIRST_PORT, LAST_PORT } from './config.mjs'
import { findProgram, run } from './platform.mjs'

const USUAL = ['/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale', 'C:\\Program Files\\Tailscale\\tailscale.exe']

async function tailscale(...args) {
  const program = findProgram('tailscale', USUAL)
  if (!program) throw new Error('Tailscale is not installed. Get it from https://tailscale.com/download')
  try { return await run(program, args) } catch (error) {
    const said = `${error.stdout ?? ''}\n${error.stderr ?? ''}`, link = /https:\/\/login\.tailscale\.com\/\S+/.exec(said)?.[0]
    if (link) throw new Error(`Tailscale needs your approval first. Open ${link}`)
    if (/access denied|operator/i.test(said)) throw new Error('Tailscale did not allow this. On Linux run once: sudo tailscale set --operator=$USER')
    throw new Error(said.trim().split('\n')[0] || error.message.split('\n')[0])
  }
}

const local = port => `http://127.0.0.1:${port}`

// status is `tailscale serve status --json`. wanted maps an outside port to a local port.
export function plan(status, wanted, hubPort) {
  const current = new Map(Object.entries(status.Web ?? {}).map(([host, web]) => [+host.split(':').pop(), web.Handlers ?? {}]))
  for (const port of Object.keys(status.TCP ?? {})) if (!current.has(+port)) current.set(+port, {})
  const add = [], conflicts = new Map(), remove = []
  for (const [outside, inside] of wanted) {
    const now = current.get(outside)
    if (!now) add.push([outside, inside])
    else if (now['/']?.Proxy !== local(inside)) conflicts.set(outside, `Address port ${outside} is already used by something else in Tailscale.`)
  }
  // Only ever remove addresses this hub made: the main one, and app ports that point at themselves.
  for (const [port, handlers] of current) {
    const ours = port === 443 ? hubPort : port >= FIRST_PORT && port <= LAST_PORT ? port : null
    if (ours && !wanted.has(port) && handlers['/']?.Proxy === local(ours)) remove.push(port)
  }
  return { add, conflicts, remove }
}

// apps is the list of app ports. Without it, every address the hub made is removed.
export async function syncTailscale(hubPort, apps) {
  const wanted = new Map(apps ? [[443, hubPort], ...apps.map(port => [port, port])] : [])
  const { add, conflicts, remove } = plan(JSON.parse(await tailscale('serve', 'status', '--json') || '{}'), wanted, hubPort)
  for (const port of remove) await tailscale('serve', `--https=${port}`, 'off')
  for (const [outside, inside] of add) await tailscale('serve', '--bg', '--yes', `--https=${outside}`, local(inside))
  return conflicts
}

export async function tailnetName() {
  const { BackendState, Self } = JSON.parse(await tailscale('status', '--json'))
  if (BackendState !== 'Running' || !Self?.DNSName) throw new Error('Tailscale is not connected. Open it and sign in.')
  return Self.DNSName.replace(/\.$/, '')
}
