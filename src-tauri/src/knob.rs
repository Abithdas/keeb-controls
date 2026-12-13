// Optional knob gestures. Windows tells the app about the chosen volume-key combinations only (RegisterHotKey),
// so no other key press is ever seen here. Without a chosen gesture nothing is registered.
use crate::pc;
use std::sync::{mpsc, Mutex};
use windows::core::Result;
use windows::Media::Control::{GlobalSystemMediaTransportControlsSessionManager as Sessions, GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status};
use windows::Win32::Devices::Display::{
    DestroyPhysicalMonitors, GetMonitorBrightness, GetNumberOfPhysicalMonitorsFromHMONITOR, GetPhysicalMonitorsFromHMONITOR, SetMonitorBrightness, PHYSICAL_MONITOR,
};
use windows::Win32::Foundation::{LPARAM, POINT, WPARAM};
use windows::Win32::Graphics::Gdi::{MonitorFromPoint, MONITOR_DEFAULTTOPRIMARY};
use windows::Win32::Media::Audio::{eCapture, eRender};
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
use windows::Win32::System::Shutdown::LockWorkStation;
use windows::Win32::System::SystemInformation::GetSystemTimeAsFileTime;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    RegisterHotKey, SendInput, HOT_KEY_MODIFIERS, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_KEYUP, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT,
    MOUSEEVENTF_WHEEL, MOUSEINPUT, VIRTUAL_KEY, VK_CONTROL, VK_LEFT, VK_LWIN, VK_MEDIA_NEXT_TRACK, VK_MEDIA_PLAY_PAUSE, VK_MEDIA_PREV_TRACK, VK_RIGHT, VK_SHIFT, VK_TAB, VK_VOLUME_DOWN, VK_VOLUME_MUTE, VK_VOLUME_UP,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetMessageW, KillTimer, PeekMessageW, PostThreadMessageW, SetTimer, MSG, PM_NOREMOVE, PM_REMOVE, WM_HOTKEY, WM_QUIT, WM_TIMER,
};

// Hot key numbers
const SHIFT_DOWN: i32 = 1;
const SHIFT_UP: i32 = 2;
const CTRL_DOWN: i32 = 3;
const CTRL_UP: i32 = 4;
const PRESS: i32 = 5;

const TURNS: [&str; 6] = ["seek", "brightness", "zoom", "scroll", "tabs", "desktop"];
const PRESSES: [&str; 7] = ["next", "previous", "play", "mic", "show-desktop", "screenshot", "lock"];
const MASK: VIRTUAL_KEY = VIRTUAL_KEY(0xe8); // a key number nothing uses
const WHEEL_STEP: i32 = 120;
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

// A gesture is "trigger=action": shift or ctrl with a TURNS action, double or triple with a PRESSES action or "open:<program>".
fn action<'a>(gestures: &'a [String], trigger: &str) -> Option<&'a str> {
    gestures.iter().find_map(|g| g.strip_prefix(trigger)?.strip_prefix('='))
}

fn valid(gesture: &str) -> bool {
    match gesture.split_once('=') {
        Some(("shift" | "ctrl", action)) => TURNS.contains(&action),
        Some(("double" | "triple", action)) => PRESSES.contains(&action) || action.strip_prefix("open:").is_some_and(|p| p.to_lowercase().ends_with(".exe")),
        _ => false,
    }
}

fn hotkeys(gestures: &[String]) -> Vec<(i32, HOT_KEY_MODIFIERS, VIRTUAL_KEY)> {
    let mut keys = vec![];
    if action(gestures, "shift").is_some() {
        keys.extend([(SHIFT_DOWN, MOD_SHIFT, VK_VOLUME_DOWN), (SHIFT_UP, MOD_SHIFT, VK_VOLUME_UP)]);
    }
    if action(gestures, "ctrl").is_some() {
        keys.extend([(CTRL_DOWN, MOD_CONTROL, VK_VOLUME_DOWN), (CTRL_UP, MOD_CONTROL, VK_VOLUME_UP)]);
    }
    if action(gestures, "double").or(action(gestures, "triple")).is_some() {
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

fn key(key: VIRTUAL_KEY, down: bool) -> INPUT {
    let flags = if down { Default::default() } else { KEYEVENTF_KEYUP };
    INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: key, dwFlags: flags, ..Default::default() } } }
}

fn send(inputs: &[INPUT]) {
    unsafe { SendInput(inputs, size_of::<INPUT>() as i32) };
}

// Presses keys together, first one first.
fn press(keys: &[VIRTUAL_KEY]) {
    send(&chord(keys, &[]));
}

fn chord(keys: &[VIRTUAL_KEY], middle: &[INPUT]) -> Vec<INPUT> {
    let downs = keys.iter().map(|k| key(*k, true));
    downs.chain(middle.iter().copied()).chain(keys.iter().rev().map(|k| key(*k, false))).collect()
}

