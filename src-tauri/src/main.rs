// Talks to the settings channel of the two supported keyboards for the page. Nothing else is opened.
// Rogue 65 and the Womier L65's 2.4G receiver send packets both ways (BOARDS). The Womier L65 on its cable uses
// feature report 6 (collection 6); that code is at the end.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
mod background;
#[cfg(windows)]
mod knob;
#[cfg(not(windows))]
mod other_os;
#[cfg(windows)]
mod pc;
#[cfg(windows)]
mod sound;
#[cfg(not(windows))]
use other_os::{background, knob, pc, sound};

use hidapi::{HidApi, HidDevice};
use std::ffi::CString;
use std::sync::{
    atomic::{AtomicBool, AtomicU8, Ordering},
    mpsc, Arc, Mutex,
};
use tauri::{AppHandle, Emitter, Manager, State};

struct Board {
    vendor: u16,
    product: u16,
    usage_page: u16,
    usage: u16,
    report: u8,
    size: usize, // without the report ID
    commands: Option<&'static [u8]>, // the only first bytes the page may send
}

const BOARDS: [Board; 3] = [
    Board { vendor: 0x35ae, product: 0x02a4, usage_page: 0xff00, usage: 2, report: 0, size: 64, commands: None },
    // Womier receiver: key layers, key colours, macros, settings, colour table, their reads, and the battery level.
    Board {
        vendor: 0x3554,
        product: 0xfa09,
        usage_page: 0xff02,
        usage: 2,
        report: 0x13,
        size: 19,
        commands: Some(&[0x01, 0x02, 0x03, 0x04, 0x09, 0x41, 0x42, 0x43, 0x44, 0x49, 0x4a]),
    },
    // Womier L65 with the open firmware, on VIA's channel: only its protocol version and the light values
    // (get, set, save). Never the bootloader jump (0x0B), a reset (0x0A) or key map writes.
    Board {
        vendor: 0x258a,
        product: 0x010c,
        usage_page: 0xff60,
        usage: 0x61,
        report: 0,
        size: 32,
        commands: Some(&[0x01, 0x07, 0x08, 0x09]),
    },
];

enum Msg {
    Write(Vec<u8>),
    Stop,
}

// How a link's writer stands.
const OPEN: u8 = 0;
const CLOSED: u8 = 1;
const LOST: u8 = 2;

#[derive(Default)]
struct Links([Mutex<Option<mpsc::Sender<Msg>>>; 3]);

fn board(n: usize) -> Result<&'static Board, String> {
    BOARDS.get(n).ok_or_else(|| "Unknown keyboard".to_string())
}

fn find(api: &HidApi, b: &Board) -> Option<CString> {
    api.device_list()
        .find(|d| d.vendor_id() == b.vendor && d.product_id() == b.product && d.usage_page() == b.usage_page && d.usage() == b.usage)
        .map(|d| d.path().to_owned())
}

#[tauri::command]
fn hid_present(n: usize) -> bool {
    board(n).is_ok_and(|b| HidApi::new().is_ok_and(|api| find(&api, b).is_some()))
}

#[tauri::command]
fn hid_open(n: usize, app: AppHandle, links: State<Links>) -> Result<(), String> {
    let b = board(n)?;
    let mut slot = links.0[n].lock().unwrap();
    if slot.is_some() {
        return Ok(());
    }
    let api = HidApi::new().map_err(|e| e.to_string())?;
    let path = find(&api, b).ok_or("The keyboard was not found")?;
    // Two handles, so a write never waits for a read: one wait can take 16 ms on Windows, and a save is many packets.
    let device = api.open_path(&path).map_err(|e| e.to_string())?;
    let output = api.open_path(&path).map_err(|e| e.to_string())?;
    let (tx, rx) = mpsc::channel::<Msg>();
    *slot = Some(tx);
    let ended = Arc::new(AtomicU8::new(OPEN));
    let writer_ended = ended.clone();
    std::thread::spawn(move || {
        let mut end = CLOSED;
        while let Ok(Msg::Write(data)) = rx.recv() {
            let mut out = vec![b.report];
            out.extend_from_slice(&data);
            if output.write(&out).is_err() {
                end = LOST;
                break;
            }
        }
        writer_ended.store(end, Ordering::Relaxed);
    });
    std::thread::spawn(move || {
        let mut buf = [0u8; 65];
        let lost = loop {
            match ended.load(Ordering::Relaxed) {
                OPEN => {}
                end => break end == LOST,
            }
            match device.read_timeout(&mut buf, 50) {
                Ok(0) => {}
                Ok(len) => {
                    // A numbered report arrives with its ID in front; the page gets only the data.
                    let start = usize::from(b.report != 0);
                    app.emit(&format!("hid-input-{n}"), buf[start..len].to_vec()).ok();
                }
                Err(_) => break true,
            }
        };
        // After a close the place is already empty, or taken by a new link.
        if lost {
            *app.state::<Links>().0[n].lock().unwrap() = None;
            app.emit(&format!("hid-disconnect-{n}"), ()).ok();
        }
    });
    Ok(())
}

