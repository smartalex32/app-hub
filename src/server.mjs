import http from 'node:http'
import { readFileSync, writeFileSync, mkdirSync, watchFile, unwatchFile } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { App } from './app.mjs'
import { findIcon } from './icon.mjs'
import { loadConfig, look } from './config.mjs'
import { sendFile, sendText, servePage } from './files.mjs'
import { family, killTree, processStart } from './platform.mjs'
import { proxy, proxyUpgrade } from './proxy.mjs'
import { report } from './report.mjs'
import { biggest, systemStatus } from './system.mjs'
import { findVersion } from './version.mjs'

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), '../public')
const HTML = 'text/html; charset=utf-8'

// Blocks other websites from reaching the hub by pointing their own domain at this computer.
const allowedHost = req => {
  const name = (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase()
  return ['localhost', '127.0.0.1'].includes(name) || name.endsWith('.ts.net')
}
// Browsers never let another website add this header without permission.
const fromOurPage = req => req.method === 'POST' && req.headers['x-app-hub'] === '1'

const isNavigation = req => req.method === 'GET' &&
  (req.headers['sec-fetch-mode'] ? req.headers['sec-fetch-mode'] === 'navigate' : (req.headers.accept ?? '').includes('text/html'))

const sendJson = (res, status, data) => sendText(res, status, JSON.stringify(data), 'application/json')

const listen = (server, port) => new Promise((done, fail) => {
  server.once('error', fail)
  server.listen(port, '127.0.0.1', () => { server.off('error', fail); done() })
})
const close = server => new Promise(done => { server.close(done); server.closeAllConnections() })

// If the hub was killed outright, its apps are still running.
export async function stopLeftovers(statePath) {
  let leftovers = {}
  try { leftovers = JSON.parse(readFileSync(statePath, 'utf8')) } catch {}
  await Promise.all(Object.values(leftovers).flat().map(async ({ pid, started }) => started && await processStart(pid) === started ? killTree(pid) : null))
}

// sync(ports) gives the hub and these app ports an address on Tailscale. It returns the ports it could not use, with the reason.
export async function createHub({ configPath, statePath, port, sync, startTimeout, tickMs = 30_000 }) {
  const apps = new Map() // id -> { app, key, server, problem }
  const pids = {}
  let config = {}, configError = null, addressError = null, synced = false, work = Promise.resolve()

  const savePids = () => { mkdirSync(dirname(statePath), { recursive: true }); writeFileSync(statePath, JSON.stringify(pids)) }
  // Called when an app's process starts, again when the app answers, and without a pid when it ends.
  const latest = {}
  const onProcess = async (id, pid) => {
    const call = latest[id] = {}
    if (!pid) { delete pids[id]; return savePids() }
    const list = await family(pid)
    if (latest[id] === call && list.length) { pids[id] = list; savePids() }
  }
  await stopLeftovers(statePath)

  function handleApp(entry) {
    const { app } = entry
    const server = http.createServer(async (req, res) => {
      if (!allowedHost(req)) return sendText(res, 421, 'Unknown address')
      if (req.url === '/__hub/status') {
        const crashed = app.state === 'crashed'
        return sendJson(res, 200, { name: app.config.name, state: app.state, error: app.error, log: crashed ? app.log.slice(-4000) : '', report: crashed ? report(app, app.error, await versionOf(entry)) : null })
      }
      if (req.url === '/__hub/font.woff2') return sendFile(req, res, join(PUBLIC, 'chakra-petch-600.woff2'))
      if (req.url === '/__hub/start') {
        if (!fromOurPage(req)) return sendText(res, 403, 'Not allowed')
        app.start().catch(() => {})
        return sendText(res, 202, '')
      }
      if (app.config.page) return servePage(req, res, app.config.page)

      res.on('close', app.use())
      if (app.state !== 'running') {
        if (isNavigation(req)) {
          if (app.state !== 'crashed') app.start().catch(() => {})
          return sendText(res, 503, readFileSync(join(PUBLIC, 'wait.html')), HTML)
        }
        if (app.state === 'crashed' || app.stoppedByUser) return sendText(res, 503, 'This app is not running. Open it from the hub.')
        try { await app.start() } catch (error) { return sendText(res, 503, error.message) }
      }
      if (app.target) proxy(req, res, app.target)
      else sendText(res, 503, 'This app just stopped.')
    })
    server.on('upgrade', (req, socket, head) => {
      if (!allowedHost(req) || !app.target) return socket.destroy()
      socket.on('close', app.use())
      proxyUpgrade(req, socket, head, app.target)
    })
    return server
  }

  async function openPort(entry) {
    entry.server = handleApp(entry)
    try { await listen(entry.server, entry.app.config.port); entry.problem = null } catch (error) {
      entry.server = null
      entry.problem = `Port ${entry.app.config.port} is not available (${error.code}).`
    }
  }

  async function removeApp(id) {
    const entry = apps.get(id)
    apps.delete(id)
    entry.app.retired = true
    await Promise.all([entry.server && close(entry.server), entry.app.stop()])
  }

  async function syncAddresses() {
    if (!sync || !config.tailscale) {
      for (const entry of apps.values()) entry.addressProblem = null
      addressError = null; synced = true
      return
    }
    try {
      const conflicts = await sync([...apps.values()].map(entry => entry.app.config.port))
      for (const entry of apps.values()) entry.addressProblem = conflicts.get(entry.app.config.port) ?? null
      addressError = conflicts.get(443) ?? null
      synced = !conflicts.size
    } catch (error) {
      addressError = `Tailscale is not ready, so other devices may not reach the hub. ${error.message.split('\n')[0]}`
      synced = false
    }
  }

  async function reload() {
    try { config = loadConfig(configPath); configError = null } catch (error) { configError = `apps.json was not loaded. ${error.message}`; return }
    const list = config.apps
    // Only these need a fresh start. A new name or note must not stop a running app.
    const wanted = new Map(list.map(({ id, port, page, dir, run, alwaysOn }) => [id, JSON.stringify([port, page, dir, run, alwaysOn])]))
    await Promise.all([...apps].filter(([id, entry]) => wanted.get(id) !== entry.key).map(([id]) => removeApp(id)))
    const old = new Map(apps)
    apps.clear()
    for (const config of list) {
      let entry = old.get(config.id)
      if (!entry) {
        entry = { app: new App(config, { startTimeout, onProcess }), key: wanted.get(config.id) }
        await openPort(entry)
        if (config.alwaysOn) entry.app.start().catch(() => {})
      }
      entry.app.config = config
      entry.iconAt = 0
      apps.set(config.id, entry)
    }
    await syncAddresses()
  }

  async function tick() {
    for (const entry of apps.values()) { entry.app.sleepIfIdle(); if (!entry.server) await openPort(entry) }
    if (!synced) await syncAddresses()
  }
  // One at a time, so a config change and the timer never overlap.
  const queue = job => (work = work.then(job).catch(error => console.error(error)))

  // Looked up again now and then, because projects gain icons as they are built.
  const iconOf = entry => {
    if (!(Date.now() - entry.iconAt < 15_000)) { entry.icon = findIcon(entry.app.config); entry.iconAt = Date.now() }
    return entry.icon
  }

  // Waits for Git only when the last answer is old, so the page is right when it opens and quick after that. A huge project must not hold it up.
  const versionOf = entry => {
    const age = Date.now() - (entry.versionAt ?? 0)
    if (age < 5000) return entry.version
    entry.looking ??= findVersion(entry.app.config).then(version => { Object.assign(entry, { version, versionAt: Date.now(), looking: null }); return version })
    return age < 20_000 ? entry.version : Promise.race([entry.looking, sleep(1500).then(() => entry.version)])
  }

  const view = async entry => {
    const { app, problem, addressProblem } = entry
    const { id, name, note, port, alwaysOn, idleMinutes, page, dir, run } = app.config
    const version = await versionOf(entry), file = page && look(page)
    const built = file?.isDirectory() ? look(join(page, 'index.html')) : file
    const error = problem ?? addressProblem ?? app.error ?? (page && !file ? `The file ${page} does not exist.` : null)
    // since: when what you see was made. The start of a server, or the last change of a page.
    return { id, name, note, port, icon: !!iconOf(entry), alwaysOn, idleMinutes, page, dir, run, state: app.state, error, version, since: page ? built?.mtimeMs : app.state === 'running' ? app.startedAt : null, report: error && report(app, error, version) }
  }

  const home = http.createServer(async (req, res) => {
    if (!allowedHost(req)) return sendText(res, 421, 'Unknown address')
    const path = req.url.split('?')[0]
    const [, area, id, action] = /^\/(api\/apps|icons)\/([a-z0-9-]+)(?:\/([a-z]+))?$/.exec(path) ?? []
    const entry = id && apps.get(id)
    if (path === '/api/apps') return sendJson(res, 200, { apps: await Promise.all([...apps.values()].map(view)), problems: [configError, addressError].filter(Boolean), system: await systemStatus() })
    if (path === '/api/usage/cpu' || path === '/api/usage/memory') {
      const running = new Map([...apps.values()].filter(({ app }) => app.child).map(({ app }) => [app.child.pid, app.config.name]))
      try { return sendJson(res, 200, await biggest(path.slice(11), running)) } catch (error) { console.error(error); return sendText(res, 500, 'Could not read the running programs') }
    }
    if (entry && area === 'icons' && iconOf(entry)) {
      const icon = iconOf(entry)
      // Icons come from the projects, so never let one run as a page on the hub's address.
      res.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox")
      return icon.path ? sendFile(req, res, icon.path) : sendText(res, 200, icon.data, icon.type)
    }
    if (entry && action === 'log') return sendText(res, 200, entry.app.log)
    if (entry && ['start', 'stop', 'restart'].includes(action)) {
      if (!fromOurPage(req)) return sendText(res, 403, 'Not allowed')
      if (action !== 'start') await entry.app.stop({ byUser: true })
      if (action !== 'stop') entry.app.start().catch(() => {})
      return sendJson(res, 200, await view(entry))
    }
    return servePage(req, res, PUBLIC)
  })

  await listen(home, port)
  await queue(reload)
  watchFile(configPath, { interval: 1000 }, () => queue(reload))
  const timer = setInterval(() => queue(tick), tickMs)

  return {
    apps, reload: () => queue(reload), tick: () => queue(tick),
    async close() {
      clearInterval(timer)
      unwatchFile(configPath)
      await work
      await Promise.all([close(home), ...[...apps.keys()].map(removeApp)])
    },
  }
}
