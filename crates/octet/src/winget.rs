//! Octet installed with winget (Windows). winget keeps the SHA-256 of the exe it put there and will neither upgrade nor
//! uninstall a file that has changed since, so this copy never downloads its own updates: update.rs has winget do it.

use std::os::windows::ffi::OsStringExt;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use windows::core::HSTRING;
use windows_sys::Win32::System::Registry::*;

/// Octet's name in winget's public list.
const ID: &str = "octet-app.Octet";
/// What winget writes about it when it came from that list: its line in Windows' Installed apps.
const KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\octet-app.Octet_Microsoft.Winget.Source_8wekyb3d8bbwe";
/// That list on GitHub: one folder per version.
const LIST: &str = "/repos/microsoft/winget-pkgs/contents/manifests/o/octet-app/Octet";

/// The exe winget installed, when this copy is that one. Looked up once: winget rewrites its line during an upgrade.
pub fn exe() -> Option<&'static Path> {
    static EXE: OnceLock<Option<PathBuf>> = OnceLock::new();
    EXE.get_or_init(|| {
        let me = std::env::current_exe().ok()?;
        // For this user, or (--scope machine) for everyone.
        [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE].into_iter().filter_map(|root| target(root, KEY)).find(|exe| same(exe, &me))
    }).as_deref()
}

fn target(root: HKEY, key: &str) -> Option<PathBuf> {
    let mut buf = [0u16; 1024];
    let mut len = size_of_val(&buf) as u32;
    let code = unsafe { RegGetValueW(root, HSTRING::from(key).as_ptr(), HSTRING::from("TargetFullPath").as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut len) };
    (code == 0).then(|| std::ffi::OsString::from_wide(&buf[..(len as usize / 2).saturating_sub(1)]).into())
}

/// One file, whatever it was called by: started as `octet`, this copy's path is winget's link to it.
fn same(a: &Path, b: &Path) -> bool {
    matches!((a.canonicalize(), b.canonicalize()), (Ok(a), Ok(b)) if a == b)
}

/// The newest version winget has. A release gets there hours or days after GitHub has it.
pub fn latest() -> Result<Option<String>, String> {
    crate::net::https_get("api.github.com", LIST).map(|list| newest(&list)).ok_or("Could not reach GitHub".into())
}

fn newest(list: &[u8]) -> Option<String> {
    let list: serde_json::Value = serde_json::from_slice(list).ok()?;
    list.as_array()?.iter().filter(|e| e["type"] == "dir").filter_map(|e| e["name"].as_str())
        .filter(|name| crate::update::is_version(name)).max_by_key(|name| crate::update::numbers(name)).map(String::from)
}

/// Has winget put `version` where `exe` is. That file must not be running: winget deletes it first.
pub fn upgrade(version: &str, exe: &Path) -> Result<(), String> {
    let local = std::env::var_os("LOCALAPPDATA").ok_or("No LOCALAPPDATA folder")?;
    let winget = Path::new(&local).join(r"Microsoft\WindowsApps\winget.exe");
    let out = crate::hidden(&winget.to_string_lossy())
        .args(["upgrade", "--id", ID, "--exact", "--source", "winget", "--version", version, "--silent", "--disable-interactivity"])
        // Where it is now: winget forgets a folder chosen with --location, and would move Octet to its usual one.
        .arg("--location").arg(exe.parent().unwrap_or(exe))
        .stdin(std::process::Stdio::null()).output().map_err(|e| format!("Could not start winget: {e}"))?;
    match out.status.code().unwrap_or(-1) as u32 {
        0 => Ok(()),
        // "No applicable update" and "no such version": GitHub shows a version a while before winget itself knows it.
        0x8A15_002B | 0x8A15_0017 => Err(format!("winget doesn't have {version} yet")),
        code => Err(format!("winget failed (0x{code:08X})")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_newest_version_winget_lists() {
        let list = br#"[{"name":"0.9.1","type":"dir"},{"name":"0.10.0","type":"dir"},{"name":"Beta","type":"dir"},{"name":"9.9.9","type":"file"},{"name":"0.2.0","type":"dir"}]"#;
        assert_eq!(newest(list).as_deref(), Some("0.10.0"));
        assert_eq!(newest(b"[]"), None);
        assert_eq!(newest(br#"{"message":"Not Found"}"#), None);
    }

    #[test]
    fn finds_the_file_winget_installed() {
        struct Scratch(String);
        impl Drop for Scratch {
            fn drop(&mut self) {
                unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, HSTRING::from(self.0.as_str()).as_ptr()) };
            }
        }
        assert!(KEY.contains(&format!(r"\{ID}_")));
        let key = Scratch(format!(r"Software\Octet-test-{}-winget", std::process::id()));
        assert_eq!(target(HKEY_CURRENT_USER, &key.0), None, "not installed with winget");

        let says = |path: &str| {
            let v: Vec<u16> = path.encode_utf16().chain([0]).collect();
            assert_eq!(unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, HSTRING::from(key.0.as_str()).as_ptr(), HSTRING::from("TargetFullPath").as_ptr(), REG_SZ, v.as_ptr().cast(), (v.len() * 2) as u32) }, 0);
            target(HKEY_CURRENT_USER, &key.0).unwrap()
        };
        let me = std::env::current_exe().unwrap();
        assert!(same(&says(&me.to_string_lossy().to_uppercase()), &me), "the same file, spelled another way");
        assert!(!same(&says(r"C:\ช่าง\Octet.exe"), &me), "winget's copy is another one, and gone");
        assert!(!same(&says(r"C:\Windows\explorer.exe"), &me), "winget's copy is another one");
    }
}
