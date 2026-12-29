# Configuration

Everything is in `apps.json` in the App Hub folder. Setup creates it, and `hub add`, `hub edit`, `hub remove` and `hub tailscale` edit it. You can also edit it yourself. The hub picks up changes within seconds. If the file has a mistake, the home page says so and the hub keeps running with the last good version.

```json
{
  "port": 9000,
  "tailscale": false,
  "apps": [
    {
      "id": "my-page",
      "name": "My Page",
      "port": 9001,
      "page": "~/projects/my-page/dist"
    },
    {
      "id": "my-app",
      "name": "My App",
      "note": "What it is",
      "port": 9002,
      "dir": "~/projects/my-app",
      "run": "npm run dev -- --port {port}",
      "idleMinutes": 60
    }
  ]
}
```

## The hub

| Setting | Default | |
|---|---|---|
| `port` | `9000` | The hub's own port. Change it with `hub setup --port NUMBER`, which also restarts the hub. |
| `tailscale` | `false` | Give the hub and its apps an address in your Tailscale network. Change it with `hub tailscale on` or `off`, which also checks that it works. |
| `apps` | | The apps, in the order of the cards |

## Each app

| Setting | Default | |
|---|---|---|
| `id` | | Lowercase letters, numbers and dashes. Used in commands. |
| `name` | | Shown on the card |
| `note` | | A short line below the name |
| `port` | | The app's address, from 9001 to 9199. Keep it the same: what the app saves in the browser belongs to this address. |
| `page` | | An HTML file, or a folder with an `index.html`. For an app without a server. |
| `dir`, `run` | | The folder to run in, and the command. For an app with a server. |
| `icon` | Found in the project | A picture to use instead |
| `alwaysOn` | `false` | Start with the hub, never sleep, restart after a crash |
| `idleMinutes` | `30` | Sleep after this long without use |
| `partOf` | | The `id` of another app or a list. This one is then shown inside it, without a card of its own. |
| `list` | `false` | A card that only holds other apps. It has a `name`, and can have a `note`, `icon` and `partOf`, but no `port` or anything to run. |
| `url` | | Where the app is online, starting with `https://` or `http://`. The card gets a **Live site** button. The hub does not check whether the site works. |

Changing `name`, `note`, `icon`, `idleMinutes`, `partOf` or `url` leaves a running app alone. Any other change stops it, and it starts again when you open it.

An app that is not a list has either `page`, or `dir` and `run`. One with a `url` and no `port`, `page`, `dir` or `run` is only a link to that site. Paths can start with `~`. Relative paths start at the App Hub folder.

## The run command

The command runs in `/bin/sh` on macOS and Linux, and in `cmd.exe` on Windows. The hub replaces `{port}` with a free port and also sets the `PORT` variable. It is not the port in the app's address: the hub listens there and passes everything on, including websockets, so live reload works.

Requests reach the app with `localhost` as the address, because dev servers often refuse others. The address the browser used is in the `x-forwarded-host` header.

## Worktrees

Git worktrees are not in `apps.json`. The hub asks Git for them, and gives one an address when you first open it, counting down from port 9199. It remembers these addresses in `.state/previews.json`. A worktree uses the settings of its app, except `alwaysOn`: it always sleeps when idle.

The hub uses the same place inside the worktree that `dir` or `page` has in the project. If `run` contains the full path of the project, it still points there, so use paths relative to `dir`.

## What starts at login

| System | How | Log |
|---|---|---|
| macOS | `~/Library/LaunchAgents/app-hub.plist` | `~/Library/Logs/app-hub.log` |
| Linux | `~/.config/systemd/user/app-hub.service` | `journalctl --user -u app-hub` |
| Windows | An `app-hub` entry in the registry key `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` | `.state\hub.log` in the App Hub folder |

`hub install` writes these and `hub uninstall` removes them. On macOS and Linux, `hub install` also saves the `PATH` that a new terminal has. Run it again when your apps need a program from a new folder.

To use something else, run setup with `--no-service` and let your own service manager run `npm start`.
