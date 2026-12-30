//! The tray icon's menu on Windows: per adapter, the profiles it can take. The page owns the profiles and applies the
//! one picked, with its own checks (`pfApply` in ui/index.html); this only draws the menu it is told. The macOS menu
//! bar is menubar.rs.

use serde::Deserialize;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Wry};

#[derive(Deserialize)]
pub struct Card {
    id: String,
    name: String,
    /// The profile it has now: "" is Automatic (DHCP), None a setup that is no profile.
    now: Option<String>,
}

pub fn install(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    TrayIconBuilder::with_id("main")
        .icon(app.default_window_icon().cloned().ok_or("no icon")?)
        .tooltip("Octet")
        .menu(&build(app, &[], &[])?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id.as_ref() {
            "open" => crate::bring(app),
            "quit" => app.exit(0),
            id => if let Some(pick) = picked(id) {
                let _ = app.emit("tray", serde_json::json!({ "profile": pick }));
            },
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e { crate::bring(tray.app_handle()); }
        })
        .build(app)?;
    Ok(())
}

pub fn set(app: &AppHandle, cards: &[Card], profiles: &[String]) -> tauri::Result<()> {
    match app.tray_by_id("main") {
        Some(t) => t.set_menu(Some(build(app, cards, profiles)?)),
        None => Ok(()),
    }
}

fn build(app: &AppHandle, cards: &[Card], profiles: &[String]) -> tauri::Result<Menu<Wry>> {
    let m = Menu::new(app)?;
    for c in cards {
        let sub = Submenu::new(app, label(&c.name), true)?;
        let item = |name: &str, text: &str| CheckMenuItem::with_id(app, item_id(&c.id, name), label(text), true, c.now.as_deref() == Some(name), None::<&str>);
        sub.append(&item("", "Automatic (DHCP)")?)?;
        if !profiles.is_empty() {
            sub.append(&PredefinedMenuItem::separator(app)?)?;
        }
        for p in profiles {
            sub.append(&item(p, p)?)?;
        }
        m.append(&sub)?;
    }
    if !cards.is_empty() {
        m.append(&PredefinedMenuItem::separator(app)?)?;
    }
    m.append(&MenuItem::with_id(app, "open", "Open Octet", true, None::<&str>)?)?;
    m.append(&MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?)?;
    Ok(m)
}

/// A menu takes "&" as the mark of an access key: doubled, it is shown.
fn label(text: &str) -> String {
    text.replace('&', "&&")
}

/// The item carries what it stands for, not its place: the menu may be older than the page's list when clicked.
fn item_id(adapter: &str, profile: &str) -> String {
    format!("pf:{}", serde_json::json!([adapter, profile]))
}

fn picked(id: &str) -> Option<(String, String)> {
    serde_json::from_str(id.strip_prefix("pf:")?).ok()
}

#[cfg(test)]
mod tests {
    #[test]
    fn an_item_says_which_adapter_and_profile() {
        for (a, p) in [("{4D36E972}", ""), ("7", r#"PLC "2": ช่าง & [x]"#)] {
            assert_eq!(super::picked(&super::item_id(a, p)), Some((a.into(), p.into())));
        }
        assert_eq!(super::picked("open"), None);
        assert_eq!(super::picked("pf:[1]"), None);
        assert_eq!(super::label("R&D"), "R&&D");
    }
}
