import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { MAC, WINDOWS, killTree, lastingPath, processStart, run, stableNode } from './platform.mjs'

// Starts the hub at login and again after a crash, with what each system has for that. None of it needs an administrator.
// main is the path of main.mjs, and state is the hub's own folder for files it can lose.

const NAME = 'app-hub'
const quiet = (...args) => run(...args).catch(() => {})
const save = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text) }

const launchd = () => {
  const plist = join(homedir(), 'Library/LaunchAgents', `${NAME}.plist`), log = join(homedir(), 'Library/Logs', `${NAME}.log`), domain = `gui/${userInfo().uid}`
  const xml = text => `<string>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</string>`
  const stop = () => quiet('/bin/launchctl', ['bootout', '--wait', `${domain}/${NAME}`])
  return {
    file: plist, log,
    async install(main) {
      save(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key>${xml(NAME)}
  <key>ProgramArguments</key><array>${xml(stableNode())}${xml(main)}<string>serve</string></array>
  <key>WorkingDirectory</key>${xml(dirname(dirname(main)))}
  <key>EnvironmentVariables</key><dict><key>PATH</key>${xml(await lastingPath())}</dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key>${xml(log)}
  <key>StandardErrorPath</key>${xml(log)}
</dict></plist>
`)
      await stop()
      await run('/bin/launchctl', ['bootstrap', domain, plist])
    },
    async uninstall() { await stop(); rmSync(plist, { force: true }) },
  }
}

const systemd = () => {
  const unit = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'systemd/user', `${NAME}.service`)
  const plain = text => text.replaceAll('%', '%%'), quoted = text => `"${plain(text).replace(/["\\]/g, '\\$&')}"`
  const control = (...args) => run('systemctl', ['--user', ...args])
  return {
    file: unit, log: `journalctl --user -u ${NAME}`,
    async install(main) {
      try { await control('show-environment') } catch { throw new Error('This system has no systemd user session, so the hub cannot be started at login. Run "npm start" with a service manager of your choice instead.') }
      save(unit, `[Unit]
Description=App Hub

[Service]
ExecStart=${[stableNode(), main].map(path => quoted(path).replaceAll('$', '$$$$')).join(' ')} serve
WorkingDirectory=${plain(dirname(dirname(main)))}
Environment=${quoted(`PATH=${await lastingPath()}`)}
Restart=always
RestartSec=5
KillMode=mixed
TimeoutStopSec=20

[Install]
WantedBy=default.target
`)
      await control('daemon-reload')
      await control('enable', NAME)
      await control('restart', NAME)
      const linger = await run('loginctl', ['show-user', userInfo().username, '--property=Linger', '--value']).catch(() => '')
      if (linger.trim() !== 'yes') return 'It stops when you log out. To keep it running, also after a reboot: loginctl enable-linger'
    },
    async uninstall() {
      await quiet('systemctl', ['--user', 'disable', '--now', NAME])
      rmSync(unit, { force: true })
      await quiet('systemctl', ['--user', 'daemon-reload'])
    },
  }
}

// Windows: a sign-in entry starts a hidden program that keeps the hub running.
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const signIn = state => {
  const script = join(state, 'start.ps1'), keeper = join(state, 'keeper.json'), log = join(state, 'hub.log')
  const running = async () => { try { const { pid, started } = JSON.parse(readFileSync(keeper, 'utf8')); return started && await processStart(pid) === started ? pid : null } catch { return null } }
  const stop = async () => { const pid = await running(); if (pid) await killTree(pid) }
  return {
    file: script, log,
    async install(main) {
      const text = value => `'${value.replaceAll("'", "''")}'`
      // Without the mark at the start, Windows PowerShell misreads letters such as é in a path.
      save(script, `\ufeffStart-Process -WindowStyle Hidden -FilePath ${text(stableNode())} -ArgumentList ${text(`"${main}" keep-alive`)}\r\n`)
      const start = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script]
      const entry = `powershell.exe ${start.map(part => part.includes(' ') ? `"${part}"` : part).join(' ')}`
      if (entry.length > 260) throw new Error('The path to App Hub is too long for a Windows sign-in entry. Move the folder somewhere shorter.')
      await run('reg.exe', ['add', RUN_KEY, '/v', NAME, '/t', 'REG_SZ', '/d', entry, '/f'])
      await stop()
      await run('powershell.exe', start)
    },
    async uninstall() {
      await quiet('reg.exe', ['delete', RUN_KEY, '/v', NAME, '/f'])
      await stop()
      for (const path of [script, keeper]) rmSync(path, { force: true })
    },
    async keepAlive(main) {
      if (await running()) return
      save(keeper, JSON.stringify({ pid: process.pid, started: await processStart(process.pid) }))
      for (;;) {
        const out = openSync(log, existsSync(log) && statSync(log).size > 5e6 ? 'w' : 'a')
        const child = spawn(process.execPath, [main, 'serve'], { stdio: ['ignore', out, out], windowsHide: true })
        closeSync(out)
        await new Promise(done => child.once('exit', done).once('error', done))
        await sleep(5000)
      }
    },
  }
}

// { file, log, install(main), uninstall() }. install may return advice for the user.
export const service = state => WINDOWS ? signIn(state) : MAC ? launchd() : systemd()
