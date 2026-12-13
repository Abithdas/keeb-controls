// Optional knob gestures. Windows tells the app about the chosen volume-key combinations only (RegisterHotKey),
// so no other key press is ever seen here. Without a chosen gesture nothing is registered.
use std::sync::{mpsc, Mutex};
use windows::core::Result;
use windows::Media::Control::{GlobalSystemMediaTransportControlsSessionManager as Sessions, GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status};
use windows::Win32::Devices::Display::{
    DestroyPhysicalMonitors, GetMonitorBrightness, GetNumberOfPhysicalMonitorsFromHMONITOR, GetPhysicalMonitorsFromHMONITOR, SetMonitorBrightness, PHYSICAL_MONITOR,
};
use windows::Win32::Foundation::{LPARAM, POINT, WPARAM};
use windows::Win32::Graphics::Gdi::{MonitorFromPoint, MONITOR_DEFAULTTOPRIMARY};
use windows::Win32::Media::Audio::{eConsole, eRender, Endpoints::IAudioEndpointVolume, IMMDeviceEnumerator, MMDeviceEnumerator};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED};
use windows::Win32::System::SystemInformation::GetSystemTimeAsFileTime;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    RegisterHotKey, SendInput, HOT_KEY_MODIFIERS, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT, VIRTUAL_KEY,
    VK_MEDIA_NEXT_TRACK, VK_MEDIA_PREV_TRACK, VK_VOLUME_DOWN, VK_VOLUME_MUTE, VK_VOLUME_UP,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetMessageW, KillTimer, PeekMessageW, PostThreadMessageW, SetTimer, MSG, PM_NOREMOVE, PM_REMOVE, WM_HOTKEY, WM_QUIT, WM_TIMER,
};

const SEEK_BACK: i32 = 1;
const SEEK_ON: i32 = 2;
const DARKER: i32 = 3;
const BRIGHTER: i32 = 4;
const PRESS: i32 = 5;
const SECOND: i64 = 10_000_000; // in Windows time units
const SEEK_SECONDS: i64 = 5;
const BRIGHTNESS_STEP: i32 = 5; // percent
const TAP_WINDOW: u32 = 300; // ms to wait for another press

#[derive(Default)]
pub struct Knob(Mutex<Running>);

#[derive(Default)]
struct Running {
    gestures: Vec<String>,
    thread: Option<(u32, std::thread::JoinHandle<()>)>,
}

fn hotkeys(gestures: &[String]) -> Vec<(i32, HOT_KEY_MODIFIERS, VIRTUAL_KEY)> {
    let has = |name: &str| gestures.iter().any(|g| g == name);
    let mut keys = vec![];
    if has("seek") {
        keys.extend([(SEEK_BACK, MOD_SHIFT, VK_VOLUME_DOWN), (SEEK_ON, MOD_SHIFT, VK_VOLUME_UP)]);
    }
    if has("brightness") {
        keys.extend([(DARKER, MOD_CONTROL, VK_VOLUME_DOWN), (BRIGHTER, MOD_CONTROL, VK_VOLUME_UP)]);
    }
    if has("taps") {
        keys.push((PRESS, MOD_NOREPEAT, VK_VOLUME_MUTE));
    }
    keys
}

// Moves the playing song or video by some seconds.
fn seek(seconds: i64) -> Result<()> {
    let session = Sessions::RequestAsync()?.join()?.GetCurrentSession()?;
    let line = session.GetTimelineProperties()?;
    let mut position = line.Position()?.Duration;
    if session.GetPlaybackInfo()?.PlaybackStatus()? == Status::Playing {
        // The player reports its position only now and then, so add the time since.
        let now = unsafe { GetSystemTimeAsFileTime() };
        let now = (i64::from(now.dwHighDateTime) << 32) | i64::from(now.dwLowDateTime);
        position += (now - line.LastUpdatedTime()?.UniversalTime).clamp(0, 3600 * SECOND);
    }
    let end = line.EndTime()?.Duration;
    let target = (position + seconds * SECOND).clamp(line.StartTime()?.Duration, if end > 0 { end } else { i64::MAX });
    session.TryChangePlaybackPositionAsync(target)?.join()?;
    Ok(())
}

