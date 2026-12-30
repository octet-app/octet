//! Desktop shortcuts to a profile (Windows): `Octet.exe --apply "<profile>" --adapter "<adapter id>"`. Any program can
//! start Octet with those words, so they only hand the pick to the page, which goes through its Apply and the permission
//! prompt. With Octet already elevated there is no prompt to stop it: the page then fills the form and applies nothing.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance, IPersistFile};
use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};
use windows::core::{HSTRING, Interface};

/// (adapter id, profile): "" is Automatic (DHCP).
pub type Pick = (String, String);

/// What a shortcut asked for, until the page takes it.
static ASKED: Mutex<Option<Pick>> = Mutex::new(None);

pub fn keep(p: Pick) {
    *ASKED.lock().unwrap() = Some(p);
}

pub fn take() -> Option<Pick> {
    ASKED.lock().unwrap().take()
}

/// The four words together, so a profile named like a flag is still only a name.
pub fn asked(args: &[String]) -> Option<Pick> {
    args.windows(4).find(|w| w[0] == "--apply" && w[2] == "--adapter").map(|w| (w[3].clone(), w[1].clone()))
}

pub fn args((adapter, profile): &Pick) -> String {
    format!("--apply {} --adapter {}", quoted(profile), quoted(adapter))
}

/// One word of a Windows command line: backslashes count only before a quote, and are doubled there.
fn quoted(s: &str) -> String {
    let (mut out, mut slashes) = (String::from("\""), 0);
    for c in s.chars() {
        if c == '"' {
            out.push_str(&"\\".repeat(slashes + 1));
        }
        slashes = if c == '\\' { slashes + 1 } else { 0 };
        out.push(c);
    }
    out + &"\\".repeat(slashes) + "\""
}

/// Makes the shortcut in `dir` and returns its path. One that is there stays: a number is added.
pub fn make(dir: &Path, title: &str, exe: &Path, pick: &Pick) -> Result<PathBuf, String> {
    let title: String = title.chars().map(|c| if c.is_control() || r#"<>:"/\|?*"#.contains(c) { '_' } else { c }).collect();
    let path = (1..1000).map(|n| dir.join(if n == 1 { format!("{title}.lnk") } else { format!("{title} ({n}).lnk") }))
        .find(|p| !p.exists()).ok_or("Too many shortcuts with this name")?;
    let _com = crate::win::Com::new()?;
    unsafe {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).map_err(|e| e.to_string())?;
        link.SetPath(&HSTRING::from(exe)).map_err(|e| e.to_string())?;
        link.SetArguments(&HSTRING::from(args(pick))).map_err(|e| e.to_string())?;
        link.cast::<IPersistFile>().and_then(|f| f.Save(&HSTRING::from(path.as_path()), true)).map_err(|e| e.to_string())?;
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The words Windows gives a program started with this command line.
    fn split(line: &str) -> Vec<String> {
        let wide: Vec<u16> = format!("Octet.exe {line}").encode_utf16().chain([0]).collect();
        let mut n = 0;
        unsafe {
            let v = windows_sys::Win32::UI::Shell::CommandLineToArgvW(wide.as_ptr(), &mut n);
            (0..n as usize).map(|i| HSTRING::from_wide(windows::core::PCWSTR(*v.add(i)).as_wide()).to_string()).collect()
        }
    }

    #[test]
    fn a_name_survives_the_command_line() {
        for name in ["", "Office", "PLC line 2", r#"a "b" \"#, r"C:\x\\", r#"\\" --adapter "9"#, "--adapter", "ช่าง & %PATH%"] {
            let pick = ("{4D36E972}".to_string(), name.to_string());
            assert_eq!(asked(&split(&args(&pick))), Some(pick.clone()), "{name}");
            assert_eq!(asked(&split(&format!("--admin {}", args(&pick)))), Some(pick), "handed to the elevated copy");
        }
        assert_eq!(asked(&split("--apply Office")), None);
    }

    #[test]
    fn makes_a_shortcut_windows_reads_back() {
        let dir = std::env::temp_dir().join(format!("octet-lnk-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let exe = std::env::current_exe().unwrap();
        let pick = ("{4D36E972}".to_string(), "R/D: ช่าง".to_string());
        let (a, b) = (make(&dir, "R/D: ช่าง - Ethernet", &exe, &pick).unwrap(), make(&dir, "R/D: ช่าง - Ethernet", &exe, &pick).unwrap());
        assert!(a.ends_with("R_D_ ช่าง - Ethernet.lnk") && b.ends_with("R_D_ ช่าง - Ethernet (2).lnk"), "{a:?} {b:?}");
        let _com = crate::win::Com::new().unwrap();
        let mut buf = [0u16; 1024];
        unsafe {
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
            link.cast::<IPersistFile>().unwrap().Load(&HSTRING::from(b.as_path()), windows::Win32::System::Com::STGM(0)).unwrap();
            link.GetArguments(&mut buf).unwrap();
        }
        let line = String::from_utf16_lossy(&buf[..buf.iter().position(|c| *c == 0).unwrap()]);
        assert_eq!(asked(&split(&line)), Some(pick));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
