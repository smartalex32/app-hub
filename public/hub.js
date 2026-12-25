const $ = id => document.getElementById(id)
const STATES = { ready: 'Ready', asleep: 'Asleep, starts when opened', starting: 'Starting', running: 'Running', crashed: 'Crashed' }
const cards = new Map(), worktrees = new Map()
let apps = [], shown = null, report = null, system = null, usage = null

// Names and messages are only ever added as text, never as HTML.
const el = (tag, props = {}, ...kids) => { const node = Object.assign(document.createElement(tag), props); node.append(...kids); return node }
const setText = (node, text) => { if (node.textContent !== text) node.textContent = text }
const address = app => `${location.protocol}//${location.hostname}:${app.port}/`
const ago = time => {
  const minutes = Math.max(0, Math.floor((Date.now() - time) / 60_000)), hours = Math.floor(minutes / 60), days = Math.floor(hours / 24)
  return days >= 60 ? `${Math.floor(days / 30)} months ago` : days >= 2 ? `${days} days ago` : hours >= 1 ? `${hours} h ago` : minutes >= 1 ? `${minutes} min ago` : 'just now'
}
// Apps with a card of their own. The others are variations, inside the details of the app they belong to.
const mains = () => apps.filter(app => !app.partOf)
const partsOf = main => apps.filter(app => app.partOf === main.id)
const othersOf = app => partsOf(app).filter(part => !part.worktree).length + (app.worktrees ?? 0)
const DOTS = '<svg width="22" height="22" viewBox="0 0 22 22" fill="currentColor" aria-hidden="true"><path d="M4 8.5L6.5 11 4 13.5 1.5 11zM11 8.5l2.5 2.5-2.5 2.5L8.5 11zM18 8.5l2.5 2.5-2.5 2.5-2.5-2.5z"/></svg>'
const versionParts = ({ branch, at, changed }, edits = 'edited since') => [branch, at ? ago(at) : 'no commits yet', at && changed && edits].filter(Boolean)
const RINGS = '<svg viewBox="0 0 84 84" aria-hidden="true"><circle cx="42" cy="42" r="40" stroke-width="2.5" stroke-dasharray="52 10.8"/></svg><svg viewBox="0 0 84 84" aria-hidden="true"><circle cx="42" cy="42" r="35.5" stroke-width="1"/></svg>'

// A dark drawing on a clear background would vanish here, so it gets a light plate.
function needsPlate(img) {
  const size = 24, pen = Object.assign(document.createElement('canvas'), { width: size, height: size }).getContext('2d')
  pen.drawImage(img, 0, 0, size, size)
  const { data } = pen.getImageData(0, 0, size, size)
  let solid = 0, light = 0
  for (let i = 0; i < data.length; i += 4) { const a = data[i + 3] / 255; solid += a; light += a * (data[i] * .3 + data[i + 1] * .59 + data[i + 2] * .11) }
  return solid > 0 && solid < size * size * .75 && light / solid < 90
}

function emblem(app) {
  const letter = () => el('b', { textContent: [...app.name][0].toUpperCase(), ariaHidden: 'true' })
  const box = el('div', { className: 'emblem', innerHTML: RINGS })
  if (!app.icon) return box.append(letter()), box
  const img = el('img', { src: `/icons/${app.id}`, alt: '', draggable: false })
  img.onload = () => img.classList.toggle('plate', needsPlate(img))
  img.onerror = () => img.replaceWith(letter())
  box.append(img)
  return box
}

