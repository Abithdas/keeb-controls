// What the optional extras need from Windows: the app in front, status values, screen colours, notifications,
// starting with Windows. Every function runs only when the page asks, and the page asks only for what is switched on.
use std::ffi::c_void;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use windows::core::{w, Result, BOOL, HSTRING, PCWSTR, PWSTR};
use windows::Data::Xml::Dom::XmlDocument;
use windows::Wdk::Graphics::Direct3D::{
    D3DKMTCloseAdapter, D3DKMTEnumAdapters2, D3DKMTQueryAdapterInfo, D3DKMT_ADAPTERINFO, D3DKMT_ADAPTER_PERFDATA, D3DKMT_CLOSEADAPTER, D3DKMT_ENUMADAPTERS2,
    D3DKMT_QUERYADAPTERINFO, KMTQAITYPE_ADAPTERPERFDATA,
};
use windows::Win32::Foundation::{CloseHandle, FILETIME, HWND, LPARAM};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC, SelectObject, SetStretchBltMode, StretchBlt, BITMAPINFO, BITMAPINFOHEADER,
    COLORONCOLOR, DIB_RGB_COLORS, SRCCOPY,
};
use windows::Win32::Media::Audio::{eCapture, eConsole, eRender, EDataFlow, Endpoints::IAudioEndpointVolume, IMMDeviceEnumerator, MMDeviceEnumerator};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_APARTMENTTHREADED, COINIT_MULTITHREADED};
use windows::Win32::System::Registry::{RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ, RRF_RT_REG_SZ};
use windows::Win32::System::Threading::{GetSystemTimes, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, VK_CAPITAL};
use windows::Win32::UI::Shell::{Common::COMDLG_FILTERSPEC, FileOpenDialog, IFileOpenDialog, ShellExecuteW, SIGDN_FILESYSPATH};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetForegroundWindow, GetSystemMetrics, GetWindowTextLengthW, GetWindowThreadProcessId, IsWindowVisible, SM_CXSCREEN, SM_CYSCREEN, SW_SHOWNORMAL,
};
use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};

type Answer<T> = std::result::Result<T, String>;
const APP_ID: PCWSTR = w!("com.rogue65.control");
const APP_NAME: &str = "Keeb Controls";

fn text<T>(result: Result<T>) -> Answer<T> {
    result.map_err(|e| e.message())
}

// The file name of the program a window belongs to, in lower case.
fn program_of(window: HWND) -> Option<String> {
    unsafe {
        let mut id = 0;
        GetWindowThreadProcessId(window, Some(&mut id));
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, id).ok()?;
        let mut path = [0u16; 1024];
        let mut length = path.len() as u32;
        let found = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(path.as_mut_ptr()), &mut length);
        CloseHandle(process).ok();
        found.ok()?;
        String::from_utf16_lossy(&path[..length as usize]).rsplit('\\').next().map(str::to_lowercase)
    }
}

#[tauri::command(async)]
pub fn front_app() -> Option<String> {
    program_of(unsafe { GetForegroundWindow() })
}

// Programs with a window open, to pick from.
#[tauri::command(async)]
pub fn open_apps() -> Vec<String> {
    unsafe extern "system" fn add(window: HWND, list: LPARAM) -> BOOL {
        let list = unsafe { &mut *(list.0 as *mut Vec<String>) };
        // Windows keeps some "visible" windows that nobody can see; those are cloaked.
        let mut cloaked = 0u32;
        unsafe { DwmGetWindowAttribute(window, DWMWA_CLOAKED, (&raw mut cloaked).cast(), size_of::<u32>() as u32).ok() };
        if cloaked == 0 && unsafe { IsWindowVisible(window).as_bool() && GetWindowTextLengthW(window) > 0 } {
            list.extend(program_of(window));
        }
        true.into()
    }
    let mut list: Vec<String> = vec![];
    unsafe { EnumWindows(Some(add), LPARAM(&raw mut list as isize)).ok() };
    list.sort();
    list.dedup();
    list
}

// The person picks a program file in Windows' own window. None when they cancel.
#[tauri::command(async)]
pub fn pick_program() -> Answer<Option<String>> {
    let pick = || unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
        let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_ALL)?;
        dialog.SetFileTypes(&[COMDLG_FILTERSPEC { pszName: w!("Programs"), pszSpec: w!("*.exe") }])?;
        if dialog.Show(None).is_err() {
            return Ok(None);
        }
        let name = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
        let path = name.to_string().ok();
        CoTaskMemFree(Some(name.0 as *const c_void));
        Ok(path)
    };
    std::thread::spawn(move || text(pick())).join().map_err(|_| "The file window failed".to_string())?
}

pub fn start(target: &str) -> bool {
    unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(target), None, None, SW_SHOWNORMAL).0 as isize > 32 }
}

