import { execFile, spawn } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { promisify } from 'node:util'

export const WINDOWS = process.platform === 'win32', MAC = process.platform === 'darwin'
export const run = async (file, args, options) => (await promisify(execFile)(file, args, { timeout: 15_000, maxBuffer: 32e6, windowsHide: true, ...options })).stdout
export const powershell = (script, options) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8;$ProgressPreference='SilentlyContinue';${script}`], { timeout: 30_000, ...options })

const sleep = ms => new Promise(done => setTimeout(done, ms))

// Runs a command line in the system's shell. On macOS and Linux it leads its own group, so everything it starts can be stopped with it.
export const spawnShell = (command, options) => WINDOWS
  ? spawn(command, { ...options, shell: true, windowsHide: true })
  : spawn('/bin/sh', ['-c', command], { ...options, detached: true })

export const signalGroup = (pid, name) => { if (!WINDOWS) try { process.kill(-pid, name) } catch {} }
const alive = pid => { try { process.kill(WINDOWS ? pid : -pid, 0); return true } catch (error) { return error.code === 'EPERM' } }

// Dev servers start children of their own, so always stop all of them.
export async function killTree(pid, grace = 5000) {
  // Windows has no polite signal for programs without a window.
  if (WINDOWS) await run('taskkill.exe', ['/pid', String(pid), '/T', '/F']).catch(() => {})
  else signalGroup(pid, 'SIGTERM')
  for (const end = Date.now() + grace; Date.now() < end && alive(pid);) await sleep(50)
  signalGroup(pid, 'SIGKILL')
}

// Tells a process apart from a later one that was given the same number. Empty when it is gone.
export async function processStart(pid) {
  try {
    if (WINDOWS) return (await powershell(`(Get-Process -Id ${+pid}).StartTime.ToFileTimeUtc()`)).trim()
    if (MAC) return (await run('/bin/ps', ['-o', 'lstart=', '-p', String(pid)])).trim()
    const stat = readFileSync(`/proc/${+pid}/stat`, 'utf8')
    return `${readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim()} ${stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]}`
  } catch { return '' }
}

// What to stop when the hub was killed and could not do it itself: a list of { pid, started }.
// Elsewhere the group is enough. Windows ends the shell together with the hub but not what the shell started, so note each one.
export async function family(pid) {
  if (!WINDOWS) return [{ pid, started: await processStart(pid) }]
  const said = await powershell(`$all=Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId;$ids=@(${+pid});for($i=0;$i -lt $ids.Count;$i++){$up=$ids[$i];$ids+=@($all|Where-Object{$_.ParentProcessId -eq $up -and $ids -notcontains $_.ProcessId}|ForEach-Object{$_.ProcessId})};Get-Process -Id $ids -ErrorAction SilentlyContinue|ForEach-Object{'{0} {1}' -f $_.Id,$_.StartTime.ToFileTimeUtc()}`).catch(() => '')
  const found = [...said.matchAll(/^(\d+) (\d+)/gm)].map(([, id, started]) => ({ pid: +id, started }))
  // A process older than its parent only has the number of a parent that ended long ago.
  const root = found.find(item => item.pid === pid)
  return root ? found.filter(item => BigInt(item.started) >= BigInt(root.started)) : []
}

const searchPath = () => (process.env.PATH ?? process.env.Path ?? '').split(delimiter).filter(Boolean)
export const findProgram = (name, extra = []) => [...searchPath().map(folder => join(folder, WINDOWS ? `${name}.exe` : name)), ...extra].find(existsSync) ?? null

// Homebrew and others keep Node in a folder named after its version. Prefer the link to it that survives updates.
export function stableNode() {
  const same = path => { try { return realpathSync(path) === realpathSync(process.execPath) } catch { return false } }
  return searchPath().filter(lasting).map(folder => join(folder, WINDOWS ? 'node.exe' : 'node')).find(same) ?? process.execPath
}
// Some tools add folders to PATH that only live as long as one terminal.
const lasting = folder => folder.startsWith('/') !== WINDOWS && !/fnm_multishells|node_modules|^\/(private\/)?(tmp|run|var\/(folders|run))\//.test(folder)

// The PATH a new terminal has. The current one may hold folders that only an agent or editor session uses.
export async function lastingPath() {
  const { HOME, USER, LOGNAME, SHELL = '/bin/sh', LANG = 'C.UTF-8' } = process.env
  const said = await run(SHELL, ['-l', '-i', '-c', 'env'], { env: { HOME, USER, LOGNAME, SHELL, LANG, TERM: 'dumb', PATH: '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin' }, timeout: 10_000 }).catch(() => '')
  const folders = /^PATH=(.+)$/m.exec(said)?.[1].split(':') ?? searchPath()
  return [...new Set([...folders.filter(lasting), dirname(stableNode()), '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(':')
}
