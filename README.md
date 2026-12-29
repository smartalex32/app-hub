# App Hub

A home page for the web apps you are building, on your own computer. Every app gets a card and a fixed address. Opening one starts its server, and it goes back to sleep when nobody uses it.

![The App Hub home page with four apps](docs/screenshot.png)

- **One place for every project.** No more remembering which folder, command and port.
- **Starts and stops by itself.** Dev servers run only while you use them.
- **Shows which version you are looking at.** Each card has the project's Git branch and the time of its last commit.
- **Opens every branch.** Git worktrees of a project are inside its card, so you can try an agent's work before you merge it.
- **Links to the finished thing.** An app that is also online gets a button to its live site.
- **Works on your phone too**, if you want, through your private [Tailscale](https://tailscale.com) network.
- **Small.** Plain Node.js with no dependencies and no build step, on macOS, Windows and Linux.

## Set up

You need [Git](https://git-scm.com) and [Node.js](https://nodejs.org) 22 or later. The setup script can install Node.js for you if you have Homebrew or winget.

Clone the repository to a folder where it can stay, because the hub runs from there.

**macOS and Linux**

```sh
git clone https://github.com/smartalex32/app-hub.git
cd app-hub
./setup.sh
```

**Windows**

```bat
git clone https://github.com/smartalex32/app-hub.git
cd app-hub
.\setup.cmd
```

Then open <http://localhost:9000>. The hub now starts whenever you log in. No administrator rights are needed.

**With a coding agent.** Paste this into Claude Code, Codex or another agent that can run commands:

> Set up App Hub from https://github.com/smartalex32/app-hub on this computer. Clone it and follow docs/agent-setup.md.

## Add an app

These examples are for macOS and Linux. On Windows, write `.\hub.cmd` instead of `./hub`.

A finished page, or a built folder with an `index.html`:

```sh
./hub add --name "My Page" --page ~/projects/my-page/dist
```

An app with a server:

```sh
./hub add --name "My App" --note "What it is" --dir ~/projects/my-app --run "npm run dev -- --port {port}"
```

The hub picks a free port on every start and puts it in `{port}` and in the `PORT` variable. The app must use one of them, and should listen on localhost only. Install the app's own dependencies first, because the hub does not do that.

| Kind of app | `--run` |
|---|---|
| Vite, SvelteKit, Astro | `npm run dev -- --port {port}` |
| Next.js | `npm run dev -- --port {port} --hostname 127.0.0.1` |
| Django | `python manage.py runserver 127.0.0.1:{port}` |
| Flask | `flask run --port {port}` |
| Reads `PORT` itself | `npm start` |

| Option | Effect |
|---|---|
| `--note TEXT` | A short line below the name |
| `--icon IMAGE` | Use this picture instead of the app's own icon |
| `--always-on` | Starts with the hub, never sleeps, restarts after a crash |
| `--part-of ID` | Show it inside another app or a list, instead of on its own card |
| `--url ADDRESS` | Where the finished app is online. Adds a **Live site** button to the card |
| `--idle MINUTES` | Sleep after this long without use. The default is 30. An open live-reload tab counts as use. |

The card shows the app's own icon. The hub reads it from the project's `index.html`, or finds a file with a usual name such as `apple-touch-icon.png`, `favicon.svg` or `public/icon.png`. With no icon it shows the first letter.

To keep related apps together, make a list. Its card opens to show the apps in it.

```sh
./hub add --name "Board Games" --list
./hub edit my-app --part-of board-games
```

If an app is also online, for example on Cloudflare, give the hub its address. The card still opens the copy on your computer, and its **Live site** button opens the real one in a new tab. With only a name and an address, the card is a plain link.

```sh
./hub edit my-app --url https://my-app.example.com
./hub add --name "My Site" --url https://example.com
```

To change an app later, use `./hub edit ID` with the same options. It keeps the app's address, so what the app saved in the browser stays. `--note ""` clears an option, and `--no-always-on` lets the app sleep again.

```sh
./hub edit my-app --name "Better Name" --idle 60
```

## Try a branch before you merge it

Coding agents often work in a [Git worktree](https://git-scm.com/docs/git-worktree), a second copy of the project on its own branch. The hub finds these by itself. A card with a number holds that many versions of the app. Open it to see them as cards of their own, with the app itself first.

A worktree runs the app's own command inside that copy. It gets its own address, so it does not touch what the app saved in your browser. It leaves the hub when the worktree is removed. Install its dependencies first if the app needs any, because the hub does not do that.

From the command line:

```sh
./hub preview my-app                  # list the worktrees
./hub preview my-app new-search       # open one, by branch or folder, and show its address
```

For a variation that should stay, such as a second page or another copy of the project, use `./hub add` with `--part-of my-app`.

## Open it from your phone

1. Install [Tailscale](https://tailscale.com/download) on this computer and on your phone, and sign in to the same account on both.
2. Run `./hub tailscale on`. If Tailscale wants your approval first, the command shows the link. On Linux, first run `sudo tailscale set --operator=$USER` once.
3. Open the `https://…ts.net` address it shows. To keep it as an app, use your browser's **Add to Home Screen**. Opened that way, the hub has its own reload button at the top right.

Everyone and everything that can reach this computer in your Tailscale network can then open the hub and its apps. `./hub tailscale off` ends that.

## Put it on a Windows desktop

A small program shows only the hub's icon on the desktop of a Windows 10 or 11 PC. Point at it and your apps fan out, and lists fan out again. A click opens an app in your browser. The hub can run on this PC or on another computer in your Tailscale network.

Build it on any Windows PC. It uses the compiler that Windows already has, so there is nothing to install:

```bat
windows\build.cmd https://my-computer.my-network.ts.net
```

`./hub list` shows the address of your hub. Then start `windows\AppHub.exe`, or copy that one file to another PC. The icon stays above your other windows. Drag it to move it. Right-click it to keep it on the desktop behind them instead, start it with Windows, change the address or close it.

## Commands

| Command | |
|---|---|
| `./hub list` | Apps, their state and address |
| `./hub doctor` | Check the setup and say how to fix it |
| `./hub start ID`, `stop ID`, `restart ID` | Control one app |
| `./hub log ID` | What an app printed since its last start |
| `./hub preview ID` | List an app's Git worktrees, or open one |
| `./hub edit ID` | Change an app and keep its address |
| `./hub remove ID` | Take an app off the hub. Its files stay. |
| `./hub tailscale on`, `off` | Open the hub from your other devices, or stop that |
| `./hub update` | Get the newest version and restart the hub |
| `./hub setup` | Set up again. Also takes `--port NUMBER` to move the hub itself. |
| `./hub uninstall` | Stop the hub and no longer start it at login |

To update, run `./hub update`. It keeps your settings and stops running apps, which start again when you open them. The hub never looks for updates by itself. To remove App Hub, run `./hub uninstall` and delete the folder.

## Good to know

**Your settings** are in `apps.json`, in the App Hub folder. Git ignores it, so your apps never end up in a commit. Back it up yourself if you want to keep it. You can edit it by hand, and the hub picks up changes within seconds. [docs/configuration.md](docs/configuration.md) explains every setting.

**Ports.** The hub uses 9000, and each app keeps its own address on a port from 9001 to 9199. What an app saves in the browser belongs to that address, so changing an app's port loses its saves.

**Security.** The hub listens on `127.0.0.1` only. It has no login of its own: every user of this computer, and every device you let in through Tailscale, can open, start and stop your apps. The web page cannot add or change commands, and other websites cannot control the hub. [SECURITY.md](SECURITY.md) has the details.

**The home page.** The ring has one segment per app, in card order: bright means open or ready, dim is asleep, gold is starting, red has a problem. "Edited since" on a card means the project has changes that are not committed. The outer arcs show the computer's CPU on the left and memory on the right. They turn gold and then red when it gets busy. Click CPU or Memory for the programs using the most.

**Telling an agent about an app.** An app's details have a **Copy for agent** button, and so does the page you see when an app cannot start. It copies the error if there is one, folder, command, Git state and last output, ready to paste into a coding agent. Look through it before you share it with anyone else, because apps can print private things.

Something not working? Run `./hub doctor`, then look in [docs/troubleshooting.md](docs/troubleshooting.md).

## Contribute

See [CONTRIBUTING.md](CONTRIBUTING.md). App Hub has the [MIT license](LICENSE). The Chakra Petch font has the [Open Font License](public/chakra-petch-LICENSE.txt).