function makeCard(app) {
  const state = el('p'), version = el('p', { className: 'version' })
  const link = el('a', { href: app.list ? `#${app.id}` : address(app), textContent: app.name })
  const more = el('button', { className: 'more', innerHTML: `<span></span>${DOTS}`, onclick: () => open(app.id) })
  const text = el('div', {}, el('h2', {}, link), ...(app.note ? [el('p', { className: 'note', textContent: app.note })] : []), state, version)
  const node = el('article', {}, el('div', { className: 'in' }, emblem(app), text, more))
  // A list has nothing of its own to open, so its card shows what is inside.
  if (app.list) { link.role = 'button'; link.onclick = event => { event.preventDefault(); open(app.id) } }
  else link.onclick = event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return
    node.classList.add('launch')
    setTimeout(() => node.classList.remove('launch'), 5000)
  }
  node.onpointermove = event => {
    if (!tilts.matches) return
    const box = node.getBoundingClientRect()
    node.style.transform = `rotateY(${((event.clientX - box.x) / box.width - .5) * 7}deg) rotateX(${(.5 - (event.clientY - box.y) / box.height) * 7}deg)`
  }
  node.onpointerleave = () => { node.style.transform = '' }
  return { node, state, version, more }
}
const tilts = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)')

// Cards are updated in place, so rings keep turning and focus stays put.
function drawCards() {
  const nodes = mains().map((app, i) => {
    const key = JSON.stringify([app.name, app.note, app.port, app.icon, app.list])
    let card = cards.get(app.id)
    if (card?.key !== key) cards.set(app.id, card = { ...makeCard(app), key })
    const parts = partsOf(app), others = othersOf(app), broken = parts.some(part => part.error)
    const bad = app.error && app.state !== 'crashed', mood = bad || (app.list && broken) ? 'crashed' : app.state
    const says = bad ? app.error : app.list ? `${others} ${others === 1 ? 'app' : 'apps'}` : STATES[app.state]
    if (card.mood !== mood + says) {
      card.mood = mood + says
      card.node.className = `card ${mood}${mood === 'crashed' ? ' bad' : ''}`
      card.state.className = `state ${mood}`
      card.state.replaceChildren(el('i'), el('span', { textContent: says }))
    }
    const facts = app.version ? versionParts(app.version) : []
    if (card.facts !== facts.join()) {
      card.facts = facts.join()
      card.version.replaceChildren(...facts.map((text, i) => el('span', { textContent: i < facts.length - 1 ? `${text} · ` : text })))
      card.version.hidden = !facts.length
    }
    const label = `${app.name} details${others && !app.list ? `, ${others} ${others === 1 ? 'variation' : 'variations'}` : ''}`
    if (card.more.ariaLabel !== label) card.more.ariaLabel = label
    setText(card.more.firstChild, others && !app.list ? String(others) : '')
    card.more.classList.toggle('crashed', broken)
    card.node.style.setProperty('--i', Math.min(i, 8))
    return card.node
  })
  for (const id of cards.keys()) if (!apps.some(app => app.id === id)) cards.delete(id)
  if (!nodes.length) nodes.push(el('p', { className: 'empty' }, 'No apps yet. On the computer that runs the hub, add one with ', el('code', { textContent: './hub add' }), '.'))
  const box = $('apps')
  if (nodes.length !== box.children.length || nodes.some((node, i) => node !== box.children[i])) box.replaceChildren(...nodes)
}

// One piece of the reactor per app, in the same order as the cards.
function drawReactor() {
  const at = (turn, r) => `${200 + r * Math.sin(turn * 2 * Math.PI)} ${200 - r * Math.cos(turn * 2 * Math.PI)}`
  const apps = mains(), count = Math.max(apps.length, 1), r = 132, gap = count > 1 ? Math.min(.012, .2 / count) : .012
  const box = $('segments')
  if (box.childElementCount !== count) box.innerHTML = Array.from({ length: count }, (_, i) => `<path d="M${at(i / count + gap, r)}A${r} ${r} 0 ${1 / count - 2 * gap > .5 ? 1 : 0} 1 ${at((i + 1) / count - gap, r)}"/>`).join('')
  const mood = app => app.error ? 'crashed' : app.state
  ;[...box.children].forEach((path, i) => path.setAttribute('class', apps[i] ? mood(apps[i]) : ''))
  const bad = apps.filter(app => app.error).length, good = apps.length - bad
  $('count').className = bad ? 'bad' : ''
  setText($('count').firstChild, String(bad || good))
  setText($('count').lastChild, bad ? (bad === 1 ? 'needs attention' : 'need attention') : good === 1 ? 'app ready' : 'apps ready')
}

