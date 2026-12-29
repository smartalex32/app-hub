import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import http from 'node:http'
import net from 'node:net'
import { chmodSync, cpSync, mkdtempSync, realpathSync, writeFileSync, mkdirSync, symlinkSync, readFileSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHub } from '../src/server.mjs'
import { parseConfig, slug } from '../src/config.mjs'
import { findIcon } from '../src/icon.mjs'
import { processStart, spawnShell } from '../src/platform.mjs'
import { parseStat, parseTop } from '../src/processes.mjs'
import { biggest, group, level, nameOf, parseMemory } from '../src/system.mjs'
import { plan } from '../src/tailscale.mjs'
import { findVersion, findWorktrees } from '../src/version.mjs'

const HUB = 9180
const sleep = ms => new Promise(done => setTimeout(done, ms))
const until = async (check, what = 'condition', ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(30)) { const ok = await check(); if (ok) return ok } assert.fail(`timed out: ${what}`) }

// A plain request, so tests can set any header, including Host.
const ask = (port, path = '/', { method = 'GET', headers = {}, body } = {}) => new Promise((done, fail) => {
  const req = http.request({ host: '127.0.0.1', port, path, method, headers, agent: false }, res => {
    let text = ''
    res.setEncoding('utf8').on('data', d => { text += d }).on('end', () => done({ status: res.statusCode, headers: res.headers, text }))
  }).on('error', fail)
  req.end(body)
})
const OPEN = { 'sec-fetch-mode': 'navigate' }, OURS = { 'x-app-hub': '1' }
const alive = pid => { try { process.kill(pid, 0); return true } catch { return false } }

// Starts a child of its own, like npm and most dev servers do.
const SERVER = `
const http = require('http'), { spawn } = require('child_process')
const kid = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 6e5)'])
const s = http.createServer((q, r) => {
  if (q.url === '/go') return r.writeHead(302, { location: 'http://localhost:' + process.env.PORT + '/there' }).end()
  if (q.url === '/die') process.exit(3)
  let b = ''; q.on('data', d => b += d).on('end', () => r.end(JSON.stringify({ pid: process.pid, kid: kid.pid, url: q.url, host: q.headers.host, origin: q.headers.origin, forwarded: q.headers['x-forwarded-host'], b })))
})
s.on('upgrade', (q, k) => { k.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\n\\r\\n'); k.pipe(k) })
s.listen(process.env.PORT, process.argv[2] || '127.0.0.1'); console.log('up')`

async function setup(t, apps, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'hub-'))
  writeFileSync(join(dir, 'server.cjs'), SERVER)
  mkdirSync(join(dir, 'site/sub'), { recursive: true })
  writeFileSync(join(dir, 'site/index.html'), 'home'); writeFileSync(join(dir, 'site/sub/index.html'), 'sub'); writeFileSync(join(dir, 'site/a.txt'), '0123456789'); writeFileSync(join(dir, 'site/.env'), 'secret')
  writeFileSync(join(dir, 'outside.txt'), 'secret'); symlinkSync(join(dir, 'outside.txt'), join(dir, 'site/link.txt')); symlinkSync(join(dir, 'site/.env'), join(dir, 'site/hidden.txt'))
  const configPath = join(dir, 'apps.json'), save = list => writeFileSync(configPath, JSON.stringify({ apps: list }))
  save(apps)
  const make = () => createHub({ configPath, statePath: join(dir, 'state/pids.json'), port: HUB, startTimeout: 5000, lastPort: 9183, ...options })
  const hub = await make()
  t.after(() => hub.close())
  return { hub, dir, save, make, configPath, state: id => hub.apps.get(id).app }
}
const git = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: 'pipe' })
// Runs the command line of a copy, with an empty home folder so it can never find the hub installed on this computer.
function copyHub() {
  const dir = mkdtempSync(join(tmpdir(), 'hub copy ')), root = join(dirname(fileURLToPath(import.meta.url)), '..'), home = mkdtempSync(join(tmpdir(), 'home-'))
  for (const name of ['src', 'public', 'package.json', '.gitignore', '.gitattributes', 'hub', 'hub.cmd', 'setup.sh', 'setup.cmd']) cpSync(join(root, name), join(dir, name), { recursive: true })
  const cli = (at, ...args) => { const { status, stdout, stderr } = spawnSync(process.execPath, [join(at, 'src/main.mjs'), ...args], { encoding: 'utf8', cwd: at, env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: '' } }); return { status, out: stdout + stderr } }
  return { dir, cli }
}
const server = (over = {}) => ({ id: 'srv', name: 'Srv', port: 9181, dir: '.', run: 'node server.cjs', ...over })

