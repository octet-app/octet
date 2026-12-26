# Working on Octet with a coding agent

Octet changes real network settings. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the build and check commands; run all of them before saying a change is done.

- **Layout.** `ui/index.html` is the whole page. `crates/octet/src/main.rs` registers the commands it calls. `change.rs` is the only way to change the system: it validates a request, then runs it elevated.
- **States.** Before touching a flag such as `busyNow`, `upd.s`, `speed.state`, `scan.run` or `fbState`, find its row in [docs/state-machines.md](docs/state-machines.md) and keep its contract. Update the row when the contract changes.
- **Shared words.** Error prefixes, command names, update states, tray actions and DNS presets are matched as text on both sides. `node scripts/check-contracts.cjs` says when they drift.
- **Errors.** A failed change is shown through `failed()`, so a declined permission prompt never reads as an error.
- **Demo.** Open `ui/index.html` in a browser: sample data, no system calls, `#<scenario>` opens one state (see `scenarios`). Keep it saying what the app says.
- **Do not** run Apply, DHCP, Share, enable/disable or VLAN against a real adapter, or send feedback, to test something. Use the demo and the checks, and ask a person to try the rest.
- **Text** is in English and Thai: `L("…", "…")` or both halves of `T`.
