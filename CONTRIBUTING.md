# Contributing

Bug reports and pull requests are welcome. For a bigger change, open an issue first.

## Develop

Node.js 22 or later is all you need.

- `npm test` runs everything on ports 9180 to 9183. It does not touch an installed hub.
- `npm start` runs the hub in the terminal. Stop an installed one first, or give this copy another port in `apps.json`.
- After changing code in `src`, `./hub install` restarts the installed hub. Changes in `public` show up on reload.

`test/installed.mjs` checks a real installation and then **uninstalls it**. CI runs it on macOS, Windows and Linux for every push. Run it yourself only on a machine without a hub you use.

## Rules

- Keep it small: plain Node.js, no dependencies, no build step.
- It must work on macOS, Windows and Linux. What differs between them belongs in `src/platform.mjs`, `src/processes.mjs`, `src/service.mjs` and the memory reading in `src/system.mjs`.
- Everything listens on `127.0.0.1`. Tailscale Serve is the only way in from other devices, and only after the user turned it on.
- The web page must never be able to add or change commands.
- Keep the `Host` check and the `x-app-hub` header check. They stop other websites from controlling the hub.
- Keep app ports stable. Changing one loses that app's browser saves.

## Where things are

| File | |
|---|---|
| `src/main.mjs` | The command line |
| `src/server.mjs` | The home page, its API and one listener per app |
| `src/app.mjs` | One app's process: start, sleep, crash |
| `src/proxy.mjs`, `src/files.mjs` | Pass requests to an app, or serve a page |
| `src/config.mjs` | Reads and checks `apps.json` |
| `src/icon.mjs` | Finds an app's icon |
| `src/version.mjs`, `src/previews.mjs` | What Git says about a project, and its worktrees that were opened |
| `src/report.mjs` | The text to copy for an agent |
| `src/system.mjs`, `src/processes.mjs` | CPU, memory and the programs using them |
| `src/platform.mjs`, `src/service.mjs` | What differs per system, and starting at login |
| `src/tailscale.mjs` | Addresses for other devices |
| `public/` | The page itself |
| `windows/` | The desktop icon for Windows, one C# file |
