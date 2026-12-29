# Plan: profiles that travel

Three changes, one pull request each, in this order.

**Why.** Profiles live in the page's `localStorage`: they stay on one PC, and using one takes the window. People coming from Simple IP Config also have a `profiles.ini` they would have to type again.

**Must stay true.** Every way in runs the page's one Apply path: the address check, the permission prompt, the test. Rust never applies a profile by itself. Nothing is replaced or skipped without saying so.

**Not in this plan.** Folders for profiles, sync, code signing, winget.

## 1. Move profiles

- Two rows at the foot of the profile list: *Import…* and *Export…*.
- **Export** writes all profiles to `Octet-profiles.json` in Downloads and says where. It never overwrites: a number is added.
- **Import** takes that file or a Simple IP Config `profiles.ini`, picked with the system's file dialog.
- From the `.ini`: `IpAuto`, `IpAddress`, `IpSubnet`, `IpGateway`, `DnsAuto`, `IpDnsPref`, `IpDnsAlt`. `{lb}`, `{rb}` and `{crlf}` in names are decoded and `[Options]` is left out. `AdapterName`, `Memo` and `RegisterDns` have no place in an Octet profile, so they are dropped.
- Each profile is checked as the form checks it. One that fails is left out and counted: "7 imported, 1 left out".
- Same name and same values: skipped. Same name, other values: both are kept, the new one as "Name (2)".
- Check: a Node test with a real `.ini` layout, a broken one, Thai names, and an export read back.

## 2. Profiles in the tray (Windows)

- The tray menu gets one submenu per connected or unplugged Ethernet and Wi-Fi adapter that is not hidden, holding *Automatic (DHCP)* and the profiles, with the one in use ticked.
- The adapter is always named. "The one that is online" would be a wrong guess: a technician on Wi-Fi is usually changing the cable's adapter.
- A click goes to the page, which applies it as the Apply button does. The window opens only for a question or a failure.
- Edits not applied yet on that adapter, or a change already running: the window opens and nothing is applied.

| Way | For | Against |
| --- | --- | --- |
| **The page applies it (chosen)** | One path, all checks kept, no window | The page must refuse stale clicks |
| The window opens with the form filled | Simplest | One more click, little gained over the window |
| Rust applies it | Works without the page | A second Apply path that skips the address check |

## 3. Desktop shortcut (Windows)

- A button on a profile's row makes a shortcut for the adapter on screen: `Octet.exe --apply "<profile>" --adapter "<id>"`.
- Octet starts, or the running copy takes it, and it goes the same way as a tray click.
- **Safety:** if the running Octet is already elevated, a shortcut only fills the form. Otherwise any program could change the network through it without a permission prompt.
- A profile or adapter that is gone: the window opens and says which.
