#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import net from 'node:net'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createConfig, editConfig, loadConfig, slug, FIRST_PORT } from './config.mjs'
import { WINDOWS, run } from './platform.mjs'
import { createHub, stopLeftovers } from './server.mjs'
import { service } from './service.mjs'
import { syncTailscale, tailnetName } from './tailscale.mjs'

const MAIN = fileURLToPath(import.meta.url), ROOT = join(dirname(MAIN), '..')
const CONFIG = join(ROOT, 'apps.json'), STATE = join(ROOT, '.state'), PIDS = join(STATE, 'pids.json')
const HUB = WINDOWS ? '.\\hub.cmd' : './hub'

const HELP = `App Hub

  hub setup                                 set everything up, or apply an update. Safe to repeat
      optional: --tailscale | --no-tailscale  --port NUMBER  --no-service
  hub update                                get the newest version and restart the hub
  hub doctor                                check the setup and say how to fix it
  hub list                                  apps, state and address
  hub add --name NAME --page PATH           add an HTML file or a built folder
  hub add --name NAME --dir PATH --run CMD  add an app with a server. CMD must use {port}, or the app must read PORT
      optional: --note TEXT  --icon IMAGE  --always-on  --idle MINUTES
                --url ADDRESS               where the finished app is online. Adds a "Live site" button
                --part-of ID                show it inside another app or a list
  hub add --name NAME --url ADDRESS         add a link to a site that only runs online
  hub add --name NAME --list                add a card that only holds other apps. Put them in with --part-of
  hub preview ID [FOLDER or BRANCH]         open a Git worktree of an app at its own address, or list them
  hub edit ID [the same options as add]     change an app and keep its address. "" clears an option
      also: --no-always-on
  hub remove ID
  hub log ID
  hub start|stop|restart ID
  hub tailscale on|off                      open the hub from your other devices, or stop that
  hub install | uninstall                   run at login and restart after a crash, or stop that
`

const [command, ...rest] = process.argv.slice(2)
const settings = () => { createConfig(CONFIG); return loadConfig(CONFIG) }
const options = (types, args = rest) => parseArgs({ args, options: Object.fromEntries(Object.entries(types).map(([name, type]) => [name, { type }])) }).values

