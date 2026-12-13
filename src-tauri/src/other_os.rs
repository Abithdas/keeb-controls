// Most extras need Windows. On a Mac and on Linux the page says so and never calls these.
pub mod knob {
    #[derive(Default)]
    pub struct Knob;

    #[tauri::command]
    pub fn knob_set(gestures: Vec<String>) -> Result<(), String> {
        if gestures.is_empty() {
            return Ok(());
        }
        Err("Knob gestures work only on Windows".to_string())
    }
}

pub mod sound {
    #[derive(Default)]
    pub struct Sound;

    #[tauri::command]
    pub fn audio_start() -> Result<(), String> {
        Err("In the app, music lighting works only on Windows. Use this page in Chrome instead".to_string())
    }

    #[tauri::command]
    pub fn audio_samples() -> Result<Vec<f32>, String> {
        audio_start().map(|()| vec![])
    }

    #[tauri::command]
    pub fn audio_stop() {}
}

pub mod background {
    use tauri::{App, Manager, Window};

    #[derive(Default)]
    pub struct Background;

    pub fn setup(app: &mut App) {
        if let Some(window) = app.get_webview_window("main") {
            window.show().ok();
        }
    }

    pub fn hide_instead(_: &Window) -> bool {
        false
    }

    #[tauri::command]
    pub fn background() -> Result<(), String> {
        Err("Only on Windows".to_string())
    }

    #[tauri::command]
    pub fn set_background() -> Result<(), String> {
        background()
    }
}

pub mod pc {
    pub fn start(target: &str) -> bool {
        let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
        std::process::Command::new(opener).arg(target).status().is_ok_and(|s| s.success())
    }

    #[tauri::command]
    pub fn front_app() -> Option<String> {
        None
    }

    #[tauri::command]
    pub fn open_apps() -> Vec<String> {
        vec![]
    }

    #[tauri::command]
    pub fn pick_program() -> Option<String> {
        None
    }

    #[tauri::command]
    pub fn pc_status() -> Result<(), String> {
        Err("Only on Windows".to_string())
    }

    #[tauri::command]
    pub fn screen_colours() -> Result<(), String> {
        pc_status()
    }

    #[tauri::command]
    pub fn notify() -> Result<(), String> {
        pc_status()
    }
}