pub fn endpoint(flow: EDataFlow) -> Result<IAudioEndpointVolume> {
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok().ok();
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        devices.GetDefaultAudioEndpoint(flow, eConsole)?.Activate(CLSCTX_ALL, None)
    }
}

pub fn toggle_mute(flow: EDataFlow) -> Result<()> {
    let volume = endpoint(flow)?;
    unsafe { volume.SetMute(!volume.GetMute()?.as_bool(), std::ptr::null()) }
}

// The hottest graphics card in °C, from the same place Task Manager reads it.
fn gpu_temperature() -> Option<u32> {
    unsafe {
        let mut adapters = [D3DKMT_ADAPTERINFO::default(); 16];
        let mut list = D3DKMT_ENUMADAPTERS2 { NumAdapters: adapters.len() as u32, pAdapters: adapters.as_mut_ptr() };
        D3DKMTEnumAdapters2(&mut list).ok().ok()?;
        let mut hottest = 0;
        for adapter in &adapters[..list.NumAdapters as usize] {
            let mut data = D3DKMT_ADAPTER_PERFDATA::default();
            let mut query = D3DKMT_QUERYADAPTERINFO {
                hAdapter: adapter.hAdapter,
                Type: KMTQAITYPE_ADAPTERPERFDATA,
                pPrivateDriverData: (&raw mut data).cast(),
                PrivateDriverDataSize: size_of::<D3DKMT_ADAPTER_PERFDATA>() as u32,
            };
            if D3DKMTQueryAdapterInfo(&mut query).is_ok() {
                hottest = hottest.max(data.Temperature / 10);
            }
            let _ = D3DKMTCloseAdapter(&D3DKMT_CLOSEADAPTER { hAdapter: adapter.hAdapter });
        }
        (hottest > 0).then_some(hottest)
    }
}

// Idle and total processor time since Windows started.
fn processor_times() -> Option<(u64, u64)> {
    let (mut idle, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default());
    unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)).ok()? };
    let n = |t: FILETIME| (u64::from(t.dwHighDateTime) << 32) | u64::from(t.dwLowDateTime);
    Some((n(idle), n(kernel) + n(user))) // kernel time includes idle time
}

#[derive(Default, Clone, serde::Serialize)]
pub struct Status {
    caps: bool,
    volume: Option<f32>, // 0 to 1, or None without speakers
    muted: bool,
    mic_muted: bool,
    cpu: Option<f32>, // load, 0 to 1
    gpu: Option<u32>, // °C
}

struct Slow {
    at: Instant,
    times: Option<(u64, u64)>,
    cpu: Option<f32>,
    gpu: Option<u32>,
}

// Load and temperature change slowly and cost more to read, so they are kept for two seconds.
static SLOW: Mutex<Option<Slow>> = Mutex::new(None);

#[tauri::command(async)]
pub fn pc_status() -> Status {
    let mut slow = SLOW.lock().unwrap();
    if slow.as_ref().is_none_or(|s| s.at.elapsed() > Duration::from_secs(2)) {
        let times = processor_times();
        let cpu = match (slow.as_ref().and_then(|s| s.times), times) {
            (Some((idle, all)), Some((idle_now, all_now))) if all_now > all => Some(1.0 - (idle_now - idle) as f32 / (all_now - all) as f32),
            _ => None,
        };
        *slow = Some(Slow { at: Instant::now(), times, cpu, gpu: gpu_temperature() });
    }
    let (cpu, gpu) = slow.as_ref().map_or((None, None), |s| (s.cpu, s.gpu));
    let speakers = endpoint(eRender).ok();
    let muted = |v: &IAudioEndpointVolume| unsafe { v.GetMute() }.is_ok_and(|m| m.as_bool());
    Status {
        caps: unsafe { GetKeyState(i32::from(VK_CAPITAL.0)) } & 1 != 0,
        volume: speakers.as_ref().and_then(|v| unsafe { v.GetMasterVolumeLevelScalar() }.ok()),
        muted: speakers.as_ref().is_some_and(muted),
        mic_muted: endpoint(eCapture).is_ok_and(|v| muted(&v)),
        cpu,
        gpu,
    }
}

const COLUMNS: usize = 16;
const ROWS: usize = 5;
const FINE: usize = 8; // points looked at per cell, each way

