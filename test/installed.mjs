// Checks a hub that was just set up on this computer, then uninstalls it. For CI and throwaway machines, not part of npm test.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), windows = process.platform === 'win32'
const hub = (...args) => {
  const out = execFileSync(windows ? 'cmd.exe' : join(root, 'hub'), windows ? ['/d', '/c', join(root, 'hub.cmd'), ...args] : args, { encoding: 'utf8' })
  console.log(`> hub ${args.join(' ')}\n${out}`)
  return out
}
const get = path => fetch(`http://localhost:${path}`).then(reply => reply.text(), () => null)
const until = async (what, check) => { for (const end = Date.now() + 40_000; Date.now() < end; await sleep(300)) { const answer = await check(); if (answer) return answer } assert.fail(`timed out: ${what}`) }
const usage = async kind => JSON.parse(await get(`9000/api/usage/${kind}`))

hub('doctor')
const dir = mkdtempSync(join(tmpdir(), 'hub app '))
writeFileSync(join(dir, 'index.html'), 'a page')
writeFileSync(join(dir, 'app.cjs'), "const all = Buffer.alloc(3e8, 1); require('http').createServer((q, r) => r.end('app ' + process.pid + ' ' + all.length)).listen(process.argv[2], '127.0.0.1')")
hub('add', '--name', 'Page', '--page', join(dir, 'index.html'))
hub('add', '--name', 'Server', '--dir', dir, '--run', 'node app.cjs {port}')
await until('page opens', async () => await get('9001') === 'a page')
const first = await until('server opens', async () => /^app \d+/.exec(await get('9002'))?.[0])
for (const kind of ['cpu', 'memory']) console.log(kind, await usage(kind))
assert.ok((await usage('memory')).some(item => item.name === 'Server' && item.value > 2e8), 'the app is recognised among the running programs')
const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args])
const tree = join(mkdtempSync(join(tmpdir(), 'trees-')), 'new look')
git('init', '-q'); git('add', '.'); git('commit', '-qm', 'First'); git('worktree', 'add', '-q', '-b', 'new-look', tree)
writeFileSync(join(tree, 'index.html'), 'a new page')
assert.match(hub('preview', 'page'), /new-look/)
const port = /localhost:(\d+)/.exec(hub('preview', 'page', tree))[1]
assert.equal(await get(port), 'a new page')
assert.equal(/localhost:(\d+)/.exec(hub('preview', 'page', 'new-look'))[1], port)
git('worktree', 'remove', '--force', tree)
await until('preview leaves with its worktree', async () => await get(port) === null)

hub('edit', 'server', '--note', 'Still running')
hub('list')
assert.throws(() => hub('log', 'nope'), 'a mistake gives an error code')

const { server: [{ pid }] } = JSON.parse(readFileSync(join(root, '.state/pids.json'), 'utf8'))
assert.ok(pid)
const own = execFileSync(process.execPath, ['--input-type=module', '-e', `import { processes } from ${JSON.stringify(new URL('../src/processes.mjs', import.meta.url).href)}; const all = await processes(); console.log(all.find(item => item.pid === ${pid}).ppid)`], { encoding: 'utf8' })
process.kill(+own, 'SIGKILL')
await until('hub stops', async () => await get('9000') === null)
const second = await until('hub comes back and starts the app again', async () => /^app \d+/.exec(await get('9002'))?.[0])
assert.notEqual(second, first)
assert.throws(() => process.kill(+first.slice(4), 0), 'the app of the killed hub was stopped')

hub('uninstall')
await until('hub is gone', async () => await get('9000') === null && await get('9002') === null)
await sleep(7000)
assert.equal(await get('9000'), null, 'it stays gone')
console.log('All good')
