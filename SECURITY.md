# Security

App Hub starts programs on your computer, so this is what protects it:

- The hub and its apps' addresses listen on `127.0.0.1` only. Other computers cannot connect directly.
- With `hub tailscale on`, Tailscale Serve lets in devices that can reach this computer in your Tailscale network. The hub never uses Tailscale Funnel, which would make it public.
- Commands come only from `apps.json` on this computer. The web page can start, stop and restart apps, but it cannot add or change them. It can also open a Git worktree of an app, which runs the app's own command in that copy. The hub accepts only worktrees that Git lists for the project.
- Requests with an unknown `Host` are refused, and buttons need a header that other websites cannot send. This stops a website you visit from controlling the hub.
- Icons from projects are served so that they cannot run scripts on the hub's address.

What it does not do:

- There is no login. Every user account on this computer, and every device let in through Tailscale, can open, start and stop your apps, and see their folders, commands, output, Git branch and last commit message, and the names of programs that use the most CPU or memory. Limit devices with [Tailscale access controls](https://tailscale.com/kb/1018/acls).
- Apps are not isolated. They run as you, with your rights. Add only code you trust.
- The hub cannot stop an app from listening on other addresses by itself. Tell the app to use `127.0.0.1`.

## Report a problem

Please report security problems privately with **Report a vulnerability** in the repository's Security tab, not in a public issue.