fn turn(action: &str, held: VIRTUAL_KEY, steps: i32) {
    // Nothing playing, or a monitor without this control: the gesture simply does nothing.
    match action {
        "seek" => return drop(seek(SEEK_SECONDS * i64::from(steps))),
        "brightness" => return drop(change_brightness(BRIGHTNESS_STEP * steps)),
        _ => {}
    }
    let wheel = |steps: i32| INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { mouseData: (WHEEL_STEP * steps) as u32, dwFlags: MOUSEEVENTF_WHEEL, ..Default::default() } } };
    let repeat = |keys: &[VIRTUAL_KEY]| (0..steps.abs()).flat_map(|_| chord(keys, &[])).collect::<Vec<_>>();
    let what = match (action, steps > 0) {
        ("zoom", _) => chord(&[VK_CONTROL], &[wheel(steps)]),
        ("scroll", _) => vec![wheel(-steps)], // turning right goes down the page
        ("tabs", true) => repeat(&[VK_CONTROL, VK_TAB]),
        ("tabs", false) => repeat(&[VK_CONTROL, VK_SHIFT, VK_TAB]),
        (_, true) => repeat(&[VK_LWIN, VK_CONTROL, VK_RIGHT]),
        (_, false) => repeat(&[VK_LWIN, VK_CONTROL, VK_LEFT]),
    };
    // Shift or Ctrl is being held for the gesture. It is let go for the action and pressed again, all in one go, so a real
    // release always comes after. The unused key in between stops Windows from counting this as tapping Shift (Sticky Keys).
    let mut all = vec![key(held, false)];
    all.extend(what);
    all.extend([key(MASK, true), key(MASK, false), key(held, true)]);
    send(&all);
}

fn press_action(action: Option<&str>) {
    match action {
        Some("next") => press(&[VK_MEDIA_NEXT_TRACK]),
        Some("previous") => press(&[VK_MEDIA_PREV_TRACK]),
        Some("play") => press(&[VK_MEDIA_PLAY_PAUSE]),
        Some("mic") => drop(pc::toggle_mute(eCapture)),
        Some("show-desktop") => press(&[VK_LWIN, VIRTUAL_KEY(u16::from(b'D'))]),
        Some("screenshot") => press(&[VK_LWIN, VK_SHIFT, VIRTUAL_KEY(u16::from(b'S'))]),
        Some("lock") => drop(unsafe { LockWorkStation() }),
        Some(other) => drop(other.strip_prefix("open:").map(pc::start)),
        None => {}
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
                    let (trigger, held) = if id <= SHIFT_UP { ("shift", VK_SHIFT) } else { ("ctrl", VK_CONTROL) };
                    if let Some(action) = action(gestures, trigger) {
                        turn(action, held, if id == SHIFT_UP || id == CTRL_UP { steps } else { -steps });
                    }
                }
                (WM_TIMER, _) => {
                    KillTimer(None, timer).ok();
                    match std::mem::take(&mut presses) {
                        0 => {}
                        // The mute key itself is taken by the gesture, so mute through the sound settings.
                        1 => drop(pc::toggle_mute(eRender)),
                        2 => press_action(action(gestures, "double")),
                        _ => press_action(action(gestures, "triple")),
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
    if !gestures.iter().all(|g| valid(g)) {
        return Err("Unknown knob gesture".to_string());
    }
    let brightens = |list: &[String]| list.iter().any(|g| g.ends_with("=brightness"));
    let adds_brightness = brightens(&gestures) && !brightens(&running.gestures);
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
        assert_eq!(hotkeys(&["shift=seek".to_string(), "double=next".to_string()]).len(), 3);
        for good in ["shift=zoom", "ctrl=brightness", "double=mic", "triple=open:C:\\Windows\\notepad.exe"] {
            assert!(valid(good), "{good}");
        }
        for bad in ["", "shift", "shift=next", "double=seek", "double=open:C:\\x.bat", "hold=next"] {
            assert!(!valid(bad), "{bad}");
        }
    }

    // Reads only, changes nothing. Run by hand: cargo test -- --ignored
    #[test]
    #[ignore]
    fn shows_what_this_pc_allows() {
        println!("screens with brightness control: {:?}", monitors(|m| { println!("  range and value: {:?}", brightness(m)); brightness(m).is_some() }));
        println!("something to seek in: {:?}", Sessions::RequestAsync().and_then(|r| r.join()).and_then(|s| s.GetCurrentSession()).and_then(|s| s.GetTimelineProperties()).and_then(|t| t.Position()).map(|p| p.Duration / SECOND));
        let mut running = Running::default();
        for list in [vec!["shift=seek", "ctrl=brightness", "double=next"], vec!["triple=previous"], vec![]] {
            let list: Vec<String> = list.into_iter().map(String::from).collect();
            assert_eq!(running.set(list.clone()), Ok(()), "{list:?}");
        }
        assert!(running.thread.is_none());
    }

    // Moves the main screen one step brighter and back through the real key combination. Run by hand: cargo test -- --ignored
    #[test]
    #[ignore]
    fn ctrl_and_the_knob_change_the_brightness() {
        let value = || {
            let mut found = 0;
            monitors(|m| brightness(m).inspect(|b| found = b.1).is_some()).unwrap();
            found
        };
        let turn = |key| {
            press(&[VK_CONTROL, key]);
            std::thread::sleep(std::time::Duration::from_millis(700));
        };
        let mut running = Running::default();
        running.set(vec!["ctrl=brightness".to_string()]).unwrap();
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
