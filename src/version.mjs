import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { folderOf } from './config.mjs'
import { run } from './platform.mjs'

const inGit = folder => existsSync(join(folder, '.git')) || (dirname(folder) !== folder && inGit(dirname(folder)))
// Takes no locks, because an agent may be using Git in the same folder right now. A project's own settings must not start a file watcher.
const git = (folder, ...args) => run('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', folder, ...args], { timeout: 5000 })

// What Git says about an app's project: { branch, changed, at, subject }. Null when it is not in Git.
export async function findVersion(app) {
  const folder = folderOf(app)
  if (!inGit(folder)) return null
  try {
    const [status, commit] = await Promise.all([
      git(folder, 'status', '--porcelain=v2', '--branch'),
      git(folder, 'log', '-1', '--no-show-signature', '--format=%ct %s').catch(() => ''), // fails before the first commit
    ])
    const lines = status.split('\n').filter(Boolean), head = name => lines.find(line => line.startsWith(`# branch.${name} `))?.slice(10 + name.length)
    const [, time, subject] = /^(\d+) (.*)/.exec(commit) ?? []
    const branch = head('head')
    return { branch: branch === '(detached)' ? head('oid').slice(0, 7) : branch, changed: lines.some(line => !line.startsWith('#')), at: time ? time * 1000 : null, subject: subject ?? '' }
  } catch { return null }
}