test('config rejects mistakes and accepts good entries', () => {
  const parse = (app, more) => parseConfig(JSON.stringify({ apps: [].concat(app), ...more }), '/base').apps
  assert.equal(parse(server())[0].dir, resolve('/base'))
  assert.equal(slug('Café: Two!'), 'cafe-two')
  for (const [bad, why] of [[{ run: undefined }, /either/], [{ page: 'x' }, /either/], [{ dir: undefined }, /dir/], [{ port: 80 }, /port/], [{ id: '../x' }, /id/], [{ cmd: 'x' }, /known/], [{ idleMinutes: 0 }, /idle/]]) assert.throws(() => parse(server(bad)), why)
  for (const [bad, why] of [[{ port: 9005 }, /for apps/], [{ port: 80 }, /port/], [{ tailscale: 'yes' }, /true or false/], [{ host: 'x' }, /known/]]) assert.throws(() => parse([], bad), why)
  assert.deepEqual(parseConfig('{"apps":[]}', '/base'), { port: 9000, tailscale: false, apps: [] })
  assert.throws(() => parse([server(), server({ port: 9182 })]), /twice/)
  assert.throws(() => parse([server(), server({ id: 'b' })]), /twice/)
  const part = over => server({ id: 'b', port: 9182, partOf: 'srv', ...over })
  assert.equal(parse([part(), server()])[0].partOf, 'srv')
  assert.throws(() => parse(part()), /no app or list/)
  for (const apps of [[part({ partOf: 'b' })], [server({ partOf: 'b' }), part()], [server({ partOf: 'c' }), part(), server({ id: 'c', port: 9183, partOf: 'b' }), server({ id: 'd', port: 9184, partOf: 'c' })]]) assert.throws(() => parse(apps), /itself/)
  const list = { id: 'games', name: 'Games', list: true }
  assert.equal(parse([server({ partOf: 'games' }), part(), list, { ...list, id: 'more', partOf: 'games' }]).length, 4, 'lists hold apps, and apps in them have variations')
  for (const over of [{ port: 9184 }, { page: 'x' }, { run: 'x', dir: '.' }, { url: 'https://example.com' }]) assert.throws(() => parse({ ...list, ...over }), /is a list/)
  const link = { id: 'shop', name: 'Shop', url: 'https://example.com/shop' }
  assert.equal(parse([server({ url: link.url }), link, { ...link, id: 'more' }]).length, 3)
  for (const url of ['example.com', 'javascript:alert(1)', 'file:///etc/hosts', '', 5]) for (const app of [server({ url }), { ...link, url }]) assert.throws(() => parse(app), /full address|port/)
  assert.throws(() => parse({ ...link, port: 9184 }), /either/)
  assert.throws(() => parse({ ...link, alwaysOn: true }), /only a link/)
})

test('tailscale plan adds, never replaces others, and removes only its own', () => {
  const at = proxy => ({ Handlers: { '/': { Proxy: proxy } } })
  const status = { TCP: { 443: {}, 9001: {}, 9002: {}, 9003: {}, 9004: {}, 8443: {} }, Web: { 'h:443': at('http://127.0.0.1:9000'), 'h:9001': at('http://127.0.0.1:5000'), 'h:9002': at('http://127.0.0.1:9002'), 'h:9003': at('http://127.0.0.1:7777'), 'h:8443': at('http://127.0.0.1:8443') } }
  const result = plan(status, new Map([[443, 9000], [9001, 9001], [9004, 9004], [9005, 9005]]), 9000)
  assert.deepEqual(result.add, [[9005, 9005]])
  assert.deepEqual([...result.conflicts.keys()], [9001, 9004])
  assert.deepEqual(result.remove, [9002])
  assert.deepEqual(plan({}, new Map([[443, 9000]]), 9000).add, [[443, 9000]])
  assert.deepEqual(plan(status, new Map(), 9000).remove.sort(), [443, 9002], 'turning it off removes only what the hub made')
  assert.deepEqual(plan(status, new Map(), 9500).remove, [9002])
})

test('pages: files, folders, ranges, and nothing outside the folder', async t => {
  const { dir } = await setup(t, [{ id: 'one', name: 'One', port: 9181, page: 'site/index.html' }, { id: 'site', name: 'Site', port: 9182, page: 'site' }])
  assert.equal((await ask(9181)).text, 'home')
  assert.equal((await ask(9181, '/a.txt')).status, 404)
  assert.equal((await ask(9182, '/some/route')).text, 'home')
  assert.equal((await ask(9182, '/sub')).headers.location, './sub/')
  assert.equal((await ask(9182, '/sub/')).text, 'sub')
  const part = await ask(9182, '/a.txt', { headers: { range: 'bytes=2-4' } })
  assert.deepEqual([part.status, part.text, part.headers['content-range']], [206, '234', 'bytes 2-4/10'])
  assert.equal((await ask(9182, '/a.txt', { headers: { range: 'bytes=-3' } })).text, '789')
  assert.equal((await ask(9182, '/a.txt', { headers: { range: 'bytes=50-' } })).status, 416)
  for (const path of ['/.env', '/link.txt', '/../outside.txt', '/%2e%2e/outside.txt', '/..%2foutside.txt', '/missing.js', '/%00', '/%', '/sub%5c..%5c.env', '/hidden.txt']) {
    const reply = await ask(9182, path)
    assert.ok(reply.status >= 400 && !reply.text.includes('secret'), path)
  }
  const first = await ask(9181)
  assert.equal((await ask(9181, '/', { headers: { 'if-modified-since': first.headers['last-modified'] } })).status, 304)
  writeFileSync(join(dir, 'site/index.html'), 'rebuilt'); utimesSync(join(dir, 'site/index.html'), new Date(), new Date(Date.now() + 5000))
  assert.equal((await ask(9181, '/', { headers: { 'if-modified-since': first.headers['last-modified'] } })).text, 'rebuilt')
})