const percent = share => share > 0 && share < .0005 ? 'under 0.1%' : `${share > 0 && share < .0995 ? (share * 100).toFixed(1) : Math.round(share * 100)}%`
const size = bytes => bytes >= 2 ** 30 ? `${(bytes / 2 ** 30).toFixed(1)} GB` : `${Math.round(bytes / 2 ** 20)} MB`
const WORDS = { normal: '', high: 'high', critical: 'critical' }

function drawSystem() {
  for (const kind of ['cpu', 'memory']) {
    const part = system[kind], meter = $(`m-${kind}`), arc = $(`a-${kind}`)
    meter.className = `meter ${part?.level ?? ''}`
    arc.setAttribute('class', `arc ${part?.level ?? ''}`)
    arc.setAttribute('stroke-dasharray', `${(part?.share ?? 0) * 100} 100`)
    setText(meter.querySelector('b'), part ? `${Math.round(part.share * 100)}%` : 'Unknown')
    setText(meter.querySelector('em'), WORDS[part?.level] ?? '')
    meter.querySelector('.bar i').style.transform = `scaleX(${part?.share ?? 0})`
  }
  const hours = Math.floor(system.uptime / 3600)
  setText($('m-up'), hours >= 48 ? `${Math.floor(hours / 24)} days` : hours ? `${hours} h` : `${Math.floor(system.uptime / 60)} min`)
  setText($('m-time'), new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))
}

const ADVICE = {
  cpu: { high: ' The computer is busy, so apps may be slower.', critical: ' The computer is almost fully busy, so apps will be slow.' },
  memory: { high: ' Memory is getting tight.', critical: ' Memory is almost full, so apps may slow down or close.' },
}
function drawUsage() {
  const part = system?.[usage]
  if (!usage || !part) return
  $('usage').className = part.level
  setText($('u-name'), usage === 'cpu' ? 'CPU' : 'Memory')
  setText($('u-now'), (usage === 'cpu' ? `${Math.round(part.share * 100)}% in use.` : `${size(part.used)} of ${Math.round(part.total / 2 ** 30)} GB in use.`) + (ADVICE[usage][part.level] ?? ''))
  setText($('u-note'), usage === 'cpu' ? `100% means all ${part.cores} cores are busy. One busy core is ${percent(1 / part.cores)}.` : 'Files the system keeps in spare memory are not counted. It frees them when apps need room.')
}

async function loadUsage() {
  const kind = usage
  if (!kind) return
  const reply = await fetch(`/api/usage/${kind}`).catch(() => null)
  const list = reply?.ok ? await reply.json() : null
  if (usage !== kind) return
  const say = text => $('u-list').replaceChildren(el('li', { className: 'label', textContent: text }))
  if (!list) return say('Could not read the running programs.')
  if (!list.length) return say('Nothing is using much right now.')
  if ($('u-list').querySelectorAll('.bar').length !== list.length) $('u-list').replaceChildren(...list.map(() => el('li', {}, el('span', {}, el('strong'), el('small')), el('b'), el('i', { className: 'bar', ariaHidden: 'true' }, el('i')))))
  ;[...$('u-list').children].forEach((row, i) => {
    const { name, where, count, value } = list[i], [text, amount, bar] = row.children
    setText(text.firstChild, name)
    setText(text.lastChild, [where, count > 1 && `${count} processes`].filter(Boolean).join(', '))
    setText(amount, usage === 'cpu' ? percent(value) : size(value))
    bar.firstChild.style.transform = `scaleX(${value / list[0].value})`
  })
}
function openUsage(kind) {
  usage = kind
  $('u-list').replaceChildren(el('li', { className: 'label', textContent: 'Measuring' }))
  drawUsage(); $('usage').showModal(); loadUsage()
}
$('m-cpu').onclick = () => openUsage('cpu')
$('m-memory').onclick = () => openUsage('memory')
$('usage').onclose = () => { usage = null }
$('usage').onclick = event => { if (event.target === $('usage') || event.target.closest('[data-do=close]')) $('usage').close() }

