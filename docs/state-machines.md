# Octet state machines

Choose one owner for each workflow. Record its states, what starts or ends it, and what a late result can update. Keep derived display state derived. Add explicit phases only where existing flags make a real transition ambiguous. Keep native networking changes behind their existing validation and permission boundaries.

This inventory covers production workflows and user-visible interaction state in the app, plus the feedback relay and MCP boundary. Names below describe effective states; some are already named in code. Temporary objects, parsers, static preferences, and frame-level animation interpolation are outside scope.

## WebView workflows

All source anchors in this table are in [ui/index.html](../ui/index.html). Search by symbol to avoid stale line numbers.

| Workflow and owner | States and transitions | Contract to keep or test |
| --- | --- | --- |
| Bootstrap, `firstRead`, `pagesReady`, final `reload()` | Shell/loading → hydrated, empty or read error → native ready | Cold start and failed first read both leave usable UI. Demo, embed and Tauri have different entry paths. |
| Adapter selection and editing, `select`, `renderAdapter`, `changed` | Unselected → selected/clean → dirty/invalid → revert, confirmed switch, or apply | Bind drafts to adapter IDs. Preserve edits when a read returns after selection changes. Rebuild the draft if the selected adapter disappears. |
| Adapter refresh, `reload`, `refresh`, `syncAdapterDraft` | Requested → reading → merged, selected adapter missing, or failed | Untouched live fields follow the OS. Manual changes stay in the draft. Read failures never acknowledge a write. |
| Apply and connectivity checks, Apply handler, `ask`, `lock` | Validate → conflict check/confirmation → permission/write → failure or readback → connectivity checks | Permission decline is distinct from partial write. A connectivity probe can fail after configuration succeeds. Keep late probe messages tied to user intent. |
| Lease and other admin actions, `leaseAction`, `adminChange` | Idle → permission/work → readback/error; lease can time out locally | Timeout leaves native completion possible. Reconcile on the next adapter read. |
| Share configuration, `sharing`, `shareMode`, Share handler | Off/other → starting → on → stopping → off; OS changes can produce `gone` | Persisted restore settings and observed OS sharing are separate. Failed Start/Stop, crash/reopen and cross-platform partial outcomes need fixtures before changing recovery. |
| Share discovery, `shareLook`, `shBusy`, `shTick` | Inactive → inspect neighbours/MNDP → optional sweep → refresh device list | Tie async results to the adapter and sharing session. Opening the tab can initiate discovery and trigger a system permission prompt. |
| Profiles, `profiles`, `profileSave`, `pfPick` | Browse → fill draft, name/save, or delete | Picking a profile changes the draft; Apply is still the privileged boundary. |
| Adapter controls, `swDraw`, `swListen`, `v6Draw` | Unsupported/idle → listening or edit → result/retry; VLAN and IPv6 changes use admin flow | Drop obsolete discovery results. Keep configuration changes separate from detected switch metadata. |
| Navigation, overlay and footer, `showPage`, `footSwap`, `openSettings`, `closeSettings` | Selected page → outgoing/incoming → settled; settings and speed overlays open/close independently | Rapid switches must settle to one page/footer, with keyboard and reduced motion working. |
| Modal/menu/tooltip/focus, `ask`, `hideTip`, `showTip`, pickers | Closed → open/pending → confirm, cancel, dismiss, or focus restored | Keep escape/outside click behaviour and avoid duplicate pending confirmation. |
| Preferences and tray mirror, theme/language/admin controls and `tray_update` | System/explicit theme, selected language, normal/elevated launch preference, mirrored tray view | Persist user choices and republish derived labels as required. |
| Updates, `upd`, `updApi`, tray/update sync | Idle → checking → latest/new/failed → getting → ready → restart | Guard duplicate restart and late progress. Signature verification remains a native requirement. |
| Feedback, `fbState` | Idle/composing → sending → receipt/error → retry or dismiss | Retain input on failure. Never use a live submission to test the UI. |
| Ping, `probeBuild`, `probeTick`, `wakeProbe` | Pick adapter and targets → sample → pause on visibility/tray → wake → reset | Results belong to adapter, target and port. Pause/wake owns the sampling loop and graph time. |
| Speed, `speedStart`, `speedEnd`, open/close | Idle → running with download/upload phases → done/error/stopped → idle | Run token rejects old results; overlay and graph are separate from native cancellation. |
| Scan, `scanStart`, `scanState` | Choose address/range → prime gateway/history → sweep → reveal queued results → done | Generation rejects stale workers. Leaving the tab closes the menu; the current sweep can still finish. |
| Scan interactions, `scanCur`, `scanOnly`, `scanMenu`, `scanPorts`, `setScanPicks`, `findNets` | Focus/row reveal, scroll-follow/map, filter preview/hold, picker/debounce, host menu → port check → results | Preserve keyboard, `NET`/`BC`, per-block octets and quiet rows. Late menu results need identity stronger than a numeric slot if the menu kind changes. |
| Info and shared lookup caches, `infoPublic`, `pubKey`, hostname/vendor lookups | Unrequested → pending → result or retryable failure; Speed metadata may populate public IP | Keep cache keys tied to adapter/address and avoid writing into another view's request. |