const api = async (path, method = 'GET') => {
  const reply = await fetch(`http://127.0.0.1:${settings().port}/api/apps${path}`, { method, headers: { 'x-app-hub': '1' } })
    .catch(() => { throw new Error(`The hub is not running. Start it with: ${HUB} setup`) })
  if (!reply.ok) throw new Error(await reply.text())
  return reply
}
const count = apps => { const n = apps.filter(app => !app.list).length; return `${n} ${n === 1 ? 'app' : 'apps'}` }
const APP_OPTIONS = { name: 'string', note: 'string', page: 'string', dir: 'string', run: 'string', icon: 'string', 'always-on': 'boolean', idle: 'string', 'part-of': 'string', url: 'string' }
// Turns the options of add and edit into settings for apps.json.
function appSettings(v) {
  for (const key of ['page', 'dir', 'icon']) if (v[key]) { v[key] = resolve(v[key]); if (!existsSync(v[key])) throw new Error(`${v[key]} does not exist`) }
  if (v.idle && !(v.idle > 0)) throw new Error('--idle must be a number of minutes above 0')
  if (v.run && !/\{port\}|\$\{?PORT\b|%PORT%/.test(v.run)) console.warn('Note: the command does not mention {port}, so the app itself must read the PORT variable.')
  return { name: v.name, note: v.note, icon: v.icon, page: v.page, dir: v.dir, run: v.run, alwaysOn: v['always-on'], idleMinutes: v.idle && Number(v.idle), partOf: v['part-of'], url: v.url }
}
const needId = (apps = settings().apps) => {
  if (!apps.some(app => app.id === rest[0])) throw new Error(`No app with the id "${rest[0] ?? ''}". See: ${HUB} list`)
  return rest[0]
}

// Also knows the previews, which are not in apps.json.
const needRunnable = async () => needId((await (await api('')).json()).apps)

const nextPort = apps => { let port = FIRST_PORT; while (apps.some(app => app.port === port)) port++; return port }

// Gives a function that turns a port into the address to open.
async function addresses() {
  const { port: main, tailscale } = settings()
  const host = tailscale ? await tailnetName().catch(() => null) : null
  return (port = main) => host ? `https://${host}${port === main ? '' : `:${port}`}/` : `http://localhost:${port}/`
}

// What is on the hub's port: 'hub', 'other' or null.
async function whoAnswers(port) {
  const taken = await new Promise(done => { const socket = net.connect({ host: '127.0.0.1', port, timeout: 1000 }); for (const [event, answer] of [['connect', true], ['error', false], ['timeout', false]]) socket.once(event, () => { socket.destroy(); done(answer) }) })
  if (!taken) return null
  try { return Array.isArray((await (await fetch(`http://127.0.0.1:${port}/api/apps`, { signal: AbortSignal.timeout(15_000) })).json()).apps) ? 'hub' : 'other' } catch { return 'other' }
}

async function install() {
  const { port } = settings(), own = service(STATE), who = await whoAnswers(port)
  if (who === 'other') throw new Error(`Another program uses port ${port}. Pick a different one with: ${HUB} setup --port 9500`)
  if (who === 'hub' && !existsSync(own.file)) throw new Error(`An App Hub is already running on port ${port}, but not as this service. Stop it first, or use another port with: ${HUB} setup --port 9500`)
  const advice = await own.install(MAIN)
  // The old one may have ended without stopping its apps. The new one takes care of them.
  for (const end = Date.now() + 30_000; Date.now() < end; await sleep(300)) if (await whoAnswers(port) === 'hub') {
    console.log(`Installed. The hub starts at login and restarts after a crash. Log: ${own.log}`)
    if (advice) console.log(advice)
    return
  }
  throw new Error(`The hub was installed but does not answer on port ${port}. Look in its log: ${own.log}`)
}

async function tailscaleOn() {
  const { port, apps } = settings()
  await tailnetName()
  const conflicts = await syncTailscale(port, apps.map(app => app.port).filter(Boolean))
  editConfig(CONFIG, config => { config.tailscale = true })
  for (const problem of conflicts.values()) console.log(`Problem: ${problem}`)
}
async function tailscaleOff() {
  const { port } = settings()
  editConfig(CONFIG, config => { config.tailscale = false })
  await syncTailscale(port)
}

const commands = {
  async serve() {
    const { port } = settings()
    const hub = await createHub({ configPath: CONFIG, statePath: PIDS, port, sync: ports => syncTailscale(port, ports) })
      .catch(error => { throw error.code === 'EADDRINUSE' ? new Error(`Port ${port} is already in use.`) : error })
    console.log(`${new Date().toISOString()} hub ready on http://localhost:${port}/`)
    let closing = false
    for (const name of ['SIGINT', 'SIGTERM']) process.on(name, async () => { if (!closing) { closing = true; await hub.close(); process.exit(0) } })
  },

  async setup() {
    const v = options({ tailscale: 'boolean', 'no-tailscale': 'boolean', port: 'string', 'no-service': 'boolean' })
    if (v.tailscale && v['no-tailscale']) throw new Error('Use only one of --tailscale and --no-tailscale')
    const before = settings()
    if (v.port && +v.port !== before.port) {
      if (before.tailscale) await syncTailscale(before.port)
      editConfig(CONFIG, config => { config.port = +v.port })
    }
    let share = v.tailscale || (before.tailscale && !v['no-tailscale'])
    if (!share && !v['no-tailscale'] && process.stdin.isTTY && await tailnetName().catch(() => null)) {
      const ask = createInterface({ input: process.stdin, output: process.stdout })
      share = /^y/i.test(await ask.question('Open the hub from your phone and other devices with Tailscale too? [y/N] '))
      ask.close()
    }
    if (!v['no-service']) await install()
    if (share) try { await tailscaleOn() } catch (error) {
      console.error(`\nThe hub works on this computer, but not on your other devices yet. ${error.message}\nThen run: ${HUB} tailscale on`)
      process.exitCode = 1
    } else if (before.tailscale) await tailscaleOff()
    console.log(v['no-service'] ? '\nReady. Start the hub with: npm start' : `\nOpen your hub: ${(await addresses())()}`)
    if (!settings().apps.length) console.log(`Add an app:    ${HUB} add --name "My Page" --page path/to/page`)
  },

  async update() {
    if (!existsSync(join(ROOT, '.git'))) throw new Error('This copy was not made with "git clone", so it cannot update itself.')
    const git = (...args) => run('git', ['-C', ROOT, ...args])
    const before = (await git('rev-parse', 'HEAD')).trim()
    if (spawnSync('git', ['-C', ROOT, 'pull', '--ff-only', '--quiet'], { stdio: 'inherit' }).status !== 0) throw new Error('The update was not loaded, and nothing changed. The reason is above.')
    const news = (await git('log', '--no-show-signature', '--format=- %s', `${before}..HEAD`)).trim()
    if (!news) return console.log(`You already have the newest version. If the hub still runs an older one: ${HUB} setup`)
    console.log(`New:\n${news}\n`)
    // The new setup script does the rest, because this program is still the old version. It keeps what was chosen before.
    const args = [...settings().tailscale ? [] : ['--no-tailscale'], ...existsSync(service(STATE).file) ? [] : ['--no-service']]
    const { status } = WINDOWS ? spawnSync('cmd.exe', ['/d', '/c', '.\\setup.cmd', ...args], { cwd: ROOT, stdio: 'inherit' }) : spawnSync('/bin/sh', ['setup.sh', ...args], { cwd: ROOT, stdio: 'inherit' })
    if (status !== 0) throw new Error('The new version is loaded, but setting it up failed. The reason is above. Then run the setup script again.')
    if (args.includes('--no-service')) console.log('If the hub is running, restart it to use the new version.')
  },

  async doctor() {
    let bad = false
    const say = (mark, text) => { if (mark === 'fix') bad = true; console.log(`${mark.padEnd(5)}${text}`) }
    say('ok', `Node ${process.versions.node}`)
    let config
    try { config = settings(); say('ok', `apps.json, ${count(config.apps)}`) } catch (error) { say('fix', `apps.json: ${error.message}`) }
    const own = service(STATE)
    if (existsSync(own.file)) say('ok', `Starts at login. Log: ${own.log}`)
    else say('note', `Does not start at login. To change that: ${HUB} install`)
    if (config) {
      const who = await whoAnswers(config.port)
      if (who === 'hub') {
        say('ok', `The hub answers on http://localhost:${config.port}/`)
        const { apps, problems } = await (await api('')).json()
        for (const problem of problems) say('fix', problem)
        for (const app of apps) if (app.error) say('fix', `${app.name}: ${app.error}`)
      } else say('fix', who ? `Another program uses port ${config.port}. Pick a different one with: ${HUB} setup --port 9500` : `The hub is not running. Start it with: ${HUB} setup`)
      if (!config.tailscale) say('note', `Only this computer can open the hub. To add your other devices: ${HUB} tailscale on`)
      else try { await tailnetName(); say('ok', `Your other devices can open ${(await addresses())()}`) } catch (error) { say('fix', error.message) }
    }
    if (bad) process.exitCode = 1
  },

  async list() {
    const { apps, problems } = await (await api('')).json(), address = await addresses()
    console.log(`${'hub'.padEnd(24)} ${'running'.padEnd(9)} ${address()}`)
    const show = (app, indent = '') => {
      console.log(`${`${indent}${app.id}`.padEnd(24)} ${(app.list ? 'list' : app.port ? app.state : 'link').padEnd(9)} ${[app.port && address(app.port), app.url].filter(Boolean).join('  live: ')}${app.worktree ? `  ${app.name}` : ''}${app.error ? `  ${app.error}` : ''}`)
      for (const part of apps.filter(other => other.partOf === app.id)) show(part, `${indent}  `)
    }
    for (const app of apps) if (!app.partOf) show(app)
    for (const problem of problems) console.log(`Problem: ${problem}`)
  },

  async add() {
    const v = options({ ...APP_OPTIONS, list: 'boolean' })
    if (!v.name) throw new Error(HELP)
    const { name, ...more } = appSettings(v)
    settings()
    const link = v.url && !v.page && !v.dir && !v.run
    let port
    editConfig(CONFIG, ({ apps }) => {
      if (!v.list && !link) port = nextPort(apps)
      apps.push({ id: slug(name), name, port, ...more, list: v.list })
    })
    if (v.list) return console.log(`Added the list "${slug(name)}". Put an app in it with: ${HUB} edit ID --part-of ${slug(name)}`)
    console.log(`Added "${slug(name)}". It appears on the hub within a few seconds: ${link ? v.url : (await addresses())(port)}`)
  },

  async edit() {
    const id = needId(), v = options({ ...APP_OPTIONS, 'no-always-on': 'boolean' }, rest.slice(1))
    if (!Object.keys(v).length) throw new Error(`Say what to change, for example: ${HUB} edit ${id} --note "What it is"`)
    const changes = appSettings(v)
    let port, isNew
    editConfig(CONFIG, ({ apps }) => {
      const app = apps.find(app => app.id === id)
      // A page and a server exclude each other, so choosing one ends the other.
      if (v.page && !v.dir && !v.run) { delete app.dir; delete app.run }
      if (v.run && !v.page) delete app.page
      if (v['no-always-on']) delete app.alwaysOn
      for (const [key, value] of Object.entries(changes)) if (value === '') delete app[key]; else if (value !== undefined) app[key] = value
      if (app.page && app.dir) throw new Error(`${app.name}: needs either "page", or "dir" and "run"`)
      isNew = !app.port
      // A link that now runs here too.
      if (isNew && (app.page || app.run)) app.port = nextPort(apps)
      port = app.port
    })
    console.log(`Changed "${id}".${port ? ` Its address is ${isNew ? 'now' : 'still'} ${(await addresses())(port)}` : ''}`)
  },

  async remove() {
    const id = needId(), parts = settings().apps.filter(app => app.partOf === id).map(app => app.id)
    if (parts.length) throw new Error(`Remove what is inside it first, or give that its own card with: ${HUB} edit ID --part-of ""\nThey are: ${parts.join(', ')}`)
    editConfig(CONFIG, ({ apps }) => apps.splice(apps.findIndex(app => app.id === id), 1))
    console.log(`Removed "${id}" from the hub. Its project files were not touched.`)
  },

  async preview() {
    const id = needId(), what = rest[1], list = await (await api(`/${id}/worktrees`)).json(), name = item => item.version?.branch ?? '?'
    if (!what) return console.log(list.length ? list.map(item => `${name(item).padEnd(40)} ${item.folder}`).join('\n') : `Git knows no other worktrees of "${id}".`)
    const holds = item => { const path = relative(realpathSync.native(item.folder), realpathSync.native(resolve(what))); return !path.startsWith('..') && !isAbsolute(path) }
    // One worktree can be inside another, so the longest path is the right one.
    const found = list.find(item => name(item) === what) ?? (existsSync(what) ? list.filter(holds).sort((a, b) => b.folder.length - a.folder.length)[0] : null)
    if (!found) throw new Error(`"${what}" is not a worktree of "${id}". See: ${HUB} preview ${id}`)
    const preview = await (await api(`/${id}/preview?folder=${encodeURIComponent(found.folder)}`, 'POST')).json()
    console.log(`${name(found)}: ${(await addresses())(preview.port)}\nIts id is ${preview.id}. It leaves the hub when the worktree is removed.`)
  },

  async log() { process.stdout.write(await (await api(`/${await needRunnable()}/log`)).text()) },
  async start() { await api(`/${await needRunnable()}/start`, 'POST') },
  async stop() { await api(`/${await needRunnable()}/stop`, 'POST') },
  async restart() { await api(`/${await needRunnable()}/restart`, 'POST') },

  async tailscale() {
    if (rest[0] === 'on') { await tailscaleOn(); console.log(`On. Open your hub: ${(await addresses())()}`) }
    else if (rest[0] === 'off') { await tailscaleOff(); console.log('Off. Only this computer can open the hub now.') }
    else throw new Error(`Use: ${HUB} tailscale on, or off`)
  },

  install,
  async uninstall() {
    await service(STATE).uninstall()
    await stopLeftovers(PIDS)
    if (settings().tailscale) await tailscaleOff().catch(error => console.log(`The Tailscale addresses are still set. ${error.message}`))
    console.log(`Uninstalled. Your list of apps is still in ${CONFIG}. You can delete this folder now.`)
  },

  // Used by the Windows sign-in entry.
  async 'keep-alive'() { await service(STATE).keepAlive(MAIN) },
}

try {
  if (!Object.hasOwn(commands, command ?? '')) {
    console.log(HELP)
    if (command && !['help', '--help', '-h'].includes(command)) process.exitCode = 1
  } else await commands[command]()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
  if (command === 'serve') process.exit()
}