// The main screen as 16 by 5 average colours (red, green, blue). The picture itself never leaves this function.
#[tauri::command(async)]
pub fn screen_colours() -> Answer<Vec<u8>> {
    let (width, height) = (COLUMNS * FINE, ROWS * FINE);
    let mut points = vec![];
    unsafe {
        let screen = GetDC(None);
        let memory = CreateCompatibleDC(Some(screen));
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: width as i32, biHeight: -(height as i32), biPlanes: 1, biBitCount: 32, ..Default::default() },
            ..Default::default()
        };
        let mut bits: *mut c_void = std::ptr::null_mut();
        let copied = CreateDIBSection(Some(memory), &info, DIB_RGB_COLORS, &mut bits, None, 0).and_then(|bitmap| {
            let before = SelectObject(memory, bitmap.into());
            SetStretchBltMode(memory, COLORONCOLOR);
            let result = StretchBlt(memory, 0, 0, width as i32, height as i32, Some(screen), 0, 0, GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN), SRCCOPY).ok();
            points = std::slice::from_raw_parts(bits.cast::<u8>(), width * height * 4).to_vec();
            SelectObject(memory, before);
            let _ = DeleteObject(bitmap.into());
            result
        });
        let _ = DeleteDC(memory);
        ReleaseDC(None, screen);
        text(copied)?;
    }
    let mut sums = vec![0u32; COLUMNS * ROWS * 3];
    for (i, point) in points.chunks_exact(4).enumerate() {
        let cell = (i / width / FINE) * COLUMNS + (i % width) / FINE;
        for c in 0..3 {
            sums[cell * 3 + c] += u32::from(point[2 - c]); // Windows stores blue first
        }
    }
    Ok(sums.iter().map(|s| (s / (FINE * FINE) as u32) as u8).collect())
}

fn write_text(key: PCWSTR, name: &str, value: &str) -> Result<()> {
    let value: Vec<u16> = value.encode_utf16().chain([0]).collect();
    unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, key, &HSTRING::from(name), REG_SZ.0, Some(value.as_ptr().cast()), (value.len() * 2) as u32).ok() }
}

#[tauri::command(async)]
pub fn notify(title: String, message: String) -> Answer<()> {
    let show = || {
        // Windows shows notifications only for programs it has a name for.
        write_text(w!("Software\\Classes\\AppUserModelId\\com.rogue65.control"), "DisplayName", APP_NAME)?;
        let xml = XmlDocument::new()?;
        xml.LoadXml(&HSTRING::from("<toast><visual><binding template=\"ToastGeneric\"><text/><text/></binding></visual></toast>"))?;
        let lines = xml.GetElementsByTagName(&HSTRING::from("text"))?;
        for (i, line) in [title, message].iter().enumerate() {
            lines.Item(i as u32)?.SetInnerText(&HSTRING::from(line))?;
        }
        ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(unsafe { APP_ID.to_hstring() }))?.Show(&ToastNotification::CreateToastNotification(&xml)?)
    };
    text(show())
}

const RUN: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run");

pub fn starts_with_windows() -> bool {
    unsafe { RegGetValueW(HKEY_CURRENT_USER, RUN, &HSTRING::from(APP_NAME), RRF_RT_REG_SZ, None, None, None).is_ok() }
}

pub fn start_with_windows(on: bool) -> Answer<()> {
    if !on {
        return match starts_with_windows() {
            true => text(unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, RUN, &HSTRING::from(APP_NAME)).ok() }),
            false => Ok(()),
        };
    }
    let program = std::env::current_exe().map_err(|e| e.to_string())?;
    text(write_text(RUN, APP_NAME, &format!("\"{}\" --hidden", program.display())))
}

#[cfg(test)]
mod tests {
    use super::*;

    // Reads only. Run by hand: cargo test -- --ignored
    #[test]
    #[ignore]
    fn shows_what_this_pc_reports() {
        println!("in front: {:?}, open: {:?}", front_app(), open_apps());
        pc_status();
        std::thread::sleep(Duration::from_millis(2100));
        println!("status: {}", serde_json::to_string(&pc_status()).unwrap());
        let from = Instant::now();
        let colours = screen_colours().unwrap();
        println!("screen colours in {:?}: {:?}", from.elapsed(), &colours[..48]);
        assert_eq!(colours.len(), COLUMNS * ROWS * 3);
        println!("starts with Windows: {}", starts_with_windows());
    }

    // Switches Caps Lock on and off again, and asks from another thread each time, as the app does.
    #[test]
    #[ignore]
    fn sees_caps_lock_change() {
        use windows::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP};
        let tap = || {
            let key = |flags| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VK_CAPITAL, dwFlags: flags, ..Default::default() } } };
            unsafe { SendInput(&[key(Default::default()), key(KEYEVENTF_KEYUP)], size_of::<INPUT>() as i32) };
            std::thread::sleep(Duration::from_millis(100));
        };
        let (ask, asked) = std::sync::mpsc::channel::<()>();
        let (answer, answers) = std::sync::mpsc::channel();
        std::thread::spawn(move || while asked.recv().is_ok() { answer.send(pc_status().caps).unwrap() });
        let caps = || { ask.send(()).unwrap(); answers.recv().unwrap() };
        let before = caps();
        tap();
        let during = caps();
        tap();
        assert_eq!((during, caps()), (!before, before));
    }

    #[test]
    #[ignore]
    fn shows_a_notification() {
        notify("Keeb Controls".to_string(), "Test of the battery alert. You can ignore this.".to_string()).unwrap();
        std::thread::sleep(Duration::from_secs(1));
    }
}
