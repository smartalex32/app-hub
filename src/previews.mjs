import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { FIRST_PORT, LAST_PORT } from './config.mjs'

// Worktrees that were opened from the hub, kept in a file so their addresses survive a restart.
// A preview runs its app's own command, in the same place inside the worktree.
export function createPreviews(path, lastPort = LAST_PORT) {
  let saved = { next: lastPort, list: [] }
  try { saved = JSON.parse(readFileSync(path, 'utf8')) } catch {}
  const save = () => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, JSON.stringify(saved)) }
  const gone = item => !existsSync(join(item.folder, '.git'))
  return {
    find: (app, folder) => saved.list.find(item => item.app === app && item.folder === folder),
    stale: () => saved.list.some(gone),
    // Counts down and starts over at the end, because an address used again soon would show the browser saves of another worktree.
    async add(app, worktree, usable) {
      for (let tries = lastPort - FIRST_PORT; tries >= 0; tries--) {
        const port = saved.next
        saved.next = port > FIRST_PORT ? port - 1 : lastPort
        if (!await usable(port)) continue
        saved.list.push({ app: app.id, from: app.dir ?? app.page, port, ...worktree })
        return save()
      }
      throw new Error('Every address is in use.')
    },
    // As apps, without those whose worktree is gone or whose app changed places.
    apps(list) {
      const before = saved.list.length, ports = new Set(list.map(app => app.port)), result = []
      saved.list = saved.list.filter(item => {
        const app = list.find(app => app.id === item.app)
        if (!app || (app.dir ?? app.page) !== item.from || ports.has(item.port) || gone(item)) return false
        result.push({ ...app, id: `${app.id}--${item.port}`, port: item.port, note: '', alwaysOn: false, dir: item.dir, page: item.page, partOf: app.id, url: undefined, worktree: item.folder, mainDir: app.dir })
        return true
      })
      if (saved.list.length !== before) save()
      return result
    },
  }
}
