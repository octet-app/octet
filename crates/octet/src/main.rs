#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod adapters;
mod change;
#[cfg(windows)]
mod ics;
mod lldp;
mod mcp;
#[cfg(windows)]
mod shortcut;
#[cfg(windows)]
mod startup;
#[cfg(windows)]
mod tray;
#[cfg(windows)]
mod win;
#[cfg(target_os = "macos")]
mod mac;
#[cfg(target_os = "macos")]
mod menubar;
mod net;
mod speed;
mod update;
#[cfg(windows)]
mod winget;

use change::Request;
use std::net::Ipv4Addr;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Emitter, Manager};

/// A child process without a console window flashing up.
pub fn hidden(program: &str) -> std::process::Command {
    #[allow(unused_mut)]   // only Windows sets flags
    let mut c = std::process::Command::new(tool(program));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    c
}

/// A Windows tool by its full path: System32, else the Windows folder ("explorer"). Named bare, Windows looks in
/// Octet's own folder first (Downloads, say), where a planted netsh.exe would run with Octet's admin rights.
#[cfg(windows)]
const NO_FOLDER: &str = "<no Windows folder>";
#[cfg(windows)]
fn tool(name: &str) -> std::path::PathBuf {
    use windows_sys::Win32::System::SystemInformation::{GetSystemDirectoryW, GetWindowsDirectoryW};
    let name = if name.ends_with(".exe") { name.to_string() } else { format!("{name}.exe") };
    let (mut sys, mut win) = ([0u16; 260], [0u16; 260]);
    let (s, w) = unsafe { (GetSystemDirectoryW(sys.as_mut_ptr(), 260) as usize, GetWindowsDirectoryW(win.as_mut_ptr(), 260) as usize) };
    // A failed call (0, or a folder too long for the buffer) gives a path no file can have ('<' is not allowed), so
    // nothing starts: never a bare name that gets searched, nor a guessed C:\Windows a user could make on another drive.
    let at = |b: &[u16], n: usize| std::path::PathBuf::from(if n > 0 && n < 260 { String::from_utf16_lossy(&b[..n]) } else { NO_FOLDER.into() }).join(&name);
    let sys = at(&sys, s);
    if sys.exists() { sys } else { at(&win, w) }
}

#[cfg(not(windows))]
fn tool(name: &str) -> &str {
    name
}