function drawProblems(problems) {
  if ([...$('problems').children].map(p => p.textContent).join('\n') === problems.join('\n')) return
  $('problems').replaceChildren(...problems.map(text => el('p', { className: 'problem', textContent: text })))
}

// Variations with a place in apps.json come first, then the worktrees Git knows, the most recently changed on top.
function drawVariations(app) {
  const known = worktrees.get(app.id) ?? Array(app.worktrees).fill(null)
  const rows = [
    ...partsOf(app).filter(part => !part.worktree).map(part => ({ name: part.name, note: part.note, version: part.version, on: part })),
    ...known.map(tree => tree ? { name: tree.version?.branch ?? tree.folder.split(/[\\/]/).pop(), version: tree.version, on: apps.find(x => x.id === tree.id), folder: tree.folder, missing: tree.missing } : { name: '' }),
  ]
  $('d-variations').hidden = !rows.length && !app.list
  setText($('v-label'), !app.list ? 'Variations' : rows.length ? 'Apps' : 'This list is empty.')
  const list = $('v-list')
  while (list.children.length > rows.length) list.lastChild.remove()
  rows.forEach(({ name, note, version, on, folder, missing }, i) => {
    const about = missing ? 'The app is not in this worktree yet' : on?.error || note || (on?.list ? 'List' : version ? [...versionParts(version).slice(1), version.subject].filter(Boolean).join(' · ') : '')
    const key = JSON.stringify([app.id, name, about, on?.id, on?.port, on?.state, on && othersOf(on), missing])
    if (list.children[i]?.key === key) return
    const text = [el('strong', {}, el('i'), el('span', { textContent: name })), el('small', { textContent: about })]
    const mood = on?.error ? 'crashed' : on?.state ?? 'asleep'
    const go = on?.list ? el('button', { className: 'go', onclick: () => open(on.id) }, ...text)
      : on && !missing ? el('a', { className: 'go', href: address(on) }, ...text)
      : el('button', { className: 'go', disabled: missing || !name, onclick: event => openWorktree(app, folder, event.currentTarget) }, ...text)
    const row = Object.assign(el('li', { className: mood }, go, ...on ? [el('button', { className: 'more', ariaLabel: `${name} details`, innerHTML: `<span>${othersOf(on) || ''}</span>${DOTS}`, onclick: () => open(on.id) })] : []), { key })
    if (list.children[i]) list.children[i].replaceWith(row); else list.append(row)
  })
}

// The hub gives a worktree an address the first time it is opened.
async function openWorktree(app, folder, button) {
  const say = text => { button.lastChild.textContent = text }
  button.disabled = true
  say('Opening')
  const reply = await fetch(`/api/apps/${app.id}/preview?folder=${encodeURIComponent(folder)}`, { method: 'POST', headers: { 'x-app-hub': '1' } }).catch(() => null)
  if (reply?.ok) location.href = address(await reply.json())
  else { say(await reply?.text() ?? 'The hub is not answering.'); button.disabled = false }
}

