//! Start with Windows: a line in this user's Run key, `"…\Octet.exe" --tray`, which opens Octet in the tray. It never
//! starts elevated: Windows would ask at every sign-in, and a scheduled task that skips the prompt would hand admin
//! rights to whatever sits at that path, which any program of yours can replace.

use std::path::Path;
use windows::core::HSTRING;
use windows_sys::Win32::System::Registry::*;

pub const FLAG: &str = "--tray";
const NAME: &str = "Octet";

/// Where Windows keeps them. `approved` is Task Manager's switch (Startup apps): an odd first byte is off.
pub struct Keys {
    run: HSTRING,
    approved: HSTRING,
}

impl Keys {
    pub fn windows() -> Self {
        Self::under(r"Software\Microsoft\Windows\CurrentVersion")
    }

    fn under(root: &str) -> Self {
        Self { run: format!(r"{root}\Run").into(), approved: format!(r"{root}\Explorer\StartupApproved\Run").into() }
    }

    fn line(&self) -> Option<String> {
        let mut buf = [0u16; 512];
        let mut len = size_of_val(&buf) as u32;
        let code = unsafe { RegGetValueW(HKEY_CURRENT_USER, self.run.as_ptr(), HSTRING::from(NAME).as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut len) };
        (code == 0).then(|| String::from_utf16_lossy(&buf[..(len as usize / 2).saturating_sub(1)]))
    }

    pub fn is_on(&self) -> bool {
        let mut b = [0u8; 12];
        let mut len = 12;
        let code = unsafe { RegGetValueW(HKEY_CURRENT_USER, self.approved.as_ptr(), HSTRING::from(NAME).as_ptr(), RRF_RT_REG_BINARY, std::ptr::null_mut(), b.as_mut_ptr().cast(), &mut len) };
        self.line().is_some() && !(code == 0 && b[0] & 1 == 1)
    }

    pub fn set(&self, on: bool, exe: &Path) -> Result<(), String> {
        if on {
            self.write(exe)?;
        } else {
            drop_value(&self.run)?;
        }
        drop_value(&self.approved)   // what Task Manager said was about the choice before this one
    }

    /// Octet is one file that can be moved: the line follows it to where it was last opened.
    pub fn follow(&self, exe: &Path) {
        if self.line().is_some_and(|l| l != line_for(exe)) {
            let _ = self.write(exe);
        }
    }

    fn write(&self, exe: &Path) -> Result<(), String> {
        let line: Vec<u16> = line_for(exe).encode_utf16().chain([0]).collect();
        if line.len() > 260 {
            return Err("Octet's folder path is too long for Windows to start it from".into());   // the Run key's limit
        }
        match unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, self.run.as_ptr(), HSTRING::from(NAME).as_ptr(), REG_SZ, line.as_ptr().cast(), (line.len() * 2) as u32) } {
            0 => Ok(()),
            e => Err(std::io::Error::from_raw_os_error(e as i32).to_string()),
        }
    }
}

fn line_for(exe: &Path) -> String {
    format!("\"{}\" {FLAG}", exe.display())
}

fn drop_value(key: &HSTRING) -> Result<(), String> {
    match unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), HSTRING::from(NAME).as_ptr()) } {
        0 | 2 => Ok(()), // 2: none there
        e => Err(std::io::Error::from_raw_os_error(e as i32).to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Scratch(String, Keys);
    impl Drop for Scratch {
        fn drop(&mut self) {
            unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, HSTRING::from(self.0.as_str()).as_ptr()) };
        }
    }
    fn scratch(name: &str) -> Scratch {
        let root = format!(r"Software\Octet-test-{}-{name}", std::process::id());
        let keys = Keys::under(&root);
        Scratch(root, keys)
    }

    #[test]
    fn on_off_and_after_a_move() {
        let s = scratch("move");
        let k = &s.1;
        assert!(!k.is_on(), "off until asked for");
        k.follow(Path::new(r"C:\a\Octet.exe"));
        assert_eq!(k.line(), None, "opening Octet does not turn it on");

        k.set(true, Path::new(r"C:\my apps\ช่าง\Octet.exe")).unwrap();
        assert!(k.is_on());
        assert_eq!(k.line().as_deref(), Some(r#""C:\my apps\ช่าง\Octet.exe" --tray"#));
        k.follow(Path::new(r"D:\Octet.exe"));
        assert_eq!(k.line().as_deref(), Some(r#""D:\Octet.exe" --tray"#));

        k.set(false, Path::new(r"D:\Octet.exe")).unwrap();
        assert!(!k.is_on());
        k.set(false, Path::new(r"D:\Octet.exe")).unwrap();
        assert!(k.set(true, Path::new(&format!(r"C:\{}\Octet.exe", "x".repeat(260)))).is_err(), "Windows runs no longer line");
        assert!(!k.is_on());
    }

    #[test]
    fn turned_off_in_task_manager_is_off() {
        let s = scratch("approved");
        let k = &s.1;
        let exe = Path::new(r"C:\Octet.exe");
        k.set(true, exe).unwrap();
        let says = |b: u8| {
            let v = [b, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8];
            assert_eq!(unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, k.approved.as_ptr(), HSTRING::from(NAME).as_ptr(), REG_BINARY, v.as_ptr().cast(), 12) }, 0);
        };
        says(2);
        assert!(k.is_on());
        says(3);
        assert!(!k.is_on());
        k.follow(Path::new(r"D:\Octet.exe"));
        assert!(!k.is_on(), "a move does not turn it back on");
        k.set(true, exe).unwrap();
        assert!(k.is_on(), "Octet's own switch does");
    }
}