#[tauri::command]
fn hid_write(n: usize, data: Vec<u8>, links: State<Links>) -> Result<(), String> {
    let b = board(n)?;
    if data.len() != b.size || b.commands.is_some_and(|allowed| !allowed.contains(&data[0])) {
        return Err("That is not a settings packet".to_string());
    }
    match links.0[n].lock().unwrap().as_ref() {
        Some(tx) => tx.send(Msg::Write(data)).map_err(|_| "The keyboard is not open".to_string()),
        None => Err("The keyboard is not open".to_string()),
    }
}

#[tauri::command]
fn hid_close(n: usize, links: State<Links>) {
    if let Some(tx) = links.0.get(n).and_then(|link| link.lock().unwrap().take()) {
        tx.send(Msg::Stop).ok();
    }
}

const WOMIER_VENDOR: u16 = 0x258a;
const WOMIER_PRODUCT: u16 = 0x010c;
const WOMIER_REPORT: u8 = 6;
const WOMIER_SIZE: usize = 520; // report ID included

#[derive(Default)]
struct Womier(Mutex<Option<HidDevice>>, AtomicBool); // the flag: live colours are showing

// Windows lists every collection on its own. Collection 5 has the same usage but is the bootloader channel, so the
// collection number must match too. A Mac and Linux offer the interface as one device, where the report number picks
// the channel, and only report 6 is ever sent.
fn find_womier(api: &HidApi) -> Option<CString> {
    api.device_list()
        .find(|d| {
            d.vendor_id() == WOMIER_VENDOR
                && d.product_id() == WOMIER_PRODUCT
                && d.usage_page() == 0xff00
                && (!cfg!(windows) || d.path().to_string_lossy().to_lowercase().contains("&col06#"))
        })
        .map(|d| d.path().to_owned())
}

const LIVE_COLOURS: u8 = 0x08;

// What the page uses: key layers, settings, macros, key colours, colour table and their reads, and live colours.
fn womier_command_allowed(command: u8) -> bool {
    command == LIVE_COLOURS || matches!(command & 0x7f, 0x03..=0x06 | 0x0a)
}

#[tauri::command]
fn womier_present() -> bool {
    HidApi::new().map(|api| find_womier(&api).is_some()).unwrap_or(false)
}

#[tauri::command]
fn womier_open(womier: State<Womier>) -> Result<(), String> {
    let mut slot = womier.0.lock().unwrap();
    let api = HidApi::new().map_err(|e| e.to_string())?;
    let path = find_womier(&api).ok_or("The Womier L65 was not found")?;
    *slot = Some(api.open_path(&path).map_err(|e| e.to_string())?);
    Ok(())
}

#[tauri::command]
fn womier_send(data: Vec<u8>, womier: State<Womier>) -> Result<(), String> {
    if data.len() != WOMIER_SIZE - 1 || !womier_command_allowed(data[0]) {
        return Err("That is not a settings command".to_string());
    }
    let slot = womier.0.lock().unwrap();
    let device = slot.as_ref().ok_or("The keyboard is not open")?;
    if data[0] == LIVE_COLOURS {
        womier.1.store(data[1] == 0, Ordering::Relaxed);
    }
    let mut report = vec![WOMIER_REPORT];
    report.extend_from_slice(&data);
    device.send_feature_report(&report).map_err(|e| e.to_string())
}

#[tauri::command]
fn womier_receive(womier: State<Womier>) -> Result<Vec<u8>, String> {
    let slot = womier.0.lock().unwrap();
    let device = slot.as_ref().ok_or("The keyboard is not open")?;
    let mut report = vec![0u8; WOMIER_SIZE];
    report[0] = WOMIER_REPORT;
    let n = device.get_feature_report(&mut report).map_err(|e| e.to_string())?;
    report.truncate(n);
    Ok(report)
}

#[tauri::command]
fn womier_close(womier: State<Womier>) {
    *womier.0.lock().unwrap() = None;
}

// Closing the window during music lighting leaves the page no time to end it, so the keyboard's own lighting comes back here.
fn end_live_colours(womier: &Womier) {
    if !womier.1.swap(false, Ordering::Relaxed) {
        return;
    }
    if let Some(device) = womier.0.lock().unwrap().as_ref() {
        let mut report = vec![0u8; WOMIER_SIZE];
        report[..8].copy_from_slice(&[WOMIER_REPORT, LIVE_COLOURS, 2, 0, 1, 0, 3, 0]);
        device.send_feature_report(&report).ok();
    }
}