test('opening an app starts it, then requests, redirects and websockets pass through', async t => {
  const { state } = await setup(t, [server()])
  const first = await ask(9181, '/', { headers: OPEN })
  assert.equal(first.status, 503)
  assert.match(first.text, /__hub\/status/)
  await until(() => state('srv').state === 'running')
  const reply = JSON.parse((await ask(9181, '/x?y=1', { method: 'POST', body: 'hello', headers: { host: 'mac.tail1.ts.net:9181', origin: 'https://mac.tail1.ts.net:9181', 'x-forwarded-proto': 'https' } })).text)
  const { port } = state('srv').target
  assert.deepEqual([reply.url, reply.b, reply.host, reply.origin, reply.forwarded], ['/x?y=1', 'hello', `localhost:${port}`, `http://localhost:${port}`, 'mac.tail1.ts.net:9181'])
  assert.equal((await ask(9181, '/go')).headers.location, '/there')
  assert.equal(state('srv').open, 0)

  const socket = net.connect(9181, '127.0.0.1')
  let got = ''
  socket.on('data', d => { got += d })
  socket.write('GET /ws HTTP/1.1\r\nHost: localhost:9181\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n')
  await until(() => got.includes('101'))
  socket.write('ping!')
  await until(() => got.endsWith('ping!'))
  assert.equal(state('srv').open, 1, 'an open websocket keeps the app awake')
  socket.destroy()
  await until(() => state('srv').open === 0)
})

test('sleeps when idle with its children, and a background request wakes it', async t => {
  const { hub, state } = await setup(t, [server({ idleMinutes: 0.002 })])
  const { pid, kid } = JSON.parse((await ask(9181)).text)
  assert.ok(alive(pid) && alive(kid))
  await sleep(200); await hub.tick()
  await until(() => !alive(pid) && !alive(kid), 'process group gone')
  assert.equal(state('srv').state, 'asleep')
  assert.notEqual(JSON.parse((await ask(9181)).text).pid, pid)
})

test('stop holds against background requests, restart gives a new process', async t => {
  const { state } = await setup(t, [server()])
  const { pid } = JSON.parse((await ask(9181)).text)
  assert.equal((await ask(HUB, '/api/apps/srv/stop', { method: 'POST' })).status, 403, 'other websites cannot press buttons')
  await ask(HUB, '/api/apps/srv/restart', { method: 'POST', headers: OURS })
  await until(() => state('srv').state === 'running')
  assert.notEqual(JSON.parse((await ask(9181)).text).pid, pid)
  await ask(HUB, '/api/apps/srv/stop', { method: 'POST', headers: OURS })
  assert.equal((await ask(9181)).status, 503)
  assert.equal(state('srv').state, 'asleep')
  await ask(9181, '/', { headers: OPEN })
  // Restart while still starting must end up running.
  await ask(HUB, '/api/apps/srv/restart', { method: 'POST', headers: OURS })
  await until(() => state('srv').state === 'running')
})