/// Opens a URL in the default browser (or a settings page).
fn open_url(url: &str) -> Result<(), String> {
    let program = if cfg!(target_os = "macos") { "open" } else { "explorer" };
    hidden(program).arg(url).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Blocking work (PowerShell, UAC, netsh, ICMP) off the async runtime.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn read_adapters() -> Result<Vec<adapters::Adapter>, String> {
    blocking(adapters::read).await
}

/// One change at a time: a second click must not raise a second UAC prompt.
static CHANGING: AtomicBool = AtomicBool::new(false);

/// Runs `f` unless another change (the page's, or the menu bar's) is still running.
fn one_change<T>(f: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    if CHANGING.swap(true, Ordering::SeqCst) {
        return Err("Another change is still running".into());
    }
    // Freed on the way out however `f` ends: after a panic, every later change would be refused until a restart.
    struct Free;
    impl Drop for Free {
        fn drop(&mut self) { CHANGING.store(false, Ordering::SeqCst); }
    }
    let _free = Free;
    f()
}

#[tauri::command]
async fn change(request: Request) -> Result<(), String> {
    blocking(move || one_change(|| change::elevate(&request))).await
}

/// The page's update state, for the menu bar (macOS), which shows "Restart to update" and the like from it.
#[tauri::command]
fn tray_update(app: tauri::AppHandle, state: String, version: String) {
    #[cfg(target_os = "macos")]
    menubar::set_update(&app, state, version);
    #[cfg(not(target_os = "macos"))]
    let _ = (app, state, version);
}

/// The adapters and profiles for the tray menu (Windows; the macOS menu bar has none yet, and its page sends none).
#[cfg(not(windows))]
#[tauri::command]
fn tray_profiles() {}
#[cfg(windows)]
#[tauri::command]
fn tray_profiles(app: tauri::AppHandle, adapters: Vec<tray::Card>, profiles: Vec<String>) -> Result<(), String> {
    tray::set(&app, &adapters, &profiles).map_err(|e| e.to_string())
}

/// A desktop shortcut to a profile on one adapter (Windows). Returns the file's name.
#[tauri::command]
async fn make_shortcut(app: tauri::AppHandle, id: String, profile: String, title: String) -> Result<String, String> {
    #[cfg(windows)]
    {
        let dir = app.path().desktop_dir().map_err(|e| e.to_string())?;
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        blocking(move || shortcut::make(&dir, &title, &exe, &(id, profile)).map(|p| p.file_name().unwrap_or_default().to_string_lossy().into_owned())).await
    }
    #[cfg(not(windows))]
    {
        let _ = (app, id, profile, title);
        Err("Shortcuts are for Windows".into())
    }
}

/// What a shortcut asked for, once: adapter id, profile, and whether to fill the form only. That is when Octet already
/// has admin rights: no prompt would stand between any program that starts Octet and the network.
#[tauri::command]
fn launch_pick() -> Option<(String, String, bool)> {
    #[cfg(windows)]
    return shortcut::take().map(|(id, profile)| (id, profile, net::elevated()));
    #[cfg(not(windows))]
    None
}

/// Octet was started again: from a profile's shortcut the page takes the pick, else the window comes up.
fn started_again(app: &tauri::AppHandle, args: &[String]) {
    #[cfg(windows)]
    if let Some(pick) = shortcut::asked(args) {
        shortcut::keep(pick);
        let _ = app.emit("tray", "shortcut");
        return;
    }
    #[cfg(windows)]
    if args.iter().any(|a| a == startup::FLAG) {
        return;   // Windows' own start, and Octet is already here
    }
    let _ = args;
    bring(app);
}

/// The page has something to ask or to say about a profile picked while the window was away.
#[tauri::command]
fn show_window(app: tauri::AppHandle) {
    bring(&app);
}

#[tauri::command]
async fn flush_dns() -> Result<(), String> {
    blocking(|| if net::flush_dns() { Ok(()) } else { Err("Could not flush the DNS cache".into()) }).await
}

/// Internet Sharing: who is on the shared adapter's cable, as [ip, mac] pairs.
#[tauri::command]
async fn neighbours(index: u32) -> Result<Vec<(String, String)>, String> {
    #[cfg(windows)]
    return blocking(move || Ok(net::neighbours(index).into_iter().map(|(ip, mac)| (ip.to_string(), mac)).collect())).await;
    #[cfg(target_os = "macos")]
    return blocking(move || Ok(mac::neighbours(index).into_iter().map(|(ip, mac)| (ip.to_string(), mac)).collect())).await;
}

/// macOS: what Internet Sharing is set to and doing, read from its own settings (Windows: null; the page
/// goes by the shared adapter's address there).
#[tauri::command]
async fn share_state() -> Result<Option<serde_json::Value>, String> {
    #[cfg(target_os = "macos")]
    return blocking(|| serde_json::to_value(mac::share_state()).map(Some).map_err(|e| e.to_string())).await;
    #[cfg(not(target_os = "macos"))]
    Ok(None)
}

/// Internet Sharing: MikroTiks on the shared adapter's cable, heard through MNDP (works before they have an IP).
#[tauri::command]
async fn mndp(address: String) -> Result<Vec<net::Mndp>, String> {
    let ip: Ipv4Addr = address.parse().map_err(|_| "Not an IPv4 address".to_string())?;
    blocking(move || net::mndp(ip, 1500)).await
}

/// Which switch and port this adapter's cable goes to: waits for its CDP or LLDP announcement (they come every
/// 30-60 s). None: nothing heard in time.
#[tauri::command]
async fn switch_port(id: String, secs: Option<u64>) -> Result<Option<lldp::Neighbour>, String> {
    blocking(move || lldp::listen(&id, secs.unwrap_or(65).min(120))).await
}

/// Before Apply: does another device already answer ARP for this address?
#[tauri::command]
async fn who_has(address: String) -> Result<Option<String>, String> {
    let ip: Ipv4Addr = address.parse().map_err(|_| "Not an IPv4 address".to_string())?;
    blocking(move || Ok(net::arp(ip))).await
}

/// Round trip in ms, or None. With `source` (the adapter's address) it goes out through that adapter.
#[tauri::command]
/// `timeout` in ms, 1500 when not given (Scan's network search asks for less).
async fn ping(address: String, source: Option<String>, timeout: Option<u32>) -> Result<Option<u32>, String> {
    let ip: Ipv4Addr = address.parse().map_err(|_| "Not an IPv4 address".to_string())?;
    let from = source.and_then(|s| s.parse().ok());
    blocking(move || Ok(net::ping(ip, from, timeout.unwrap_or(1500).clamp(100, 1500)))).await
}

/// A TCP connect to `port`: {"open": ms}, {"closed": ms} (refused: the device is there), or null (nothing answered).
#[tauri::command]
/// `timeout` in ms, 1500 when not given (Scan's port check asks for less: a LAN device answers in a few ms).
async fn tcping(address: String, port: u16, source: Option<String>, timeout: Option<u32>) -> Result<Option<net::Tcp>, String> {
    let ip: Ipv4Addr = address.parse().map_err(|_| "Not an IPv4 address".to_string())?;
    if port == 0 {
        return Err("Port must be 1 to 65535".into());
    }
    let from = source.and_then(|s| s.parse().ok());
    blocking(move || Ok(net::tcping(ip, port, from, timeout.unwrap_or(1500).clamp(100, 1500)))).await
}

/// Opens a device's web page (Scan, Check ports) in the default browser. Only an IPv4 address and a port
/// go into the URL, so nothing else can be opened through it.
#[tauri::command(async)]
fn open_device(address: String, port: u16, tls: bool) -> Result<(), String> {
    let ip: Ipv4Addr = address.parse().map_err(|_| "Not an IPv4 address".to_string())?;
    open_url(&format!("{}://{ip}:{port}/", if tls { "https" } else { "http" }))
}

/// Scan: who holds this address, seen from the adapter (`index`, its own `source` address).
#[tauri::command]
async fn scan_host(address: String, source: Option<String>, index: u32) -> Result<Option<net::Host>, String> {
    let ip: Ipv4Addr = address.parse().map_err(|_| "Not an IPv4 address".to_string())?;
    let from = source.and_then(|s| s.parse().ok());
    blocking(move || Ok(net::scan_host(ip, from, index))).await
}

/// Scan: the address the system itself would ask `address` from, so a range behind a VPN is asked through the VPN.
#[tauri::command]
fn route_source(address: String) -> Result<Option<Ipv4Addr>, String> {
    Ok(net::route_source(address.parse().map_err(|_| "Not an IPv4 address".to_string())?))
}

/// Scan: the ranges connected adapters lead to; the view lists the ones behind a VPN.
#[tauri::command]
async fn vpn_ranges() -> Result<Vec<adapters::VpnRange>, String> {
    blocking(|| Ok(adapters::vpn_ranges())).await
}

/// Speed test out through the adapter (`index`, its own `source` address); the view hears how it goes over `events`.
/// Resolves when the test is over; a stopped one just ends.
#[tauri::command]
async fn speed_test(index: u32, source: String, events: tauri::ipc::Channel<serde_json::Value>) -> Result<(), String> {
    let src: Ipv4Addr = source.parse().map_err(|_| "Not an IPv4 address".to_string())?;
    blocking(move || speed::run(index, src, |v| { let _ = events.send(v); })).await
}

#[tauri::command]
fn speed_stop() {
    speed::stop();
}

/// Settings, Updates: the newer version on GitHub (or that winget has, when winget installed this copy), or None.
#[tauri::command]
async fn update_check() -> Result<Option<serde_json::Value>, String> {
    blocking(update::check).await
}

/// Downloads and installs `version` (signature checked), sending "update-progress" (0 to 1) as it comes. When winget
/// does it, nothing is sent.
#[tauri::command]
async fn update_install(app: tauri::AppHandle, version: String) -> Result<(), String> {
    blocking(move || update::install(&version, |p| { let _ = app.emit("update-progress", p); })).await
}

/// Starts the new exe and closes this one.
#[tauri::command]
fn update_restart(app: tauri::AppHandle) -> Result<(), String> {
    let exe = update::exe()?;
    std::process::Command::new(exe).args(["--updated", &format!("--after={}", std::process::id())]).spawn().map_err(|e| e.to_string())?;
    app.exit(0);
    Ok(())
}

/// The gateway's name, if it gives one.
#[tauri::command]
async fn hostname(address: String) -> Result<Option<String>, String> {
    let ip: Ipv4Addr = address.parse().map_err(|_| "Not an IPv4 address".to_string())?;
    blocking(move || Ok(net::hostname(ip))).await
}

#[tauri::command]
fn computer_name() -> String {
    net::computer_name()
}

/// Info's public IP, only when the user asks for it, out through the adapter on screen: the same Cloudflare answer the speed test uses.
#[tauri::command]
async fn public_ip(index: u32, source: String) -> Result<serde_json::Value, String> {
    let src: Ipv4Addr = source.parse().map_err(|_| "Not an IPv4 address".to_string())?;
    blocking(move || speed::whois(index, src)).await
}

/// Who made the card behind a MAC, from the built-in IEEE list. Off the main thread, like the
/// other quick commands marked async: the first call unpacks the list, a few ms, during first paint.
#[tauri::command(async)]
fn vendor(mac: String) -> Option<&'static str> {
    net::vendor(&mac)
}