// Only the app's own export files, and never over an existing file.
fn save_new(folder: &std::path::Path, name: &str, text: &str) -> Result<String, String> {
    let stem = name.strip_suffix(".json").filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')).ok_or("Unknown file name")?;
    for n in 1..1000 {
        let path = folder.join(if n == 1 { name.to_string() } else { format!("{stem} ({n}).json") });
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut file) => {
                std::io::Write::write_all(&mut file, text.as_bytes()).map_err(|e| e.to_string())?;
                return Ok(path.to_string_lossy().into_owned());
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("Too many files with that name".to_string())
}

#[tauri::command]
fn save_file(name: String, text: String, app: AppHandle) -> Result<String, String> {
    save_new(&app.path().download_dir().map_err(|e| e.to_string())?, &name, &text)
}

#[tauri::command]
fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

// Always this one address; the page cannot choose another.
#[tauri::command(async)]
fn open_release_page() -> Result<(), String> {
    const PAGE: &str = "https://github.com/Abithdas/keeb-controls/releases/latest";
    pc::start(PAGE).then_some(()).ok_or_else(|| format!("Open this page yourself: {PAGE}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_settings_commands_are_allowed() {
        for ok in [0x08, 0x03, 0x04, 0x05, 0x06, 0x0a, 0x83, 0x84, 0x85, 0x86, 0x8a] {
            assert!(womier_command_allowed(ok));
        }
        for bad in [0x00, 0x01, 0x02, 0x07, 0x88, 0x0b, 0x75, 0x5a, 0xaa, 0xff] {
            assert!(!womier_command_allowed(bad));
        }
    }

    #[test]
    fn the_open_firmware_gets_only_light_commands() {
        let allowed = BOARDS[2].commands.unwrap();
        assert_eq!((BOARDS[2].usage_page, BOARDS[2].usage, BOARDS[2].size), (0xff60, 0x61, 32));
        for ok in [0x01, 0x07, 0x08, 0x09] {
            assert!(allowed.contains(&ok));
        }
        // bootloader jump, reset, key map, macro and buffer writes
        for bad in [0x0b, 0x0a, 0x05, 0x0f, 0x13, 0x15, 0x02, 0x03, 0x00, 0xff] {
            assert!(!allowed.contains(&bad));
        }
    }

    #[test]
    fn an_export_never_replaces_a_file_or_leaves_its_folder() {
        let folder = std::env::temp_dir().join(format!("keeb-controls-test-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        assert!(save_new(&folder, "womier-l65-backup.json", "one").unwrap().ends_with("womier-l65-backup.json"));
        assert!(save_new(&folder, "womier-l65-backup.json", "two").unwrap().ends_with("womier-l65-backup (2).json"));
        assert_eq!(std::fs::read_to_string(folder.join("womier-l65-backup.json")).unwrap(), "one");
        for bad in ["../x.json", "a/b.json", "x.exe", ".json", "c:x.json"] {
            assert!(save_new(&folder, bad, "").is_err(), "{bad}");
        }
        std::fs::remove_dir_all(&folder).unwrap();
    }

    // Reads the settings of a connected Womier; never writes. Run by hand: cargo test -- --ignored
    #[test]
    #[ignore]
    fn reads_a_connected_womier() {
        let api = HidApi::new().unwrap();
        let device = api.open_path(&find_womier(&api).expect("no Womier L65 connected")).unwrap();
        let read = |head: [u8; 7]| {
            let mut report = vec![0u8; WOMIER_SIZE];
            report[0] = WOMIER_REPORT;
            report[1..8].copy_from_slice(&head);
            device.send_feature_report(&report).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(60));
            let n = device.get_feature_report(&mut report).unwrap();
            assert_eq!(n, 8 + usize::from(head[5]) + 256 * usize::from(head[6])); // only the header and the data come back
            report
        };
        let config = read([0x84, 0, 0, 1, 0, 128, 0]);
        assert_eq!(config[1], 0x84);
        assert_eq!(config[8 + 0x7e..8 + 0x80], [0x5a, 0xa5]);
        for page in 0..4 {
            let macros = read([0x85, 0, 0, 4, page, 0, 2]);
            println!("macro page {page}: header {:?}, used bytes {}", &macros[..8], macros[8..].iter().filter(|b| **b != 0).count());
            assert_eq!((macros[1], macros[5]), (0x85, page));
        }
    }
}

fn main() {
    let builder = tauri::Builder::default();
    // Must come first: starting the app again only brings the running one forward.
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| background::show(app)));
    builder
        .manage(Links::default())
        .manage(Womier::default())
        .manage(sound::Sound::default())
        .manage(knob::Knob::default())
        .manage(background::Background::default())
        .setup(|app| {
            background::setup(app);
            Ok(())
        })
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::CloseRequested { api, .. } if background::hide_instead(window) => api.prevent_close(),
            tauri::WindowEvent::Destroyed => end_live_colours(&window.state::<Womier>()),
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            hid_present, hid_open, hid_write, hid_close,
            womier_present, womier_open, womier_send, womier_receive, womier_close, save_file,
            sound::audio_start, sound::audio_samples, sound::audio_stop, knob::knob_set,
            app_version, open_release_page, background::background, background::set_background,
            pc::front_app, pc::open_apps, pc::pick_program, pc::pc_status, pc::screen_colours, pc::notify
        ])
        .run(tauri::generate_context!())
        .expect("the app failed to start");
}