test('crashes show the reason, and always-on apps come back', async t => {
  const { state } = await setup(t, [server({ run: `node -e "console.log('broken thing');process.exit(4)"` }), server({ id: 'on', port: 9182, alwaysOn: true }), server({ id: 'gone', port: 9183, dir: 'nowhere' })])
  await ask(9181, '/', { headers: OPEN })
  await until(() => state('srv').state === 'crashed')
  const status = JSON.parse((await ask(9181, '/__hub/status')).text)
  assert.match(status.log, /broken thing/); assert.match(status.error, /code 4/)
  await ask(9183, '/', { headers: OPEN })
  await until(() => /does not exist/.test(state('gone').error))
  await until(() => state('on').state === 'running')
  const { pid } = JSON.parse((await ask(9182)).text)
  await ask(9182, '/die')
  await until(async () => /^{"pid":(\d+)/.exec((await ask(9182)).text)?.[1] - pid, 'a new process answers')
})

test('an app that ignores its port is stopped with a clear message', async t => {
  const { state } = await setup(t, [server({ run: 'node -e "setTimeout(()=>{},6e5)"' })], { startTimeout: 500 })
  const reply = await ask(9181)
  assert.equal(reply.status, 503); assert.match(reply.text, /\{port\}/)
  assert.equal(state('srv').state, 'crashed')
})

test('works with servers that only listen on IPv6 localhost', async t => {
  await setup(t, [server({ run: 'node server.cjs ::1' })])
  assert.equal((await ask(9181)).status, 200)
})

test('config changes apply live, and a broken file keeps the current apps', async t => {
  const { hub, save, configPath } = await setup(t, [server()])
  const { pid } = JSON.parse((await ask(9181)).text)
  save([server(), { id: 'new', name: 'New', port: 9182, page: 'site' }])
  await until(async () => (await ask(9182).catch(() => ({}))).text === 'home', 'watcher picks up the new app')
  assert.ok(alive(pid), 'unchanged apps keep running')
  writeFileSync(configPath, '{ nope'); await hub.reload()
  const list = JSON.parse((await ask(HUB, '/api/apps')).text)
  assert.equal(list.apps.length, 2); assert.match(list.problems[0], /not loaded/)
  save([server({ port: 9183 })]); await hub.reload()
  await until(() => !alive(pid))
  await assert.rejects(ask(9181)); await assert.rejects(ask(9182))
  assert.equal((await ask(9183)).status, 200)
})

test('Tailscale is only touched when the config asks for it', async t => {
  const asked = []
  const { hub, configPath } = await setup(t, [server()], { sync: async ports => { asked.push(ports); return new Map([[9181, 'taken']]) } })
  assert.deepEqual(asked, [])
  const problem = async () => JSON.parse((await ask(HUB, '/api/apps')).text).apps[0].error
  writeFileSync(configPath, JSON.stringify({ tailscale: true, apps: [server()] })); await hub.reload()
  assert.deepEqual(asked.at(-1), [9181]); assert.equal(await problem(), 'taken')
  const times = asked.length
  writeFileSync(configPath, JSON.stringify({ apps: [server()] })); await hub.reload()
  assert.equal(asked.length, times); assert.equal(await problem(), null)
})

test('unknown host names are refused', async t => {
  await setup(t, [server()])
  for (const port of [HUB, 9181]) assert.equal((await ask(port, '/', { headers: { host: 'evil.example' } })).status, 421)
  assert.equal((await ask(HUB, '/', { headers: { host: 'mac.tail1.ts.net' } })).status, 200)
})

test('cleans up apps left behind by a killed hub', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-'))
  const old = spawnShell(`node -e "setTimeout(()=>{},6e5)"`, { stdio: 'ignore' })
  const gone = new Promise(done => old.once('exit', done))
  const started = await processStart(old.pid)
  assert.ok(started)
  writeFileSync(join(dir, 'pids.json'), JSON.stringify({ old: { pid: old.pid, started }, other: { pid: process.pid, started: 'someone else' } }))
  writeFileSync(join(dir, 'apps.json'), '{"apps":[]}')
  const hub = await createHub({ configPath: join(dir, 'apps.json'), statePath: join(dir, 'pids.json'), port: HUB })
  t.after(() => hub.close())
  await gone
})

test('finds the icon an app ships with', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'icon-'))
  const put = (path, text = 'x') => { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), text) }
  const found = app => findIcon(app)?.path?.replaceAll('\\', '/').split(basename(dir) + '/')[1]
  put('secret.png'); put('vite/index.html', '<link rel="icon" href="/vite.svg">'); put('vite/public/vite.svg')
  assert.equal(findIcon({ dir: join(dir, 'vite') }), null, 'the default Vite logo is not an app icon')
  put('vite/public/favicon.ico'); assert.equal(found({ dir: join(dir, 'vite') }), 'vite/public/favicon.ico')
  put('a/index.html', '<!-- <link rel=icon href=old.png> --><link href="/small.png?v=1" sizes="32x32" rel="shortcut icon"><link rel="icon" sizes="192x192" href="/big.png">'); put('a/public/small.png'); put('a/public/big.png')
  assert.equal(found({ dir: join(dir, 'a') }), 'a/public/big.png')
  put('b/index.html', '<link rel=icon href="../secret.png"><link rel=icon href="https://example.com/i.png">')
  assert.equal(findIcon({ page: join(dir, 'b/index.html') }), null, 'nothing outside the project')
  put('c/page.html', `<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E">`)
  assert.equal(String(findIcon({ page: join(dir, 'c/page.html') }).data), "<svg xmlns='http://www.w3.org/2000/svg'/>")
  assert.equal(findIcon({ dir: join(dir, 'missing') }), null)

  await setup(t, [{ id: 'c', name: 'C', port: 9181, page: join(dir, 'c/page.html') }, { id: 'a', name: 'A', port: 9182, dir: join(dir, 'a'), run: 'x' }])
  const inline = await ask(HUB, '/icons/c')
  assert.equal(inline.headers['content-type'], 'image/svg+xml'); assert.match(inline.headers['content-security-policy'], /sandbox/)
  assert.equal((await ask(HUB, '/icons/a')).headers['content-type'], 'image/png')
  assert.ok(JSON.parse((await ask(HUB, '/api/apps')).text).apps.every(app => app.icon))
})

