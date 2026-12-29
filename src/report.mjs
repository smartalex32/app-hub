import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WINDOWS } from './platform.mjs'

const file = join(dirname(fileURLToPath(import.meta.url)), '..', WINDOWS ? 'hub.cmd' : 'hub'), HUB = file.includes(' ') ? `"${file}"` : file

// What an agent needs to start on an app, to copy and paste.
export function report({ id, page, dir, run, worktree, url }, { name, error, version, log }) {
  const output = log.length > 4000 ? log.slice(-4000).replace(/^.*\n/, '') : log
  return [
    error ? `${name} has a problem in App Hub. Find the cause and fix it.` : `This is about ${name}, which I opened in App Hub.`,
    '',
    ...error ? [`Error: ${error}`] : [],
    ...page ? [`Page: ${page}`] : run ? [`Folder: ${dir}`, `Command: ${run}`] : [],
    ...url ? [`Live site: ${url}`] : [],
    ...worktree ? [`Worktree: ${worktree}`] : [],
    ...version ? [`Git: ${version.branch}${version.subject && `, last commit "${version.subject}"`}${version.changed ? ', with uncommitted changes' : ''}`] : [],
    ...!run ? [] : [
      '',
      'App Hub puts a free port in {port} and in the PORT variable.',
      `To start it again: ${HUB} restart ${id}`,
      `Then look with: ${HUB} list, and ${HUB} log ${id}`,
      '',
      'Last output:',
      output.trim() || '(none)',
    ],
  ].join('\n')
}
