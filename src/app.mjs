import { stripVTControlCharacters } from 'node:util'
import { existsSync } from 'node:fs'
import net from 'node:net'
import { killTree, signalGroup, spawnShell } from './platform.mjs'

const sleep = ms => new Promise(done => setTimeout(done, ms))
const LOG_LIMIT = 64_000

const freePort = () => new Promise((done, fail) => {
  const probe = net.createServer().once('error', fail)
  probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => done(port)) })
})

const answers = (host, port) => new Promise(done => {
  const socket = net.connect({ host, port, timeout: 1000 })
  const end = ok => { socket.destroy(); done(ok) }
  socket.once('connect', () => end(true)).once('error', () => end(false)).once('timeout', () => end(false))
})

// One app's process. States: ready (a page or a list, nothing to run), asleep, starting, running, crashed.
export class App {
  constructor(config, { startTimeout = 120_000, onProcess = () => {} } = {}) {
    Object.assign(this, { config, startTimeout, onProcess, log: '', error: null, child: null, target: null, open: 0, turn: 0, booting: null, lastUsed: Date.now(), stoppedByUser: false, crashes: 0 })
    this.state = config.run ? 'asleep' : 'ready'
  }

  start() {
    if (!this.config.run || this.state === 'running') return Promise.resolve()
    if (!this.booting) {
      const booting = this.#boot(++this.turn).finally(() => { if (this.booting === booting) this.booting = null })
      this.booting = booting
    }
    return this.booting
  }

  async #boot(turn) {
    clearTimeout(this.retry)
    Object.assign(this, { state: 'starting', log: '', error: null, stoppedByUser: false, lastUsed: Date.now() })
    await this.stopping
    const { run, dir } = this.config
    if (!existsSync(dir)) return this.#crash(null, `The folder ${dir} does not exist.`)
    const port = await freePort()
    if (this.turn !== turn) throw new Error('Stopped while starting.')
    const child = spawnShell(run.replaceAll('{port}', port), {
      cwd: dir, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PORT: String(port), BROWSER: 'none', NO_COLOR: '1' },
    })
    this.child = child
    const add = data => { if (this.child === child) this.log = (this.log + stripVTControlCharacters(data)).slice(-LOG_LIMIT) }
    child.stdout.setEncoding('utf8').on('data', add)
    child.stderr.setEncoding('utf8').on('data', add)
    child.once('error', error => this.#crash(child, error.message))
    // "close" comes after the last output, so the log holds the reason.
    child.once('exit', (code, by) => {
      signalGroup(child.pid, 'SIGTERM')
      setTimeout(() => this.#crash(child, `The app stopped by itself (${by ?? `code ${code}`}).`), 100)
    })
    if (child.pid) this.onProcess(this.config.id, child.pid)

    for (const end = Date.now() + this.startTimeout; Date.now() < end; await sleep(100)) {
      if (this.child !== child) throw new Error(this.error ?? 'Stopped while starting.')
      for (const host of ['127.0.0.1', '::1']) {
        if (await answers(host, port) && this.child === child) {
          Object.assign(this, { state: 'running', target: { host, port }, lastUsed: Date.now(), startedAt: Date.now() })
          this.onProcess(this.config.id, child.pid)
          return
        }
      }
    }
    this.#crash(child, `Nothing answered on port ${port}. The run command must use {port} or the PORT variable.`)
    throw new Error(this.error)
  }

  #crash(child, message) {
    if (this.child !== child) return
    this.#forget()
    Object.assign(this, { state: 'crashed', error: message })
    if (child?.pid) this.stopping = killTree(child.pid)
    if (this.config.alwaysOn && !this.retired) {
      if (Date.now() - (this.startedAt ?? 0) > 60_000) this.crashes = 0
      this.retry = setTimeout(() => this.start().catch(() => {}), Math.min(60_000, 1000 * 2 ** this.crashes++))
    }
    if (!child) throw new Error(message)
  }

  #forget() {
    this.child = null
    this.target = null
    this.onProcess(this.config.id, null)
  }

  // byUser: background requests from a tab that is still open must not start it again.
  async stop({ byUser = false } = {}) {
    clearTimeout(this.retry)
    if (!this.config.run) return
    this.stoppedByUser = byUser
    this.turn++
    this.booting = null
    const { child } = this
    if (child) { this.#forget(); this.stopping = killTree(child.pid) }
    this.state = 'asleep'
    this.error = null
    await this.stopping
  }

  sleepIfIdle(now = Date.now()) {
    if (this.state !== 'running' || this.config.alwaysOn || this.open) return
    if (now - this.lastUsed >= this.config.idleMinutes * 60_000) return this.stop()
  }

  // Call when a request begins. Call the result when it ends.
  use() {
    this.open++
    let done = false
    return () => { if (!done) { done = true; this.open--; this.lastUsed = Date.now() } }
  }
}
