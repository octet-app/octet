# Octet state machines

Choose one owner for each workflow. Record its states, what starts or ends it, and what a late result can update. Keep derived display state derived. Add explicit phases only where existing flags make a real transition ambiguous. Keep native networking changes behind their existing validation and permission boundaries.

This inventory covers production workflows and user-visible interaction state in the app, plus the feedback relay and MCP boundary. Names below describe effective states; some are already named in code. Temporary objects, parsers, static preferences, and frame-level animation interpolation are outside scope.

## WebView workflows

All source anchors in this table are in [ui/index.html](../ui/index.html). Search by symbol to avoid stale line numbers.

| Workflow and owner | States and transitions | Contract to keep or test |
| --- | --- | --- |
| Bootstrap, `firstRead`, `pagesReady`, final `reload()` | Shell/loading → hydrated, empty or read error. Native window readiness follows a separate paint or fallback. | Cold start and failed first read both leave usable UI. Demo, embed and Tauri have different entry paths. |
| Adapter selection and editing, `select`, `renderAdapter`, `changed` | Unselected → selected/clean → dirty/invalid → revert, confirmed switch, or apply | Bind drafts to adapter IDs. Preserve edits when a read returns after selection changes. Rebuild the draft if the selected adapter disappears. |
| Adapter refresh, `reload`, `refresh`, `syncAdapterDraft` | Requested → queued if another read is active → reading → merged, selected adapter missing, or failed | Reads reconcile in request order. A post-write read takes its own snapshot. A network change reported while the page is locked, reading or asking is read a second later, not dropped. Untouched live fields follow the OS and manual changes stay in the draft. |
| Apply and connectivity checks, Apply handler, `ask`, `lock` | Validate → conflict check/confirmation → permission/write → failure or readback → connectivity checks | The conflict check asks about this PC's own adapters first (one with its cable out answers no ARP), then the network. Permission decline is distinct from partial write: `failed()` is the only place that tells them apart. A connectivity probe can fail after configuration succeeds. Keep late probe messages tied to user intent. |
| DHCP lease, `leaseAction` | Idle → permission/work → still waiting after ten seconds → readback and completion or error | Release and renew is one request with one permission prompt, so a decline cannot leave the adapter released. The waiting message keeps the operation pending. Keep the lock through readback. |
| Share configuration, `sharing`, `shareMode`, Share handler | Off/other → starting → on → stopping → off; OS changes can produce `gone` | Persisted restore settings and observed OS sharing are separate. Failed Start/Stop, crash/reopen and cross-platform partial outcomes need fixtures before changing recovery. |
| Share discovery, `shareLook`, `shBusy`, `shTick` | Inactive → inspect neighbours/MNDP → optional sweep → refresh device list | Tie async results to the adapter and sharing session. Opening the tab can initiate discovery and trigger a system permission prompt. |
| Profiles, `profiles`, `profileSave`, `pfPick` | Browse → fill draft, name/save, delete, import or export | Picking a profile changes the draft; Apply is still the privileged boundary. An import checks each profile as the form does (`problems`), never changes one already here, and names what it left out. A pick from the tray (`pfApply`) goes through the form and Apply like any other: it is refused while a change, a question or unapplied edits are there, and `unseen` brings the window up for a question or a failure only. Every tray pick draws the menu again, refused or not: Windows turns the tick of the picked item over by itself. A desktop shortcut (`pfLaunch`) is the same pick, taken once from Rust (`launch_pick`); when Octet is elevated it fills the form and applies nothing. |
| Switch discovery, `swDraw`, `swListen` | Link unavailable → listening → found, none or error → retry or invalidate on disconnect | The active listener belongs to the adapter ID and its link. The result may arrive after the user navigates away. |
| IPv6, VLAN and adapter actions, `v6Draw`, `swVlanEdit`, `adminChange` | Unsupported or actionable → inline edit or confirmation → permission/write → readback or error | Detected switch metadata and configured VLAN have separate owners. Cancel or blur closes inline edit without writing. |
| Adapter visibility and local configuration input, `renderHidden`, `setPresets`, `pasteConfig` | Hide/restore adapter → reselect as needed; pick preset or paste → edit draft | Keep visibility preferences by adapter ID and keep preset changes in the draft until Apply. |
| Advanced rows, `paintAdv`, `advRow`, `promote`, `foldIfEmpty`, `moveGw` | Empty placeholder → draft row → validated, removed or reordered | Address and gateway edits round-trip through the draft. Pending row motion follows its field identity. |
| Navigation, overlay and footer, `showPage`, `footSwap`, `openSettings`, `closeSettings` | Selected page → outgoing/incoming → settled; settings and speed overlays open/close independently | Rapid switches must settle to one page/footer, with keyboard and reduced motion working. |
| Modal/menu/tooltip/focus, `ask`, `hideTip`, `showTip`, pickers | Closed → open/pending → confirm, cancel, dismiss, or focus restored | Keep escape/outside click behaviour and avoid duplicate pending confirmation. |
| Theme and language, preference radio handlers and `crossfade` | Restore choice → select preference → re-render derived labels and theme | Language changes keep the current draft. System theme is derived. |
| Administrator launch preference, `showAdmin`, `restart_as_admin` | Ask/always → persist → already elevated, confirm/relaunch, or revert on cancellation/error | Startup consumes the saved preference. Confirmation covers unsaved adapter edits. |
| Updates, `upd`, `advanceUpdate`, `updApi` | Idle/latest/failed → checking → latest or new → getting → ready → restarting → process exit or restart-failed → retry restart | Settings, auto-update and the tray use one handler. Tray actions carry the intended operation. Signature verification remains in Rust. A copy installed with winget (`upd.winget`, said by each check) takes the same steps: getting has no percentage, and failed adds the command to run by hand. |
| Feedback, `fbState` | Idle/composing → sending → receipt/error → retry or dismiss | Retain input on failure, and text typed while sending: it is the next message. Never use a live submission to test the UI. |
| Ping, `probeBuild`, `probeTick`, `wakeProbe` | Pick adapter and targets → sample → pause on visibility/tray → wake → reset | Results belong to adapter, target and port. Pause/wake owns the sampling loop and graph time. |
| Speed, `speedStart`, `speedEnd`, open/close | Idle → running with download/upload phases → done/error/stopped → idle | Run token rejects old results; overlay and graph are separate from native cancellation. |
| Scan, `scanStart`, `scanState` | Choose address/range → prime gateway/history → sweep → reveal queued results → done | Generation rejects stale workers. Leaving the tab closes the menu; the current sweep can still finish. |
| Scan interactions, `scanCur`, `scanOnly`, `scanMenu`, `scanPorts`, `setScanPicks`, `findNets` | Focus/row reveal, scroll-follow/map, filter preview/hold, picker/debounce, host menu → port check → results | Preserve keyboard, `NET`/`BC`, per-block octets and quiet rows. Late menu results need identity stronger than a numeric slot if the menu kind changes. |
| Scan history, `seenSave`, `foundAll`, `renderMem` | Observe host or subnet → remember → read on later scans → expire/evict host entries or clear memory | Saved history is separate from the current scan. |
| Info and shared lookup caches, `infoPublic`, `pubKey`, hostname/vendor lookups | Unrequested → pending → result or retryable failure; Speed metadata may populate public IP | Keep cache keys tied to adapter/address and avoid writing into another view's request. |

