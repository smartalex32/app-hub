# Troubleshooting

Start with `./hub doctor` (`.\hub.cmd doctor` on Windows). It checks the setup and names the fix.

**"Another program uses port 9000"**
Move the hub with `./hub setup --port 9500`, or stop the other program.

**An app says "Nothing answered on port …"**
Its command ignores the port the hub gave it. Put `{port}` in the command, or make the app read the `PORT` variable. `./hub log ID` shows what the app printed.

**"command not found", but the command works in a terminal**
The hub uses the `PATH` a new terminal had when you installed it. Run `./hub install` to read it again. If the command comes from a version manager that only changes `PATH` inside a project folder, use the full path of the program in the app's `run` command.

**The hub stopped working after a Node.js update**
Version managers put each version in its own folder, and the old one may be gone. Run the setup script again.

**A card shows no Git branch**
The app's folder is not in a Git repository, or the hub cannot find `git`. Run `./hub install` after installing Git. In a very large project, Git may need more than the 5 seconds the hub gives it.

**A worktree is not in an app's details**
Only worktrees made with `git worktree` count, not separate clones. Add a clone with `./hub add` and `--part-of ID`. "The app is not in this worktree yet" means the folder or page is missing in that copy, for example because it was not built there.

**"Its dependencies are not installed in this worktree"**
Every worktree needs its own. Run the project's install command, such as `npm install`, in the worktree's folder.

**"The update was not loaded"**
You changed App Hub's own files, and Git does not overwrite them. `git status` lists them. Commit your changes on a branch of your own, or undo them, and run `./hub update` again.

**On Linux, the hub stops when I log out**
Run `loginctl enable-linger` once.

**On Linux, "no systemd user session"**
The system does not use systemd, or you are in a container. Run `./setup.sh --no-service` and start the hub with `npm start`, or with your own service manager. In WSL, turn on systemd in `/etc/wsl.conf`.

**On macOS, the hub is gone after a restart**
It starts when you log in. With FileVault on, nothing runs before that.

**On Windows, "hub" opens a file or is not found**
Write `.\hub.cmd` with the ending, in PowerShell too.

**On Windows, a program keeps running after its app crashed**
The hub stops everything an app started when it stops the app. If the app ends by itself, Windows does not tell which helpers belonged to it. End them in Task Manager.

**My phone cannot open the address**
Check that Tailscale is connected on both devices and signed in to the same account. Then run `./hub doctor` on the computer. The first visit can take some seconds while Tailscale gets a certificate.

**"Address port … is already used by something else in Tailscale"**
You use `tailscale serve` for something else on that port. The hub never replaces it. See what it is with `tailscale serve status`. For an app, you can give it another port in `apps.json`. The hub itself always uses 443.

**An app does not look right behind the hub**
Some dev servers refuse unknown origins for live reload. Allow your `ts.net` address in the app's settings, for example `allowedDevOrigins` in Next.js.
