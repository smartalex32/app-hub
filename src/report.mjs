import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WINDOWS } from './platform.mjs'

const file = join(dirname(fileURLToPath(import.meta.url)), '..', WINDOWS ? 'hub.cmd' : 'hub'), HUB = file.includes(' ') ? `"${file}"` : file

// A problem in words an agent can start from, to copy and paste.
export function report({ config: { id, name, page, dir, run }, log }, error, version) {
  const output = log.length > 4000 ? log.slice(-4000).replace(/^.*\n/, '') : log
  return [
    `${name} has a problem in App Hub. Find the cause and fix it.`,
    '',
    `Error: ${error}`,
    ...page ? [`Page: ${page}`] : [`Folder: ${dir}`, `Command: ${run}`],
    ...version ? [`Git: ${version.branch}${version.subject && `, last commit "${version.subject}"`}${version.changed ? ', with uncommitted changes' : ''}`] : [],
    ...page ? [] : [
      '',
      'App Hub puts a free port in {port} and in the PORT variable.',
      `To try again: ${HUB} restart ${id}`,
      `Then look with: ${HUB} list, and ${HUB} log ${id}`,
      '',
      'Last output:',
      output.trim() || '(none)',
    ],
  ].join('\n')
}