## Native and service workflows

| Workflow and source | States and transitions | Contract to keep or test |
| --- | --- | --- |
| Startup and handoff, [main.rs](../crates/octet/src/main.rs), [menubar.rs](../crates/octet/src/menubar.rs) | GUI/elevated/MCP dispatch → single instance → window ready/fallback → tray/background or exit; restart waits on prior process | Handle restart from update and administrator modes. Tray refresh has its own handoff. Started by Windows (`--tray`, [startup.rs](../crates/octet/src/startup.rs)): never elevated, the window stays hidden through ready and fallback, and nothing happens when Octet already runs. |
| Adapter watches, [net.rs](../crates/octet/src/net.rs), [mac.rs](../crates/octet/src/mac.rs), `refresh` | OS event → debounce/coalescing → reload | Notification bursts must not steal focus or erase a draft. |
| Native request and handoff for DHCP, [change.rs](../crates/octet/src/change.rs), [net.rs](../crates/octet/src/net.rs), [mac.rs](../crates/octet/src/mac.rs) | Release, renew, or release → renew → success, partial failure, or error | UI waits for the actual operation, then reads the OS state. |
| Mutation admission and execution, `one_change`, [change.rs](../crates/octet/src/change.rs) | Idle/busy → validation → direct run or elevation → child validation → ordered commands → result and cleanup | GUI and macOS tray share admission, freed however the change ends, a panic included. A later failure may follow earlier writes. Keep validation at both entry points. |
| Windows addresses, routes and metrics, [win.rs](../crates/octet/src/win.rs) | Read current configuration → change IP mode and active/persistent entries → complete or partial failure | Store semantics, DHCP coexistence and gateway order need real-platform tests. |
| Sharing backends, [ics.rs](../crates/octet/src/ics.rs), [mac.rs](../crates/octet/src/mac.rs) | Validate/prepare → enable or disable roles/services → compensate or restore where available → return | Windows COM roles and macOS preferences can fail partway. UI persistence is a separate layer. |
| Upgrade, [update.rs](../crates/octet/src/update.rs) and restart in `main.rs` | Check newer version → fetch/verify → stage → replace or attempt rollback → restart and cleanup. Installed with winget ([winget.rs](../crates/octet/src/winget.rs)): check what winget has → running exe steps aside, a copy of it in its place → `winget upgrade` → replaced, or put back → restart and cleanup | Invalid signature, interrupted replacement and duplicate restart need distinct tests. winget's copy is only ever changed by winget, or winget refuses to upgrade and uninstall it; winget is never started with Octet's admin rights. |
| Native Speed, [speed.rs](../crates/octet/src/speed.rs) | Start generation → latency/download/upload → result, error or cancellation | Worker cleanup and generation checks prevent an old run from reporting as current. |
| MCP, [mcp.rs](../crates/octet/src/mcp.rs) | Read line → parse/dispatch → success/error response → next request or EOF | Request-scoped work; no persisted session. Keep read-only operation contracts. |
| Feedback relay, [feedback.js](../worker/feedback.js) | Receive → method/rate/input checks → submit upstream → receipt or error | Use stubbed requests and upstream responses in tests. |