/// Network Connections on Windows, System Settings' Network pane on macOS.
#[tauri::command(async)]
fn open_ncpa() -> Result<(), String> {
    if cfg!(target_os = "macos") {
        return open_url("x-apple.systempreferences:com.apple.Network-Settings.extension");
    }
    hidden("control").arg("ncpa.cpl").spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// The relay that turns a report into a GitHub issue (worker/ in this repo); the token lives there, not here.
const FEEDBACK_HOST: &str = "octet-feedback.kreechaichana3.workers.dev";

/// Settings → Feedback: posts the text with the version and system, returns the issue number.
#[tauri::command(async)]
fn send_feedback(kind: String, text: String) -> Result<u64, String> {
    use std::io::{Read, Write};
    let body = serde_json::json!({ "kind": kind, "text": text, "system": system_info() }).to_string();
    let tcp = std::net::TcpStream::connect((FEEDBACK_HOST, 443)).map_err(|_| "No connection to the report service".to_string())?;
    tcp.set_read_timeout(Some(std::time::Duration::from_secs(20))).ok();
    let mut s = native_tls::TlsConnector::new().map_err(|e| e.to_string())?.connect(FEEDBACK_HOST, tcp).map_err(|e| format!("TLS: {e}"))?;
    // HTTP/1.0: the answer comes whole, never chunked.
    write!(s, "POST / HTTP/1.0\r\nHost: {FEEDBACK_HOST}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).map_err(|e| e.to_string())?;
    let mut out = String::new();
    let _ = s.read_to_string(&mut out);   // the server closes; a TLS close without notify still leaves the text
    let (head, rest) = out.split_once("\r\n\r\n").unwrap_or((&out, ""));
    if head.split(' ').nth(1) != Some("200") {
        return Err(if rest.trim().is_empty() { "The report service didn't answer".into() } else { rest.trim().into() });
    }
    serde_json::from_str::<serde_json::Value>(rest).ok().and_then(|v| v["number"].as_u64()).ok_or_else(|| "Sent, but no issue number came back".into())
}

/// Every profile, as a file in Downloads. Returns its path.
#[tauri::command]
async fn save_profiles(app: tauri::AppHandle, text: String) -> Result<String, String> {
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    blocking(move || save_new(&dir, "Octet-profiles", "json", &text).map(|p| p.display().to_string())).await
}

/// Asks for a profile file (Windows; elsewhere the page's own file window works). Returns its name and bytes, up to one
/// past the page's limit of 1,000,000, or None when closed without one.
#[tauri::command]
async fn open_profiles(window: tauri::WebviewWindow) -> Result<Option<(String, Vec<u8>)>, String> {
    #[cfg(windows)]
    {
        use std::io::Read;
        let owner = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
        blocking(move || {
            let Some(path) = win::pick_file(owner, "Octet, Simple IP Config", "*.json;*.ini")? else { return Ok(None) };
            let mut bytes = Vec::new();
            std::fs::File::open(&path).and_then(|f| f.take(1_000_001).read_to_end(&mut bytes)).map_err(|e| e.to_string())?;
            Ok(Some((path.file_name().unwrap_or_default().to_string_lossy().into_owned(), bytes)))
        }).await
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        Ok(None)
    }
}

/// Writes `text` to a file of its own in `dir`: "name.ext", or "name (2).ext" and so on when that is taken.
fn save_new(dir: &std::path::Path, name: &str, ext: &str, text: &str) -> Result<std::path::PathBuf, String> {
    use std::io::Write;
    for n in 1..1000 {
        let path = dir.join(if n == 1 { format!("{name}.{ext}") } else { format!("{name} ({n}).{ext}") });
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut f) => return f.write_all(text.as_bytes()).map(|_| path).map_err(|e| e.to_string()),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Err(format!("Too many {name} files in {}", dir.display()))
}

/// Opens one of Octet's own pages in the default browser. A fixed list, so the
/// page can't be made to launch anything else.
#[tauri::command(async)]
fn open_link(which: String) -> Result<(), String> {
    let url = match which.as_str() {
        "repo" => "https://github.com/octet-app/octet",
        "releases" => "https://github.com/octet-app/octet/releases",
        "notices" => "https://github.com/octet-app/octet/blob/main/THIRD-PARTY-NOTICES.md",
        "simpleip" => "https://github.com/KurtisLiggett/Simple-IP-Config",
        // The bug form (.github/ISSUE_TEMPLATE/bug.yml) with the version and system filled in; nothing from the
        // page goes into the address.
        "issue" => {
            let enc: String = system_info().bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect();
            return open_url(&format!("https://github.com/octet-app/octet/issues/new?template=bug.yml&octet={enc}"));
        }
        _ => return Err("Unknown link".into()),
    };
    open_url(url)
}

/// About: the version, the OS and the WebView, to paste into a ticket or an issue.
#[tauri::command(async)]
fn system_info() -> String {
    let web = tauri::webview_version().unwrap_or_else(|_| "?".into());
    // The chip as each OS names it: x64 and ARM64 on Windows, Intel and Apple silicon on a Mac.
    let chip = match (cfg!(windows), std::env::consts::ARCH) {
        (true, "x86_64") => "x64", (true, "aarch64") => "ARM64", (false, "x86_64") => "Intel", (false, "aarch64") => "Apple silicon", (_, a) => a,
    };
    format!("{} · {} · {} {web} · {chip}", env!("CARGO_PKG_VERSION"), adapters::os_name(), if cfg!(windows) { "WebView2" } else { "WebKit" })
}

// ---- "Always run as administrator": a marker file in %APPDATA%\Octet ----

fn admin_marker() -> Option<std::path::PathBuf> {
    std::env::var_os("APPDATA").map(|d| std::path::Path::new(&d).join("Octet").join("run-as-admin"))
}

fn always_admin() -> bool {
    admin_marker().is_some_and(|p| p.exists())
}

#[derive(serde::Serialize)]
struct AdminState {
    elevated: bool,
    always: bool,
}

#[tauri::command]
fn admin_state() -> AdminState {
    AdminState { elevated: net::elevated(), always: always_admin() }
}

#[tauri::command]
fn set_always_admin(on: bool) -> Result<(), String> {
    let p = admin_marker().ok_or("No APPDATA folder")?;
    if on {
        std::fs::create_dir_all(p.parent().unwrap()).map_err(|e| e.to_string())?;
        std::fs::write(&p, b"").map_err(|e| e.to_string())
    } else {
        match std::fs::remove_file(&p) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        }
    }
}

/// Whether Octet starts with Windows, in the tray (see startup.rs). macOS has its own list for that.
#[tauri::command]
fn starts_with_windows() -> bool {
    #[cfg(windows)]
    return startup::Keys::windows().is_on();
    #[cfg(not(windows))]
    false
}

#[tauri::command]
fn set_start_with_windows(on: bool) -> Result<(), String> {
    #[cfg(windows)]
    return startup::Keys::windows().set(on, &std::env::current_exe().map_err(|e| e.to_string())?);
    #[cfg(not(windows))]
    Err(format!("Only on Windows ({on})"))
}

/// Start an elevated copy now and close this one. Err if UAC was declined.
/// Off the main thread: ShellExecuteEx waits for the UAC answer, and the window would hang meanwhile.
#[tauri::command]
async fn restart_as_admin(app: tauri::AppHandle) -> Result<(), String> {
    blocking(move || {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        change::run_as_admin(&exe, &format!("--restarted --after={}", std::process::id()), false)?;
        app.exit(0);
        Ok(())
    }).await
}

/// Started by Windows at sign-in: the window stays in the tray until it is asked for.
fn in_tray() -> bool {
    #[cfg(windows)]
    return std::env::args().any(|a| a == startup::FLAG);
    #[cfg(not(windows))]
    false
}

/// The page has painted its first frame: show the window now, so it never opens white.
#[tauri::command]
fn ready(window: tauri::WebviewWindow) {
    if in_tray() {
        return;
    }
    let _ = window.show();
    let _ = window.set_focus();
}

static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

/// Until process `pid` has closed (5 s at most).
fn wait_for(pid: u32) {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::{Foundation::CloseHandle, System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject}};
        let h = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
        if !h.is_null() {
            WaitForSingleObject(h, 5000);
            CloseHandle(h);
            return;
        }
    }
    let _ = pid;
    std::thread::sleep(std::time::Duration::from_millis(700)); // can't watch it: the old fixed wait
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if let [_, flag, request, out, id @ ..] = args.as_slice() && flag == "--elevated" {
        std::process::exit(change::run_elevated(request, out, id.first().map(String::as_str)));
    }
    // An AI's read-only tools over stdin/stdout (see mcp.rs): no window, no single-instance hand-off, never elevated.
    // A GUI-subsystem exe still reads and writes the pipes its launcher gives it.
    if args.get(1).is_some_and(|a| a == "--mcp") {
        mcp::run();
        return;
    }
    // Running as administrator (Always run as admin): WebView2 takes extra browser arguments, even another browser
    // folder, from WEBVIEW2_* variables, which any program of yours can set (HKCU\Environment). One of them opens a
    // debugging port, through which a program without admin rights could drive this window and change the network.
    if net::elevated() {
        for (k, _) in std::env::vars_os().filter(|(k, _)| k.to_string_lossy().to_ascii_uppercase().starts_with("WEBVIEW2_")) {
            unsafe { std::env::remove_var(k) };   // still one thread: nothing else reads the environment yet
        }
    }
    let restarted = args.iter().any(|a| a == "--restarted");
    // After an update or a restart as admin: let the copy that started this one close first, or single-instance
    // would hand off to it (and both would be gone). Then start as usual (elevated again if set to).
    if let Some(pid) = args.iter().find_map(|a| a.strip_prefix("--after=")?.parse().ok()) {
        wait_for(pid);
    } else if args.iter().any(|a| a == "--updated" || a == "--restarted") {
        std::thread::sleep(std::time::Duration::from_millis(700));   // started by 0.2.0 or older, which pass no pid
    }
    if !restarted && !in_tray() && always_admin() && !args.iter().any(|a| a == "--admin") && !net::elevated() && let Ok(exe) = std::env::current_exe() {
        // No window or single-instance lock exists yet, so the elevated copy needn't wait.
        #[cfg(windows)]
        let params = shortcut::asked(&args).map_or("--admin".into(), |p| format!("--admin {}", shortcut::args(&p)));
        #[cfg(not(windows))]
        let params = "--admin".to_string();
        if change::run_as_admin(&exe, &params, false).is_ok() {
            return;
        }
    } // UAC declined: carry on without admin rights.
    #[cfg(windows)]
    if let Some(pick) = shortcut::asked(&args) {
        shortcut::keep(pick);   // the page takes it once it has read the adapters
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| started_again(app, &args)))   // it may be hidden in the tray
        // Closing hides to the tray (Windows: the X, Alt+F4, the taskbar) or the menu bar (macOS: the red button, ⌘W),
        // and Octet keeps running; Quit in that menu (or ⌘Q) exits. On a Mac it also leaves the Dock until it is opened again.
        .on_window_event(|w, e| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                api.prevent_close();
                let _ = w.hide();
                #[cfg(target_os = "macos")]
                let _ = w.app_handle().set_dock_visibility(false);
            }
        })
        .setup(|app| {
            update::tidy();   // only the primary instance may clean up a previous update
            let _ = APP.set(app.handle().clone());
            // Taskbar and Alt+Tab take the window's own icon; give it the large one explicitly.
            if let (Some(w), Ok(icon)) = (app.get_webview_window("main"), tauri::image::Image::from_bytes(include_bytes!("../icons/128x128@2x.png"))) {
                let _ = w.set_icon(icon);
            }
            // Windows: no system title bar (the page draws its own X and drag strip), and X hides to the tray.
            #[cfg(windows)]
            {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.set_decorations(false);
                    // No shadow: with one, Windows keeps a 1 px frame that it paints in the accent colour.
                    // Windows 11 still rounds the corners when asked.
                    let _ = w.set_shadow(false);
                    if let Ok(hwnd) = w.hwnd() {
                        use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND};
                        let round = DWMWCP_ROUND;
                        unsafe { DwmSetWindowAttribute(hwnd.0 as _, DWMWA_WINDOW_CORNER_PREFERENCE as u32, (&raw const round).cast(), 4) };
                    }
                }
                tray::install(app.handle())?;
                if let Ok(exe) = std::env::current_exe() {
                    startup::Keys::windows().follow(&exe);
                }
            }
            // macOS: the same in the menu bar, with the quick changes in its menu (see menubar.rs).
            #[cfg(target_os = "macos")]
            menubar::install(app.handle())?;
            // If the page never calls ready, show the window anyway.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(3));
                if !in_tray() && let Some(w) = handle.get_webview_window("main")
                    && !w.is_visible().unwrap_or(true) { let _ = w.show(); }
            });
            // Wi-Fi names are location data on macOS: ask once, so the header can show the network.
            #[cfg(target_os = "macos")]
            mac::ask_location();
            // Windows calls this on its own thread for every interface or address change.
            net::watch(|| {
                if let Some(app) = APP.get() {
                    let _ = app.emit("net-changed", ());
                    #[cfg(target_os = "macos")]
                    menubar::refresh(app);
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            read_adapters, change, tray_update, tray_profiles, make_shortcut, launch_pick, show_window, flush_dns, who_has, neighbours, share_state, mndp, switch_port, ping, tcping, open_device, scan_host, route_source, vpn_ranges, speed_test, speed_stop, hostname, vendor, computer_name, public_ip, open_ncpa, open_link, save_profiles, open_profiles, system_info, send_feedback, update_check, update_install, update_restart, ready, admin_state, set_always_admin, starts_with_windows, set_start_with_windows, restart_as_admin
        ])
        .build(tauri::generate_context!())
        .expect("failed to start Octet")
        .run(|_app, _e| {
            // macOS: clicking Octet in the Dock, or opening it again from Applications, brings back a hidden window.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _e { bring(_app); }
        });
}