test('names and adds up what is using the computer', async t => {
  const named = (path, args = path, more = {}) => { const { name, where } = nameOf({ pid: 1, pgid: 1, path, args, ...more }, new Map([[77, 'My App']]), 5); return [name, where] }
  assert.deepEqual(named('/Applications/Google Chrome.app/Contents/Frameworks/X.framework/Helpers/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper'), ['Google Chrome', ''])
  assert.deepEqual(named('node', 'node node_modules/.bin/expo start --port 1', { folder: '/Users/a/.cache/worktrees/notes/pass' }), ['expo', 'notes'])
  assert.deepEqual(named('/opt/bin/node', '/opt/bin/node /x/node_modules/@a/b/dist/cli.js'), ['@a/b', ''])
  assert.deepEqual(named('/opt/bin/node', '/opt/bin/node --watch server/start.mjs', { folder: '/Users/a/repos/shop/tools' }), ['node', 'shop'])
  assert.deepEqual(named('/x/Python.app/Contents/MacOS/Python', 'python3 -m http.server 80'), ['http.server', ''])
  assert.deepEqual(named('claude', 'claude --x', { folder: '/Users/a/repos/shop' }), ['Claude Code', 'shop'])
  assert.deepEqual(named('node', 'node x.js', { pgid: 77 }), ['My App', 'Opened from this hub'])
  assert.equal(named('/opt/bin/node', '/opt/bin/node main.mjs', { pid: 5 })[0], 'App Hub')
  assert.deepEqual(named('C:\\Program Files\\nodejs\\node.exe', '"C:\\Program Files\\nodejs\\node.exe"  "C:\\x\\node_modules\\@a\\b\\cli.js" --port 1'), ['@a/b', ''])
  assert.deepEqual(named('C:\\Windows\\explorer.exe'), ['File Explorer', ''])
  assert.deepEqual(parseStat('7 (a) (b c) S 3 5 5 0 -1 4 1 1 1 1 20 30 0 0'), { command: 'a) (b c', ppid: 3, pgid: 5, ticks: 50 })
  const many = ['a', 'b', 'a', 'c', 'd', 'e', 'f', 'g'].map((path, i) => ({ pid: i + 10, pgid: 1, path, args: path, value: i + 1 }))
  assert.deepEqual(group(many).map(x => [x.name, x.value, x.count]), [['g', 8, 1], ['f', 7, 1], ['e', 6, 1], ['d', 5, 1], ['a', 4, 2], ['c', 4, 1]])

  const top = parseTop('x\nPID PPID %CPU MEM COMMAND\n9 1 0.0 5M old\n\nPID  PPID %CPU MEM COMMAND\n0  0 12.5 4097M+ kernel_task \n7* 1 250.0 812K- Google Chrome He\n')
  assert.deepEqual(top.map(x => [x.pid, x.cpu, x.memory, x.command]), [[0, 12.5, 4097 * 2 ** 20, 'kernel_task'], [7, 250, 812 * 1024, 'Google Chrome He']])
  const stat = 'Statistics: (page size of 10 bytes)\nPages wired down:  20.\nPages purgeable: 5.\nAnonymous pages: 40.\nPages occupied by compressor: 10.\n'
  assert.equal(parseMemory(stat, 1, 1000).used, 650)
  assert.deepEqual([[1, 1000], [2, 1000], [4, 1000], [1, 800], [1, 660], [2, 660]].map(([pressure, total]) => parseMemory(stat, pressure, total).level), ['normal', 'high', 'critical', 'high', 'critical', 'critical'])
  assert.deepEqual([.69, .7, .9].map(share => level(share, .7, .9)), ['normal', 'high', 'critical'])

  const { state } = await setup(t, [server()])
  const { pid } = JSON.parse((await ask(9181)).text)
  assert.ok(pid)
  const { system } = JSON.parse((await ask(HUB, '/api/apps')).text)
  assert.ok(system.memory.used > 1e8 && system.memory.share < 1.2 && system.cpu.share <= 1)
  const everything = await biggest('memory', new Map([[state('srv').child.pid, 'Srv']]), Infinity)
  assert.ok(everything.some(x => x.name === 'Srv' && x.where === 'Opened from this hub' && x.count > 1), 'an app of the hub is listed with its helper')
  const memory = JSON.parse((await ask(HUB, '/api/usage/memory')).text)
  assert.ok(memory.length > 1 && memory[0].value >= memory.at(-1).value && memory.every(x => x.name))
  assert.ok(JSON.parse((await ask(HUB, '/api/usage/memory')).text).length <= 6)
  assert.equal((await ask(HUB, '/api/usage/cpu')).status, 200)
})