## Adapter read ownership

`reload()` resolves the selected adapter by ID when its read completes. `syncAdapterDraft()` is the single place that reconciles live field updates with edits already in the draft. A deliberate switch during a read stays selected. If that adapter disappears, the caller redraws from the fallback adapter. The UI change is local to data readback and does not alter native write ordering.

Run `node scripts/check-adapter-state.cjs` from the repository root. It exercises the app's current source with controlled asynchronous reads and no OS calls. The Windows CI release workflow runs this check. Browser demos are useful for keyboard and layout smoke checks; they cannot prove native effects.

The same check covers a delayed post-Apply read on A while the user selects B and edits it. The caller uses the selection retained by the completed read when deciding whether to rebuild the form. Rebuilding B from an older selection decision would discard B's unsaved changes.

`reload()` also orders overlapping requests. A refresh and a later post-write read each take their own snapshot. A failed request releases the next turn. The queue owns adapter reads only. Ping, Scan, Speed and native writes keep their own lifecycles.

## Words shared by Rust and the page

Some states cross the boundary as plain text, so nothing but a check notices when one side is renamed:

| Text | Said by | Read by |
| --- | --- | --- |
| `Cancelled: …` | `run_as_admin`, `mac::sudo` | `cancelled()`, `menubar::change` |
| Errors that mean nothing was touched | `elevate`, `ics.rs`, `one_change` | `shareUnchanged()`, which then forgets the restore record |
| Command names, `op` of a change | the page | `generate_handler!`, `change::Request` |
| Update states, tray actions, DNS presets | the page and `menubar.rs` | each other |
| `winget upgrade …`, the package's name | the page | the person, in a terminal; `winget.rs` has the same name |

Run `node scripts/check-contracts.cjs` after changing any of them. The demo must use the same words as the app, or it shows a state the app never reaches.

## Update restart ownership

A staged update stays ready until the user requests restart. `advanceUpdate()` enters `restarting` before invoking IPC, so further clicks cannot launch another process. If launch fails, Settings and the macOS menu offer a restart retry while keeping the staged version and release notes. A late tray download click cannot turn into a restart.

Run `node scripts/check-update-state.cjs` to exercise Settings and tray requests, check/download failures, progress, and retry after restart failure using stubbed IPC. Together with the adapter and diagnostics checks, this runs in Windows CI.

## Platform and workflow guards

| Owner | Behaviour to preserve |
| --- | --- |
| macOS Share | An active external session blocks a new Start. After obtaining the preferences lock, Stop checks the observed public interface and the complete recipient list, including when invoked from the menu bar. |
| Windows Share | Save the original configuration before requesting permission. On an uncertain or partial write, retain it for Restore. A failed retry keeps the record. Validate adapter identity before changing the sharing pair. |
| Update | Only the primary instance runs staging cleanup in Tauri setup. A second launch hands off before it can remove files belonging to an active update. |
| DHCP | After ten seconds, show that DHCP is still pending. Keep the form locked through the native operation and readback, including a Windows Release/Renew cycle. |
| Ping | Bind samples to the current adapter and source address. If the selected adapter disappears, stop issuing probes for it. |
| Scan | Bind the grid to the adapter, source, range and gateway. Recompute network boundaries when the prefix changes. A /31 or /32 address (a VPN) scans the /24 around it, by ping only. A typed range that the system routes into a VPN is asked from the VPN's address. The range list also offers what connected VPNs route (Windows); when that VPN goes, the scan returns to the adapter's own range. A late response belongs to the picker or host menu that requested it. |
| Share discovery | Discard obsolete results and stop scheduling sweep requests once the active adapter or sharing session changes. |

Run `node scripts/check-adapter-state.cjs` for configuration and sharing transitions and `node scripts/check-diagnostics.cjs` for Ping and Scan. Native tests exercise the platform-specific guards. The mocked tests do not change a host's network settings.