function drawDetails() {
  const app = apps.find(x => x.id === shown)
  if (!app) return $('details').open && $('details').close()
  const main = apps.find(x => x.id === app.partOf)
  $('d-back').hidden = !main
  if (main) setText($('d-back'), main.name)
  setText($('d-name'), app.name)
  $('d-state').hidden = $('d-facts').hidden = $('d-buttons').hidden = !!app.list
  $('d-state').className = `state ${app.state}`
  $('d-state').replaceChildren(el('i'), STATES[app.state])
  $('d-error').textContent = app.error ?? ''
  $('d-error').hidden = !app.error
  drawVariations(app)
  const { version } = app
  const git = !version ? [] : [['Git', versionParts(version, 'uncommitted changes').join(' · ')], ...version.subject ? [['Last commit', version.subject]] : []]
  const since = app.since ? [[app.page ? 'File changed' : 'Started', ago(app.since)]] : []
  const facts = app.page ? [['Address', address(app)], ['File', app.page]]
    : [['Address', address(app)], ['Folder', app.dir], ['Command', app.run], ['Sleeps', app.alwaysOn ? 'Never, always on' : `After ${app.idleMinutes} minutes without use`]]
  $('d-facts').replaceChildren(...[...facts, ...since, ...git].flatMap(([name, value]) => [el('dt', { textContent: name }), el('dd', { textContent: value })]))
  $('d-output').hidden = !app.run
  const up = ['running', 'starting'].includes(app.state)
  for (const button of $('d-buttons').children) if (button !== $('d-copy')) button.hidden = !!app.page || (button.dataset.do === 'start') === up
}

async function refresh() {
  try {
    const data = await (await fetch('/api/apps')).json()
    apps = data.apps; system = data.system
    drawProblems(data.problems); drawCards(); drawReactor(); drawSystem(); drawDetails(); drawUsage(); loadUsage()
    const app = apps.find(x => x.id === shown)
    if (!app || app.list) return
    // Read ahead, because a phone only lets a page copy text at the moment of the tap.
    const text = await (await fetch(`/api/apps/${app.id}/report`)).text()
    if (shown === app.id) report = text
    if (app.worktrees) {
      worktrees.set(app.id, await (await fetch(`/api/apps/${app.id}/worktrees`)).json())
      if (shown === app.id) drawVariations(app)
    }
    if (!app.page) {
      const text = await (await fetch(`/api/apps/${app.id}/log`)).text() || 'Nothing yet.'
      const log = $('d-log'), atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 40
      if (shown === app.id && log.textContent !== text) { log.textContent = text; if (atEnd) log.scrollTop = log.scrollHeight }
    }
  } catch { drawProblems(['The hub is not answering. It may be restarting, or this device may be off Tailscale.']) }
}

// Reloads only once the hub answers, because the Home Screen app has no way back from a failed page.
$('reload').onclick = async () => {
  $('reload').classList.add('busy')
  const reply = await fetch('/', { cache: 'no-store', signal: AbortSignal.timeout(8000) }).catch(() => null)
  if (reply?.ok) return location.reload()
  $('reload').classList.remove('busy')
  refresh()
}

async function copyReport() {
  if (!report) return
  const button = $('d-copy')
  const copied = await navigator.clipboard.writeText(report).then(() => true, () => false)
  button.textContent = copied ? 'Copied' : 'Could not copy'
  clearTimeout(copyReport.timer)
  copyReport.timer = setTimeout(() => { button.textContent = 'Copy for agent' }, 2000)
}

function open(id) {
  shown = id
  report = null
  $('d-log').textContent = ''
  drawDetails()
  if (!$('details').open) $('details').showModal()
  $('details').scrollTop = 0
  refresh()
}
$('details').onclose = () => { shown = null }
$('details').onclick = async event => {
  if (event.target === $('details')) return $('details').close()
  const what = event.target.closest('[data-do]')?.dataset.do
  if (what === 'close') return $('details').close()
  if (what === 'back') return open(apps.find(app => app.id === shown).partOf)
  if (what === 'copy') return copyReport()
  if (what) { await fetch(`/api/apps/${shown}/${what}`, { method: 'POST', headers: { 'x-app-hub': '1' } }).catch(() => {}); refresh() }
}

try {
  if (!sessionStorage.booted) {
    sessionStorage.booted = 1
    document.body.classList.add('boot')
    setTimeout(() => document.body.classList.remove('boot'), 2500)
  }
} catch {}
refresh()
setInterval(() => { if (!document.hidden) refresh() }, 2500)
addEventListener('pageshow', () => { document.querySelectorAll('.launch').forEach(node => node.classList.remove('launch')); refresh() })
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh() })
