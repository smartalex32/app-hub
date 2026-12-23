import { cpus, freemem, totalmem, uptime } from 'node:os'
import { MAC, run } from './platform.mjs'
import { processes } from './processes.mjs'

const CORES = cpus().length
const LIST = 6

export const level = (share, high, critical) => share >= critical ? 'critical' : share >= high ? 'high' : 'normal'

// Keeps an answer for a moment, so several open pages cost no more than one.
const remember = (ms, job) => {
  let at = 0, answer
  return () => {
    if (Date.now() - at >= ms) { at = Infinity; answer = job().finally(() => { at = Date.now() }) }
    return answer
  }
}

// Processor use over the last ten seconds, so a short spike does not flash red.
const readings = []
function readCpu() {
  let busy = 0, total = 0
  for (const { times } of cpus()) { const all = Object.values(times).reduce((a, b) => a + b); total += all; busy += all - times.idle }
  readings.push({ busy, total })
  if (readings.length > 6) readings.shift()
}
readCpu()
setInterval(readCpu, 2000).unref()
function cpu() {
  if (readings.length < 2) readCpu()
  const first = readings[0], last = readings.at(-1)
  const share = last.total > first.total ? (last.busy - first.busy) / (last.total - first.total) : 0
  return { share, level: level(share, .7, .9), cores: CORES }
}

// The same sum as "Memory Used" in Activity Monitor: apps, plus what macOS holds, plus compressed memory.
export function parseMemory(vmStat, pressure, total) {
  const pageSize = +/page size of (\d+)/.exec(vmStat)[1]
  const pages = name => +new RegExp(`^${name}:\\s+(\\d+)`, 'm').exec(vmStat)[1]
  const used = pageSize * (pages('Anonymous pages') - pages('Pages purgeable') + pages('Pages wired down') + pages('Pages occupied by compressor'))
  const share = used / total
  // macOS reports its own memory pressure: 1 is fine, 2 is a warning, 4 is critical.
  return { used, total, share, level: pressure >= 4 ? 'critical' : pressure >= 2 && share < .95 ? 'high' : level(share, .8, .95) }
}
const memory = remember(2000, async () => {
  if (!MAC) {
    const total = totalmem(), used = total - freemem()
    return { used, total, share: used / total, level: level(used / total, .8, .95) }
  }
  const [stat, pressure] = await Promise.all([run('/usr/bin/vm_stat', []), run('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'])])
  return parseMemory(stat, +pressure, totalmem())
})

export async function systemStatus() {
  return { cpu: cpu(), memory: await memory().catch(() => null), uptime: uptime() }
}

const base = path => path.split(/[\\/]/).pop()
const KNOWN = [
  ['macOS itself', /^(kernel_task|launchd)$/], ['Screen drawing', /^WindowServer$/], ['Sound', /^coreaudiod$/], ['Time Machine', /^backupd/],
  ['Spotlight search', /^(mds|mds_stores|mdworker.*|corespotlightd|spotlightknowledged.*)$/], ['Photos analysis', /^(mediaanalysisd|photoanalysisd|photolibraryd)$/],
  ['Software updates', /^(softwareupdated|mobileassetd)$/], ['Security checks', /^(XprotectService|syspolicyd|trustd)$/], ['Apple Intelligence', /^TGOnDeviceInference/],
  ['Windows itself', /^(System|Registry|Memory Compression|csrss|smss|wininit|winlogon|services|lsass|svchost)$/], ['Screen drawing', /^dwm$/], ['File Explorer', /^explorer$/], ['Windows Defender', /^MsMpEng$/], ['Search', /^Search(Indexer|Host|App)$/],
  ['Claude Code', /^claude$/], ['Codex', /^codex$/], ['T3 Code', /^t3$/],
]
const RUNTIME = /^(node|bun|deno|python[\d.]*|ruby|java|php|perl|bash|zsh|sh)$/i
const VAGUE = /^(index|main|cli|server|start|app|run|dev)$/i

// What a script is called: "expo" says more than "node".
function scriptName(args) {
  // The program's own path comes first, in quotes when it has spaces.
  const words = args.replace(/^("[^"]*"|\S+)\s*/, '').replaceAll('"', '').split(' '), module = words.indexOf('-m')
  const script = module >= 0 ? words[module + 1] : words.find(word => word && !word.startsWith('-'))
  if (!script) return null
  const pack = [...script.matchAll(/node_modules[\\/](?!\.bin)((?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/g)].at(-1)
  if (pack) return pack[1].replace('\\', '/')
  const name = module >= 0 ? script : base(script).replace(/\.\w+$/, '')
  return VAGUE.test(name) ? null : name
}

// Folders people commonly keep their projects in. The one inside is the project's name.
const PROJECT = /[\\/](?:repos|projects|worktrees|code|git|workspaces?|sites|developer)[\\/]([^\\/]+)/i

export function nameOf({ pid, pgid, path, args, folder }, hubApps = new Map(), hubPid = process.pid) {
  if (pid === hubPid) return { name: 'App Hub', where: 'This page' }
  if (hubApps.has(pgid)) return { name: hubApps.get(pgid), where: 'Opened from this hub' }
  const file = base(path).replace(/\.exe$/i, '')
  const known = KNOWN.find(([, pattern]) => pattern.test(file))
  const project = PROJECT.exec(folder ?? '')?.[1]
  if (known) return { name: known[0], where: project ?? '' }
  const bundle = /^\/.*?([^/]+)\.app\//.exec(path)?.[1]
  if (bundle && bundle !== 'Python') return { name: bundle, where: '' }
  return { name: (RUNTIME.test(file) && scriptName(args)) || file, where: project ?? '' }
}

// One line per app: a browser's many helpers count together.
export function group(processes, hubApps, limit = LIST) {
  const groups = new Map()
  for (const item of processes) {
    const { name, where } = nameOf(item, hubApps), key = `${name}\n${where}`
    const entry = groups.get(key) ?? { name, where, value: 0, count: 0 }
    entry.value += item.value; entry.count++
    groups.set(key, entry)
  }
  return [...groups.values()].sort((a, b) => b.value - a.value).slice(0, limit)
}

const recentProcesses = remember(2000, processes)

// Windows has no process groups, so look for the hub's app among the parents.
function ownerOf(item, parents, hubApps) {
  let pid = item.pid
  for (let steps = 0; pid && steps < 20; steps++) { if (hubApps.has(pid)) return pid; pid = parents.get(pid) }
}

// The biggest users of 'cpu' (as a share of the whole computer) or 'memory' (in bytes).
export async function biggest(kind, hubApps, limit) {
  const all = await recentProcesses(), parents = new Map(all.map(item => [item.pid, item.ppid]))
  const list = all.map(item => ({ ...item, pgid: item.pgid ?? ownerOf(item, parents, hubApps), value: kind === 'cpu' ? item.cpu / 100 / CORES : item.memory }))
  return group(list, hubApps, limit).filter(item => item.value >= (kind === 'cpu' ? .0001 : 2 ** 20))
}