test('says which version of a project you are looking at', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'git-')), page = join(dir, 'dist')
  mkdirSync(page); writeFileSync(join(page, 'index.html'), 'x')
  assert.equal(await findVersion({ dir }), null, 'not in Git')
  assert.equal(await findVersion({ dir: join(dir, 'missing') }), null)
  git(dir, 'init', '-q', '-b', 'main')
  assert.deepEqual(await findVersion({ dir }), { branch: 'main', changed: true, at: null, subject: '' }, 'no commits yet')
  git(dir, 'add', '.'); git(dir, 'commit', '-qm', 'First "try"')
  const { at, ...rest } = await findVersion({ page })
  assert.deepEqual(rest, { branch: 'main', changed: false, subject: 'First "try"' })
  assert.ok(Math.abs(Date.now() - at) < 60_000)
  writeFileSync(join(dir, 'new.txt'), 'x')
  assert.equal((await findVersion({ page: join(page, 'index.html') })).changed, true)
  git(dir, 'checkout', '-q', '--detach')
  assert.match((await findVersion({ dir })).branch, /^[0-9a-f]{7}$/)

  await setup(t, [{ id: 'one', name: 'One', port: 9181, page }])
  const [app] = JSON.parse((await ask(HUB, '/api/apps')).text).apps
  assert.equal(app.version.subject, 'First "try"', 'the first answer already has it')
  assert.ok(Math.abs(Date.now() - app.since) < 60_000)
  assert.match((await ask(HUB, '/api/apps/one/report')).text, /^This is about One, [^]*First "try"/)
})

test('a project the hub may not read is a problem, not a crash', { skip: process.platform === 'win32' || process.getuid() === 0 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'closed-')), page = join(dir, 'in/site')
  mkdirSync(page, { recursive: true }); chmodSync(join(dir, 'in'), 0)
  t.after(() => chmodSync(join(dir, 'in'), 0o700))
  await setup(t, [{ id: 'one', name: 'One', port: 9181, page }])
  const [app] = JSON.parse((await ask(HUB, '/api/apps')).text).apps
  assert.equal(app.version, null); assert.match(app.error, /does not exist/)
})

test('a problem comes with a report for an agent', async t => {
  await setup(t, [server({ run: `node -e "console.log('x'.repeat(5000));console.log('broken thing');process.exit(4)"` }), { id: 'gone', name: 'Gone', port: 9182, page: 'nowhere' }])
  await ask(9181, '/', { headers: OPEN })
  const report = await until(async () => JSON.parse((await ask(9181, '/__hub/status')).text).report)
  for (const part of ['Srv has a problem', 'code 4', 'Command: node -e', 'restart srv', 'Last output:\nbroken thing']) assert.ok(report.includes(part), `${part} in ${report}`)
  assert.equal((await ask(HUB, '/api/apps/srv/report')).text, report)
  assert.match((await ask(HUB, '/api/apps/gone/report')).text, /does not exist[^]*Page: /)
  assert.equal((await ask(HUB, '/api/apps/nope/report')).status, 404)
})

test('a new name or note does not stop a running app', async t => {
  const { hub, save } = await setup(t, [server()])
  const { pid } = JSON.parse((await ask(9181)).text)
  save([server({ name: 'Better', note: 'New', idleMinutes: 5 })]); await hub.reload()
  const [app] = JSON.parse((await ask(HUB, '/api/apps')).text).apps
  assert.deepEqual([app.name, app.note, app.idleMinutes, app.state], ['Better', 'New', 5, 'running'])
  assert.ok(alive(pid))
})

test('hub edit changes only what was asked and keeps the address', () => {
  const { dir, cli } = copyHub(), first = () => JSON.parse(readFileSync(join(dir, 'apps.json'), 'utf8')).apps[0]
  assert.equal(cli(dir, 'add', '--name', 'My App', '--note', 'Old', '--dir', dir, '--run', 'x {port}').status, 0)
  const before = first()
  assert.match(cli(dir, 'edit', 'my-app', '--name', 'Other', '--note', '', '--always-on', '--idle', '5').out, /still .*:9001/)
  const { note, ...rest } = before
  assert.deepEqual(first(), { ...rest, name: 'Other', alwaysOn: true, idleMinutes: 5 })
  cli(dir, 'edit', 'my-app', '--no-always-on', '--idle', '')
  assert.deepEqual(first(), { ...rest, name: 'Other' })
  for (const [args, why] of [[[], /what to change/], [['--idle', 'soon'], /--idle/], [['--name', ''], /name/], [['--run', ''], /either/], [['--page', 'src', '--dir', 'src'], /either/], [['--page', 'nowhere'], /does not exist/]]) {
    const { status, out } = cli(dir, 'edit', 'my-app', ...args)
    assert.equal(status, 1); assert.match(out, why)
  }
  assert.match(cli(dir, 'edit', 'nope', '--note', 'x').out, /No app/)
  assert.deepEqual(first(), { ...rest, name: 'Other' }, 'a refused change saves nothing')
  cli(dir, 'edit', 'my-app', '--page', join(dir, 'public'))
  assert.deepEqual(first(), { id: 'my-app', name: 'Other', port: 9001, page: join(dir, 'public') })
  cli(dir, 'edit', 'my-app', '--dir', dir, '--run', 'y {port}')
  assert.deepEqual(first(), { id: 'my-app', name: 'Other', port: 9001, dir, run: 'y {port}' })
})

