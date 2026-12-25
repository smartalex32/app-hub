# Set up App Hub for a user

Steps for a coding agent. Work through them in order, and move on only when a step's **Done when** holds. The user's computer is the one the hub will run on.

Commands are written for macOS and Linux. On Windows use `.\setup.cmd` for `./setup.sh` and `.\hub.cmd` for `./hub`.

To **update** an existing copy, run `./hub update` in its folder: it keeps the user's settings. If that command does not exist yet, run `git pull` and then `./setup.sh` without options. To **repair** one, run `./hub doctor`, apply the fix it names, and look in [troubleshooting.md](troubleshooting.md). Both are done when `./hub doctor` exits with code 0. The steps below are for a first setup.

## 1. Settle two choices

Ask both in one message, then continue:

- **Folder**: where App Hub should live, unless you are already in a clone the user wants to keep. The hub runs from this folder, so a temporary folder or a git worktree does not work. Suggest the folder that holds their other projects.
- **Other devices**: only this computer, or also the user's phone and other devices through Tailscale? With Tailscale, every device that can reach this computer in their network can open, start and stop the apps. Only this computer is the default.

**Done when** the user has answered both, or told you to choose. If you choose: only this computer.

## 2. Run setup

```sh
git clone https://github.com/smartalex32/app-hub.git && cd app-hub   # skip in an existing clone
./setup.sh --no-tailscale
```

Keep `--no-tailscale` here even if the user wants Tailscale: it stops setup from asking, and step 3 turns Tailscale on. If it reports:

- **Node.js is missing or too old**: tell the user it is needed and get their agreement. Then add `--install-node`, which uses Homebrew or winget, or follow the user's own version manager.
- **Another program uses the port**: add `--port 9500`, or another free port outside 9001 to 9199. Leave the other program alone.
- **No systemd user session**: add `--no-service`, start the hub with `npm start` in the background, and tell the user it will not start by itself.

**Done when** `./hub doctor` exits with code 0 and says the hub answers.

## 3. Turn on other devices

Only if the user chose Tailscale.

```sh
./hub tailscale on
```

Installing Tailscale, signing in, opening an approval link and `sudo` are the user's to do. Give them the exact link or command from the output, wait, and run it again.

Use Tailscale Serve only, which is what this command does. Tailscale Funnel and other tunnels would put the apps on the public internet.

**Done when** `./hub doctor` shows an `https://…ts.net` address.

## 4. Add the first app

Ask which project to start with, or suggest ones you can see. For each:

1. Find how it runs in its `package.json`, README or similar. A project that needs no server is a `--page`. For the rest, find how it takes a port. The README's [Add an app](../README.md#add-an-app) has the options and common commands.
2. Check that its dependencies are installed.
3. Add it, using the project's main folder:
   ```sh
   ./hub add --name "My App" --note "What it is" --dir /path/to/my-app --run "npm run dev -- --port {port}"
   ```
4. Start it and see that it answers:
   ```sh
   ./hub start my-app
   ./hub list
   curl -sS http://localhost:9001/
   ```
   If it crashed, `./hub log my-app` has the reason. To change an entry, use `./hub edit my-app` with the same options as `add`. It keeps the app's address.

**Done when** every app the user picked shows `running` or `ready` and its own page comes back from its address, or the user wants none yet.

## 5. Offer to keep it up to date

Ask whether you should add new projects to the hub in future. If yes, add this to the instructions you read in every project (for Claude Code `~/.claude/CLAUDE.md`, for Codex `~/.codex/AGENTS.md`), with the real path. Show the user the text first.

```markdown
# App Hub

`/path/to/app-hub` is a home page on this computer for the web apps I am building.

When you build a project that opens in a browser and it isn't on the hub yet, add it once it runs:

1. Run `/path/to/app-hub/hub list` to see what is already there.
2. Add it with `/path/to/app-hub/hub add`. The README there has the options. Use the project's main folder, not a temporary worktree.
3. Open its address to confirm it starts, and give me the address.

When you worked in a Git worktree of a project that is on the hub, run `/path/to/app-hub/hub preview ID WORKTREE_FOLDER` and give me the address it shows.

Skip libraries, command line tools and throwaway experiments. Never make an app public.
```

**Done when** the user has said yes or no, and on yes the file has the text.

## 6. Report

Tell the user the hub's address, the apps on it, whether it starts at login, and anything left for them to do. For a phone, mention **Add to Home Screen**.