## Native and service workflows

| Workflow and source | States and transitions | Contract to keep or test |
| --- | --- | --- |
| Startup and handoff, [main.rs](../crates/octet/src/main.rs), [menubar.rs](../crates/octet/src/menubar.rs) | GUI/elevated/MCP dispatch → single instance → window ready/fallback → tray/background or exit; restart waits on prior process | Handle restart from update and administrator modes. Tray refresh has its own handoff. |
| Adapter watches, [net.rs](../crates/octet/src/net.rs), [mac.rs](../crates/octet/src/mac.rs), `refresh` | OS event → debounce/coalescing → reload | Notification bursts must not steal focus or erase a draft. |
| Mutation admission and execution, `one_change`, [change.rs](../crates/octet/src/change.rs) | Idle/busy → validation → direct run or elevation → child validation → ordered commands → result and cleanup | GUI and macOS tray share admission. A later failure may follow earlier writes. Keep validation at both entry points. |
| Windows addresses, routes and metrics, [win.rs](../crates/octet/src/win.rs) | Read current configuration → change IP mode and active/persistent entries → complete or partial failure | Store semantics, DHCP coexistence and gateway order need real-platform tests. |
| Sharing backends, [ics.rs](../crates/octet/src/ics.rs), [mac.rs](../crates/octet/src/mac.rs) | Validate/prepare → enable or disable roles/services → compensate or restore where available → return | Windows COM roles and macOS preferences can fail partway. UI persistence is a separate layer. |
| Upgrade, [update.rs](../crates/octet/src/update.rs) and restart in `main.rs` | Check newer version → fetch/verify → stage → replace or attempt rollback → restart and cleanup | Invalid signature, interrupted replacement and duplicate restart need distinct tests. |
| Native Speed, [speed.rs](../crates/octet/src/speed.rs) | Start generation → latency/download/upload → result, error or cancellation | Worker cleanup and generation checks prevent an old run from reporting as current. |
| MCP, [mcp.rs](../crates/octet/src/mcp.rs) | Read line → parse/dispatch → success/error response → next request or EOF | Request-scoped work; no persisted session. Keep read-only operation contracts. |
| Feedback relay, [feedback.js](../worker/feedback.js) | Receive → method/rate/input checks → submit upstream → receipt or error | Use stubbed requests and upstream responses in tests. |

## First contract implemented

`reload()` resolves the selected adapter by ID when its read completes. `syncAdapterDraft()` is the single place that reconciles live field updates with edits already in the draft. A deliberate switch during a read stays selected. If that adapter disappears, the caller redraws from the fallback adapter. The UI change is local to data readback and does not alter native write ordering.

Run `node scripts/check-adapter-state.cjs` from the repository root. It exercises the app's current source with controlled asynchronous reads and no OS calls. The Windows CI release workflow runs this check. Browser demos are useful for keyboard and layout smoke checks; they cannot prove native effects.

Next, characterize Apply's readback/probe outcomes, then Share's partial failure and restore paths. Consider explicit phases after the tests demonstrate where the present ownership breaks. Keep independent features such as Ping, Scan and Speed independently cancellable.