test('a list holds apps and runs nothing', async t => {
  const asked = []
  const { hub, configPath } = await setup(t, [], { sync: async ports => { asked.push(ports); return new Map() } })
  writeFileSync(configPath, JSON.stringify({ tailscale: true, apps: [{ id: 'games', name: 'Games', list: true }, server({ partOf: 'games' })] })); await hub.reload(); await hub.tick()
  const { apps } = JSON.parse((await ask(HUB, '/api/apps')).text)
  assert.deepEqual(apps.map(x => [x.list, x.partOf, x.state, x.error, x.worktrees]), [[true, undefined, 'ready', null, 0], [undefined, 'games', 'asleep', null, 0]])
  assert.deepEqual(asked.at(-1), [9181])
  for (const action of ['start', 'stop']) assert.equal((await ask(HUB, `/api/apps/games/${action}`, { method: 'POST', headers: OURS })).status, 200)
  assert.equal(JSON.parse((await ask(HUB, '/api/apps/games/worktrees')).text).length, 0)

  const { dir, cli } = copyHub(), saved = () => JSON.parse(readFileSync(join(dir, 'apps.json'), 'utf8')).apps
  cli(dir, 'add', '--name', 'Board Games', '--note', 'Fun', '--list'); cli(dir, 'add', '--name', 'Go', '--page', join(dir, 'public'), '--part-of', 'board-games')
  assert.deepEqual(saved(), [{ id: 'board-games', name: 'Board Games', note: 'Fun', list: true }, { id: 'go', name: 'Go', port: 9001, page: join(dir, 'public'), partOf: 'board-games' }])
  assert.match(cli(dir, 'remove', 'board-games').out, /inside it first[^]*go/)
  assert.equal(cli(dir, 'edit', 'board-games', '--page', 'public').status, 1)
  assert.equal(cli(dir, 'edit', 'board-games', '--name', 'Tabletop').out.trim(), 'Changed "board-games".')
})

