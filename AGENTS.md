# App Hub

- **Setting up, updating or repairing App Hub on someone's computer**: follow [docs/agent-setup.md](docs/agent-setup.md).
- **Adding a project to the hub**: use `./hub add` (`.\hub.cmd add` on Windows). [README.md](README.md#add-an-app) has the options. Open its address once to confirm it starts.
- **Changing App Hub's own code**: read [CONTRIBUTING.md](CONTRIBUTING.md) first.

`apps.json`, `icons/` and `.state/` belong to the person running this copy and are ignored by Git. Keep them out of commits, and keep names, paths and addresses from them out of code, docs, tests and screenshots.
