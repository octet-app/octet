# Octet in detail

What the [README](../README.md) leaves out: installing on each system, admin rights, what Octet sends over the network, and building it.

## Windows

Get `Octet.exe` from [Releases](https://github.com/octet-app/octet/releases/latest) and run it. It is one portable file, with no installer.

- **Windows 11:** runs as is.
- **Windows 10:** needs the Microsoft Edge WebView2 Runtime. Most PCs already have it.
- **Not code-signed yet:** SmartScreen may say *"Windows protected your PC"* the first time. Choose *More info*, then *Run anyway*. Each release has `Octet.exe.sha256` to check the download:

  ```powershell
  (Get-FileHash .\Octet.exe).Hash
  ```

- **Tray:** right-click the icon, pick an adapter, then *Automatic (DHCP)* or one of your profiles. It goes on as with Apply: the same address check and permission prompt. The window opens only when there is something to ask or something went wrong.
- **Start with Windows:** *Settings → At startup → Open in tray* opens Octet in the tray when you sign in. It is off until you turn it on. Started this way Octet has no admin rights, even with *Run as admin* on *When I open it*, so Windows asks when you change something instead of at every sign-in. Moved the file? Open Octet once and it starts from the new place.
- **Desktop shortcut:** in the profile list, the screen icon on a row makes a shortcut to that profile on the adapter you are looking at. Opening it does the same as the tray. If Octet is already running as administrator, it only fills in the form and leaves *Apply* to you, because no permission prompt would come up.

## macOS

Get `Octet.dmg` from the same release, open it and drag Octet onto Applications. It runs on Apple silicon and Intel, macOS 11 or later.

- **Not notarized yet:** the first time, macOS says it can't check Octet. Open *System Settings → Privacy & Security* and choose *Open Anyway*.
- **Wi-Fi name:** macOS gives the network's name only to apps with Location permission, so Octet asks once. Say no and everything else still works; only the name stays hidden.
- **Menu bar:** closing the window (the red button or ⌘W) keeps Octet running in the menu bar, out of the Dock; opening Octet again from Applications brings the window back, and ⌘Q quits. Its menu shows the connection in use and has the quick changes for it: DNS (Automatic or a preset, the one in use ticked), Renew DHCP, Flush DNS, and stopping Internet Sharing while it runs. Then Speed test, Open Octet, Settings, an update once Octet has found one, and Quit.
- **What differs from Windows:** each change asks for your password (there is no *Run as admin*). *Register in DNS* is Windows-only. The rest is done the macOS way:
  - **Advanced:** macOS keeps one address per network service, so each extra address becomes a service of its own on the same port, named like *Wi-Fi + 10.0.0.5* (what System Settings calls *Duplicate Service*), with the gateway on its network as its router. Octet shows them as rows of the first service. There are no metrics on a Mac; it goes by *Set Service Order*.
  - **Release:** turns the service's IPv4 off (macOS has no release of its own), so it stays released after a restart until you Renew, which turns DHCP back on. *Release and renew* asks for your password once.
  - **Share:** uses macOS's own Internet Sharing, set the way System Settings sets it. The Mac takes the .1 address of the network you pick and the adapter's own settings aren't touched. Sharing out over Wi-Fi (a hotspot) stays in System Settings.

## Administrator permission

Octet opens without admin rights. It asks only when you Apply, enable / disable an adapter, or release / renew, and only that one change runs elevated (see [SECURITY.md](../SECURITY.md)): through UAC on Windows, your password on macOS. Changing things often on Windows? Set *Settings → Run as admin* to *When I open it* and it asks once, when you open Octet.

## Privacy

No telemetry, no server of its own. What it shows comes from the system itself.

On your network it sends only what you'd expect:

- an ARP check before Apply, and pings to the gateway and DNS after it;
- pings and ARP while you Ping or Scan;
- a reverse name lookup for the gateway.

Device makers come from the IEEE list built into the app; MAC addresses are never looked up online.

The internet is reached only when you ask: your public IP (Info) and the speed test, both through Cloudflare ([speed.cloudflare.com](https://speed.cloudflare.com)), out through the adapter on screen. Updates are looked for on GitHub only when you press the button in Settings, or when Octet starts if you turn on *Auto-check* (off unless you do). A download is installed only if its signature checks out and it is newer than the copy you run.

## How it works

The backend is Rust. On Windows it talks to the system directly: IP Helper for addresses, DNS and DHCP, ICMP for ping, WinHTTP for update checks, and TLS sockets pinned to the adapter on screen for the speed test and public IP. No `ipconfig`, no PowerShell, no console windows flashing by; a DNS change takes milliseconds. On macOS, changes go through `networksetup`; ping, Scan and the speed test use sockets pinned to the adapter on screen (`IP_BOUND_IF`), and Scan asks again about a device macOS hasn't heard from in the last two minutes, so one that left doesn't linger.

The interface is one file, `ui/index.html`. Open it over http in a browser and it runs on sample data and changes nothing.

## Build

```powershell
cargo build --release -p octet   # target/release/octet.exe
```

On a Mac, `crates/octet/macos/bundle.sh` builds `target/release/Octet.app` and `Octet.dmg` (`--native` for this Mac's architecture only, which is faster).

Releases are built by [GitHub Actions](../.github/workflows/release.yml) on each `v*` tag.
