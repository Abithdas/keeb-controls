// Windows: keeps the app in the notification area when its window is closed, if the person chose that.
use crate::{end_live_colours, pc, Womier};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Manager, State, Window};

const TRAY: &str = "tray";

#[derive(Default)]
pub struct Background(AtomicBool);

#[derive(serde::Serialize)]
pub struct Options {
    tray: bool,
    autostart: bool,
}

// The choice is a file, because it is needed before the page is there.
fn mark(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(|e| e.to_string())?.join("keep-running"))
}

pub fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        window.show().ok();
        window.unminimize().ok();
        window.set_focus().ok();
    }
}

fn add_icon(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Keeb Controls", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let mut icon = TrayIconBuilder::with_id(TRAY)
        .tooltip("Keeb Controls")
        .menu(&Menu::with_items(app, &[&open, &quit])?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show(app),
            _ => {
                end_live_colours(&app.state::<Womier>());
                app.exit(0);
            }
        })
        .on_tray_icon_event(|icon, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show(icon.app_handle());
            }
        });
    if let Some(image) = app.default_window_icon() {
        icon = icon.icon(image.clone());
    }
    icon.build(app).map(|_| ())
}

fn set(app: &AppHandle, on: bool) -> Result<(), String> {
    let state = app.state::<Background>();
    if on && !state.0.load(Ordering::Relaxed) {
        add_icon(app).map_err(|e| e.to_string())?;
    } else if !on {
        app.remove_tray_by_id(TRAY);
    }
    state.0.store(on, Ordering::Relaxed);
    Ok(())
}

pub fn setup(app: &mut App) {
    let app = app.handle();
    let keep = mark(app).is_ok_and(|file| file.exists()) && set(app, true).is_ok();
    if pc::starts_with_windows() {
        pc::start_with_windows(true).ok(); // the program file may have been moved since
    }
    if !(keep && std::env::args().any(|a| a == "--hidden")) {
        show(app);
    }
}

// True when the window should stay, only hidden.
pub fn hide_instead(window: &Window) -> bool {
    window.state::<Background>().0.load(Ordering::Relaxed) && window.hide().is_ok()
}

#[tauri::command]
pub fn background(state: State<Background>) -> Options {
    Options { tray: state.0.load(Ordering::Relaxed), autostart: pc::starts_with_windows() }
}

#[tauri::command]
pub fn set_background(tray: bool, autostart: bool, app: AppHandle) -> Result<(), String> {
    let file = mark(&app)?;
    if tray {
        std::fs::create_dir_all(file.parent().unwrap_or(&file)).and_then(|()| std::fs::write(&file, "")).map_err(|e| e.to_string())?;
    } else if file.exists() {
        std::fs::remove_file(&file).map_err(|e| e.to_string())?;
    }
    set(&app, tray)?;
    pc::start_with_windows(tray && autostart) // without the icon there would be no way to reach a hidden window
}