/// Shows the window again: from the tray or menu bar, a second launch, or (macOS) the Dock. On a Mac it comes back
/// to the Dock with it.
fn bring(app: &tauri::AppHandle) {
    #[cfg(target_os = "macos")]
    let _ = app.set_dock_visibility(true);
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

#[cfg(all(test, windows))]
mod tests {
    #[test]
    fn runs_windows_tools_from_the_system_folders_only() {
        let sys = super::tool("netsh").parent().unwrap().to_path_buf();
        assert!(sys.ends_with("System32") || sys.ends_with("system32"), "{sys:?}");
        for t in ["netsh", "control", "explorer", r"WindowsPowerShell\v1.0\powershell.exe"] {
            let p = super::tool(t);
            assert!(p.is_absolute() && p.exists(), "{t}: {p:?}");
        }
        // What a failed folder lookup gives: nothing starts, not even a netsh.exe in the current folder.
        assert!(std::process::Command::new(std::path::Path::new(super::NO_FOLDER).join("netsh.exe")).spawn().is_err());
    }

    #[test]
    fn saves_beside_a_file_that_is_there() {
        let dir = std::env::temp_dir().join(format!("octet-save-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (a, b) = (super::save_new(&dir, "p", "json", "one").unwrap(), super::save_new(&dir, "p", "json", "two").unwrap());
        assert_eq!((std::fs::read_to_string(&a).unwrap(), std::fs::read_to_string(&b).unwrap()), ("one".into(), "two".into()));
        assert!(b.ends_with("p (2).json"), "{b:?}");
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(super::save_new(&dir, "p", "json", "x").is_err());
    }

    #[test]
    fn a_change_that_panics_does_not_block_the_next() {
        assert!(std::panic::catch_unwind(|| super::one_change::<()>(|| panic!("on purpose"))).is_err());
        assert_eq!(super::one_change(|| super::one_change(|| Ok(1))), Err("Another change is still running".into()));
        assert_eq!(super::one_change(|| Ok(2)), Ok(2));
    }

    #[test]
    fn waits_for_the_old_copy_to_close() {
        let mut child = std::process::Command::new("ping").args(["-n", "2", "127.0.0.1"]).stdout(std::process::Stdio::null()).spawn().unwrap();
        let t = std::time::Instant::now();
        super::wait_for(child.id());
        assert!(child.try_wait().unwrap().is_some(), "returned before it closed");
        assert!(t.elapsed() < std::time::Duration::from_secs(5));
    }
}
