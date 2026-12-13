// Knob gestures and recording the sound need Windows. On a Mac and on Linux the page says so and never calls these.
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