// Runs `f` for every monitor behind the primary display and gives back how many it worked for.
fn monitors(mut f: impl FnMut(&PHYSICAL_MONITOR) -> bool) -> Result<usize> {
    unsafe {
        let display = MonitorFromPoint(POINT::default(), MONITOR_DEFAULTTOPRIMARY);
        let mut count = 0;
        GetNumberOfPhysicalMonitorsFromHMONITOR(display, &mut count)?;
        let mut list = vec![PHYSICAL_MONITOR::default(); count as usize];
        GetPhysicalMonitorsFromHMONITOR(display, &mut list)?;
        let worked = list.iter().filter(|m| f(m)).count();
        DestroyPhysicalMonitors(&list)?;
        Ok(worked)
    }
}

fn brightness(monitor: &PHYSICAL_MONITOR) -> Option<(u32, u32, u32)> {
    let (mut low, mut now, mut high) = (0, 0, 0);
    let handle = monitor.hPhysicalMonitor; // the struct is packed, so copy the field first
    (unsafe { GetMonitorBrightness(handle, &mut low, &mut now, &mut high) } != 0 && high > low).then_some((low, now, high))
}

fn change_brightness(percent: i32) -> Result<()> {
    monitors(|m| {
        let Some((low, now, high)) = brightness(m) else { return false };
        let step = percent * (high - low) as i32 / 100;
        let handle = m.hPhysicalMonitor;
        unsafe { SetMonitorBrightness(handle, (now as i32 + step).clamp(low as i32, high as i32) as u32) != 0 }
    })
    .map(|_| ())
}

fn press(key: VIRTUAL_KEY) {
    let input = |flags| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: key, dwFlags: flags, ..Default::default() } } };
    unsafe { SendInput(&[input(Default::default()), input(KEYEVENTF_KEYUP)], size_of::<INPUT>() as i32) };
}

// The mute key itself is taken by the gesture, so mute through the sound settings.
fn toggle_mute() -> Result<()> {
    unsafe {
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let volume: IAudioEndpointVolume = devices.GetDefaultAudioEndpoint(eRender, eConsole)?.Activate(CLSCTX_ALL, None)?;
        volume.SetMute(!volume.GetMute()?.as_bool(), std::ptr::null())
    }
}

fn listen(gestures: &[String], ready: mpsc::Sender<std::result::Result<u32, String>>) {
    let mut message = MSG::default();
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok().ok();
        let _ = PeekMessageW(&mut message, None, 0, 0, PM_NOREMOVE); // gives this thread its message queue
        for (id, modifiers, key) in hotkeys(gestures) {
            if RegisterHotKey(None, id, modifiers, u32::from(key.0)).is_err() {
                // Windows frees the ones already registered when this thread ends.
                ready.send(Err("Another program already uses that knob gesture. Close it, then try again".to_string())).ok();
                return;
            }
        }
        ready.send(Ok(GetCurrentThreadId())).ok();
        let (mut presses, mut timer) = (0, 0);
        while GetMessageW(&mut message, None, 0, 0).as_bool() {
            match (message.message, message.wParam.0 as i32) {
                (WM_HOTKEY, PRESS) => {
                    presses += 1;
                    KillTimer(None, timer).ok();
                    timer = SetTimer(None, 0, TAP_WINDOW, None);
                }
                (WM_HOTKEY, id) => {
                    // Fast turns pile up while a monitor or player is slow: take them all in one step.
                    let mut steps = 1;
                    let mut next = MSG::default();
                    while PeekMessageW(&mut next, None, WM_HOTKEY, WM_HOTKEY, PM_NOREMOVE).as_bool() && next.wParam.0 as i32 == id {
                        let _ = PeekMessageW(&mut next, None, WM_HOTKEY, WM_HOTKEY, PM_REMOVE);
                        steps += 1;
                    }
                    // Nothing playing, or a monitor without this control: the gesture simply does nothing.
                    match id {
                        SEEK_BACK => seek(-SEEK_SECONDS * steps).ok(),
                        SEEK_ON => seek(SEEK_SECONDS * steps).ok(),
                        DARKER => change_brightness(-BRIGHTNESS_STEP * steps as i32).ok(),
                        _ => change_brightness(BRIGHTNESS_STEP * steps as i32).ok(),
                    };
                }
                (WM_TIMER, _) => {
                    KillTimer(None, timer).ok();
                    match std::mem::take(&mut presses) {
                        0 => {}
                        1 => drop(toggle_mute()),
                        2 => press(VK_MEDIA_NEXT_TRACK),
                        _ => press(VK_MEDIA_PREV_TRACK),
                    }
                }
                _ => {}
            }
        }
    }
}