test('an app can have a live site, and a card can be only a link', async t => {
  const asked = [], url = 'https://example.com/', link = { id: 'shop', name: 'Shop', url }
  const { hub, configPath, state } = await setup(t, [], { sync: async ports => { asked.push(ports); return new Map() } })
  const save = async apps => { writeFileSync(configPath, JSON.stringify({ tailscale: true, apps })); await hub.reload(); await hub.tick() }
  await save([server(), link])
  const { pid } = JSON.parse((await ask(9181)).text)
  await save([server({ url }), link])
  const { apps } = JSON.parse((await ask(HUB, '/api/apps')).text)
  assert.deepEqual(apps.map(x => [x.url, x.port, x.state, x.error, x.version, x.worktrees]), [[url, 9181, 'running', null, null, 0], [url, undefined, 'ready', null, null, 0]])
  assert.ok(alive(pid), 'a new live site does not stop a running app')
  assert.deepEqual(asked.at(-1), [9181], 'a link needs no address here')
  assert.equal(state('shop').config.url, url)
  assert.match((await ask(HUB, '/api/apps/srv/report')).text, /Command: [^]*Live site: https:\/\/example\.com\//)
  assert.doesNotMatch((await ask(HUB, '/api/apps/shop/report')).text, /undefined/)

  const { dir, cli } = copyHub(), saved = () => JSON.parse(readFileSync(join(dir, 'apps.json'), 'utf8')).apps
  assert.match(cli(dir, 'add', '--name', 'Shop', '--url', url).out, /example\.com/)
  assert.deepEqual(saved(), [link])
  assert.equal(cli(dir, 'add', '--name', 'Bad', '--url', 'example.com').status, 1)
  assert.match(cli(dir, 'edit', 'shop', '--page', join(dir, 'public')).out, /:9001/, 'a link that now runs here gets an address')
  assert.deepEqual(saved(), [{ ...link, page: join(dir, 'public'), port: 9001 }])
  cli(dir, 'edit', 'shop', '--url', '')
  assert.deepEqual(saved(), [{ id: 'shop', name: 'Shop', page: join(dir, 'public'), port: 9001 }])
})

test('hub update loads the newest version and sets it up', () => {
  const { dir: origin, cli } = copyHub(), copy = join(mkdtempSync(join(tmpdir(), 'hub-')), 'my copy')
  assert.match(cli(origin, 'update').out, /git clone/)
  git(origin, 'init', '-q', '-b', 'main'); git(origin, 'add', '.'); git(origin, 'commit', '-qm', 'Old')
  git(origin, 'clone', '-q', origin, copy)
  assert.match(cli(copy, 'update').out, /already have the newest/)
  writeFileSync(join(origin, 'package.json'), '{ "type": "module", "version": "2" }'); git(origin, 'commit', '-qam', 'Better things')
  const updated = cli(copy, 'update')
  assert.equal(updated.status, 0, updated.out)
  assert.match(updated.out, /- Better things/); assert.match(updated.out, /Ready[^]*restart it/)
  assert.match(readFileSync(join(copy, 'package.json'), 'utf8'), /"2"/)
  writeFileSync(join(origin, 'setup.sh'), 'exit 1'); git(origin, 'commit', '-qam', 'More')
  writeFileSync(join(copy, 'setup.sh'), 'mine')
  const refused = cli(copy, 'update')
  assert.equal(refused.status, 1); assert.match(refused.out, /nothing changed/)
  assert.equal(readFileSync(join(copy, 'setup.sh'), 'utf8'), 'mine')
})

test('worktrees of a project open as previews with their own address', async t => {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'trees-'))), main = join(base, 'main'), tree = join(base, 'new look'), empty = join(base, 'empty')
  mkdirSync(join(main, 'app/node_modules'), { recursive: true }); mkdirSync(join(main, 'docs'))
  writeFileSync(join(main, 'app/server.cjs'), SERVER); writeFileSync(join(main, 'docs/page.html'), 'main page'); writeFileSync(join(main, '.gitignore'), 'node_modules')
  git(main, 'init', '-q', '-b', 'main')
  git(main, 'add', '.gitignore'); git(main, 'commit', '-qm', 'Empty'); git(main, 'worktree', 'add', '-q', '-b', 'early', empty)
  git(main, 'add', '.'); git(main, 'commit', '-qm', 'App'); git(main, 'worktree', 'add', '-q', '-b', 'feature/new', tree)
  writeFileSync(join(tree, 'docs/page.html'), 'new page')
  assert.deepEqual((await findWorktrees({ dir: join(main, 'app') })).map(x => x.dir).sort(), [join(empty, 'app'), join(tree, 'app')])
  assert.deepEqual((await findWorktrees({ page: join(tree, 'docs/page.html') })).map(x => x.page).sort(), [join(empty, 'docs/page.html'), join(main, 'docs/page.html')])
  assert.deepEqual(await findWorktrees({ dir: base }), [])

  const asked = [], page = { id: 'one', name: 'One', port: 9181, page: join(main, 'docs/page.html') }, app = { ...server(), port: 9182, dir: join(main, 'app') }
  const { hub, make, save, configPath } = await setup(t, [page, app], { sync: async ports => { asked.push(ports); return new Map() } })
  writeFileSync(configPath, JSON.stringify({ tailscale: true, apps: [page, app] })); await hub.reload()
  const get = async path => JSON.parse((await ask(HUB, `/api/apps${path}`)).text)
  assert.deepEqual((await get('')).apps.map(x => x.worktrees), [2, 2])
  const list = await get('/one/worktrees'), found = list.find(x => x.version.branch === 'feature/new')
  assert.deepEqual([found.folder, found.missing, found.id, found.version.changed], [tree, false, null, true])
  assert.equal(list.find(x => x.version.branch === 'early').missing, true)

  const preview = (id, folder, headers = OURS) => ask(HUB, `/api/apps/${id}/preview?folder=${encodeURIComponent(folder)}`, { method: 'POST', headers })
  assert.equal((await preview('one', tree, {})).status, 403, 'other websites cannot open one')
  for (const folder of [base, main, empty, '/', join(tree, '..', 'main')]) assert.equal((await preview('one', folder)).status, 409, `${folder} is refused`)
  const opened = JSON.parse((await preview('one', tree)).text)
  assert.deepEqual([opened.id, opened.port, opened.partOf, opened.name], ['one--9183', 9183, 'one', 'feature/new'])
  assert.deepEqual(asked.at(-1), [9181, 9182, 9183], 'other devices get its address too')
  assert.equal((await ask(9183)).text, 'new page'); assert.equal((await ask(9181)).text, 'main page')
  assert.equal(JSON.parse((await preview('one', tree)).text).port, 9183, 'the same address every time')
  assert.equal((await get('/one/worktrees')).find(x => x.folder === tree).id, 'one--9183')
  assert.match((await ask(HUB, '/api/apps/one--9183/report')).text, /One \(feature\/new\)[^]*Worktree: /)

  await hub.close()
  const again = await make()
  t.after(() => again.close())
  assert.equal((await ask(9183)).text, 'new page', 'still there after a restart')
  git(main, 'worktree', 'remove', '--force', tree); await again.tick()
  await assert.rejects(ask(9183)); assert.equal((await get('')).apps.length, 2)

  // A variation has worktrees of its own, one level further in.
  git(main, 'worktree', 'add', '-q', tree, 'feature/new')
  save([app, { ...page, partOf: 'srv' }]); await again.reload()
  assert.equal(JSON.parse((await preview('one', tree)).text).partOf, 'one')
  assert.deepEqual((await get('')).apps.map(x => x.partOf), [undefined, 'srv', 'one'])

  // A server runs its own command in the worktree, and says so when only its dependencies are missing.
  save([app]); await again.reload()
  const { port, id } = JSON.parse((await preview('srv', tree)).text)
  assert.equal(JSON.parse((await ask(port)).text).url, '/')
  writeFileSync(join(tree, 'app/server.cjs'), 'process.exit(1)')
  await ask(HUB, `/api/apps/${id}/restart`, { method: 'POST', headers: OURS })
  assert.match(await until(async () => (await get('')).apps[1].error), /dependencies are not installed/)
  await ask(HUB, `/api/apps/${id}/stop`, { method: 'POST', headers: OURS })
})
