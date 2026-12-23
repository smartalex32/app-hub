import { readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { cpus } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { MAC, WINDOWS, powershell, run } from './platform.mjs'

const CORES = cpus().length
const SIZE = { B: 1, K: 2 ** 10, M: 2 ** 20, G: 2 ** 30, T: 2 ** 40 }

// top prints one table per sample, and only the last one has real processor figures.
export const parseTop = text => text.slice(text.lastIndexOf('\nPID ')).split('\n').flatMap(line => {
  const [, pid, ppid, cpu, size, unit, command] = /^(\d+)\*?\s+(\d+)\s+([\d.]+)\s+(\d+)([BKMGT])[+-]?\s+(.+?)\s*$/.exec(line) ?? []
  return pid ? [{ pid: +pid, ppid: +ppid, cpu: +cpu, memory: size * SIZE[unit], command }] : []
})
const column = text => new Map(text.split('\n').flatMap(line => { const [, pid, rest] = /^\s*(\d+)\s+(.*?)\s*$/.exec(line) ?? []; return pid ? [[+pid, rest]] : [] }))

async function onMac() {
  const rows = parseTop(await run('/usr/bin/top', ['-l', '2', '-s', '1', '-stats', 'pid,ppid,cpu,mem,command'])).filter(row => !(row.ppid === process.pid && row.command === 'top'))
  const [paths, args, groups] = (await Promise.all(['comm', 'args', 'pgid'].map(field => run('/bin/ps', ['-Awwo', `pid=,${field}=`])))).map(column)
  const list = rows.map(row => ({ ...row, path: paths.get(row.pid) ?? row.command, args: args.get(row.pid) ?? '', pgid: +groups.get(row.pid) }))
  // The working folder tells which project a dev server or agent belongs to. macOS's own processes have none worth showing.
  const ask = list.filter(item => paths.has(item.pid) && !/^\/(System|usr|Library|Applications|sbin)\//.test(item.path)).map(item => item.pid)
  // lsof reports failure when any one process has ended, but still prints the rest.
  const folders = ask.length ? await run('/usr/sbin/lsof', ['-nPw', '-a', '-d', 'cwd', '-Fpn', '-p', ask.join()]).catch(error => error.stdout ?? '') : ''
  const folder = new Map([...folders.matchAll(/^p(\d+)\nfcwd\nn(.*)$/gm)].map(([, pid, path]) => [+pid, path]))
  return list.map(item => ({ ...item, folder: folder.get(item.pid) }))
}

// The fields after the name, which is in brackets and may itself contain spaces and brackets.
export function parseStat(text) {
  const fields = text.slice(text.lastIndexOf(')') + 2).split(' ')
  return { command: text.slice(text.indexOf('(') + 1, text.lastIndexOf(')')), ppid: +fields[1], pgid: +fields[2], ticks: +fields[11] + +fields[12] }
}
async function onLinux() {
  const read = (pid, file) => { try { return readFileSync(`/proc/${pid}/${file}`, 'utf8') } catch { return '' } }
  const link = (pid, file) => { try { return readlinkSync(`/proc/${pid}/${file}`) } catch { return '' } }
  const sample = () => new Map(readdirSync('/proc').filter(name => /^\d+$/.test(name)).flatMap(pid => { const text = read(pid, 'stat'); return text ? [[+pid, parseStat(text)]] : [] }))
  // Guest time is already part of the first two numbers.
  const total = () => readFileSync('/proc/stat', 'utf8').split('\n')[0].trim().split(/\s+/).slice(1, 9).reduce((sum, value) => sum + +value, 0)
  const before = sample(), start = total()
  await sleep(1000)
  const after = sample(), passed = Math.max(1, total() - start)
  return [...after].map(([pid, item]) => ({
    pid, ...item, cpu: Math.max(0, item.ticks - (before.get(pid) ?? item).ticks) / passed * CORES * 100,
    // Only the memory that belongs to this process alone, so adding up a browser's helpers stays honest.
    memory: +(/^RssAnon:\s+(\d+)/m.exec(read(pid, 'status'))?.[1] ?? 0) * 1024,
    path: link(pid, 'exe').replace(/ \(deleted\)$/, '') || item.command, args: read(pid, 'cmdline').replaceAll('\0', ' ').trim(), folder: link(pid, 'cwd'),
  }))
}

async function onWindows() {
  const ask = "$q={Get-CimInstance Win32_Process|Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine,@{n='Time';e={[double]($_.KernelModeTime+$_.UserModeTime)}},@{n='Memory';e={[Math]::Min([double]$_.WorkingSetSize,[double]$_.PrivatePageCount)}}};"
  const { before, after, passed } = JSON.parse(await powershell(`${ask}$t=[Diagnostics.Stopwatch]::StartNew();$a=&$q;$m=$t.Elapsed.TotalSeconds;Start-Sleep 1;$n=$t.Elapsed.TotalSeconds;$b=&$q;@{before=@($a|Select-Object ProcessId,Time);after=@($b);passed=$n-$m}|ConvertTo-Json -Depth 4 -Compress`))
  const times = new Map(before.map(item => [item.ProcessId, item.Time]))
  // Process 0 is the time nothing was running. PowerShell is only here to do the measuring.
  return after.filter(item => item.ProcessId && !(item.ParentProcessId === process.pid && item.Name === 'powershell.exe')).map(item => ({
    pid: item.ProcessId, ppid: item.ParentProcessId, path: item.ExecutablePath ?? item.Name, args: item.CommandLine ?? '', memory: item.Memory,
    cpu: Math.min(CORES * 100, Math.max(0, item.Time - (times.get(item.ProcessId) ?? item.Time)) / 1e7 / passed * 100),
  }))
}

// cpu is the share of one core, in percent. memory is in bytes. Only macOS and Linux tell the group and the working folder.
export const processes = WINDOWS ? onWindows : MAC ? onMac : onLinux