impl Running {
    fn stop(&mut self) {
        if let Some((id, thread)) = self.thread.take() {
            unsafe { PostThreadMessageW(id, WM_QUIT, WPARAM(0), LPARAM(0)).ok() };
            thread.join().ok(); // the key combinations are free again after this
        }
        self.gestures.clear();
    }

    fn set(&mut self, gestures: Vec<String>) -> std::result::Result<(), String> {
        if gestures == self.gestures {
            return Ok(());
        }
        let before = std::mem::take(&mut self.gestures);
        self.stop();
        let result = self.start(gestures);
        if result.is_err() {
            self.start(before).ok();
        }
        result
    }

    fn start(&mut self, gestures: Vec<String>) -> std::result::Result<(), String> {
        if hotkeys(&gestures).is_empty() {
            return Ok(());
        }
        let (ready, registered) = mpsc::channel();
        let wanted = gestures.clone();
        let thread = std::thread::spawn(move || listen(&wanted, ready));
        let id = registered.recv().map_err(|e| e.to_string())??;
        self.thread = Some((id, thread));
        self.gestures = gestures;
        Ok(())
    }
}

#[tauri::command(async)]
pub fn knob_set(gestures: Vec<String>, knob: tauri::State<Knob>) -> std::result::Result<(), String> {
    let mut running = knob.0.lock().unwrap();
    let adds_brightness = gestures.iter().any(|g| g == "brightness") && !running.gestures.iter().any(|g| g == "brightness");
    if adds_brightness && monitors(|m| brightness(m).is_some()).unwrap_or(0) == 0 {
        return Err("Your main screen does not let programs change its brightness. Some monitors have a DDC/CI setting in their own menu that allows it".to_string());
    }
    running.set(gestures)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_is_registered_without_a_gesture() {
        assert!(hotkeys(&[]).is_empty());
        assert!(hotkeys(&["unknown".to_string()]).is_empty());
        assert_eq!(hotkeys(&["seek".to_string(), "taps".to_string()]).len(), 3);
    }

    // Reads only, changes nothing. Run by hand: cargo test -- --ignored
    #[test]
    #[ignore]
    fn shows_what_this_pc_allows() {
        println!("screens with brightness control: {:?}", monitors(|m| { println!("  range and value: {:?}", brightness(m)); brightness(m).is_some() }));
        println!("something to seek in: {:?}", Sessions::RequestAsync().and_then(|r| r.join()).and_then(|s| s.GetCurrentSession()).and_then(|s| s.GetTimelineProperties()).and_then(|t| t.Position()).map(|p| p.Duration / SECOND));
        let mut running = Running::default();
        for list in [vec!["seek", "brightness", "taps"], vec!["taps"], vec![]] {
            let list: Vec<String> = list.into_iter().map(String::from).collect();
            assert_eq!(running.set(list.clone()), Ok(()), "{list:?}");
        }
        assert!(running.thread.is_none());
    }

    // Moves the main screen one step brighter and back through the real key combination. Run by hand: cargo test -- --ignored
    #[test]
    #[ignore]
    fn ctrl_and_the_knob_change_the_brightness() {
        use windows::Win32::UI::Input::KeyboardAndMouse::VK_CONTROL;
        let value = || {
            let mut found = 0;
            monitors(|m| brightness(m).inspect(|b| found = b.1).is_some()).unwrap();
            found
        };
        let turn = |key| {
            let input = |vk, flags| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: vk, dwFlags: flags, ..Default::default() } } };
            let keys = [input(VK_CONTROL, Default::default()), input(key, Default::default()), input(key, KEYEVENTF_KEYUP), input(VK_CONTROL, KEYEVENTF_KEYUP)];
            unsafe { SendInput(&keys, size_of::<INPUT>() as i32) };
            std::thread::sleep(std::time::Duration::from_millis(700));
        };
        let mut running = Running::default();
        running.set(vec!["brightness".to_string()]).unwrap();
        let before = value();
        turn(VK_VOLUME_UP);
        let up = value();
        turn(VK_VOLUME_DOWN);
        let back = value();
        running.stop();
        println!("{before} -> {up} -> {back}");
        assert!(up > before && back == before);
    }
}
