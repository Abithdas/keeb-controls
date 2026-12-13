// Talks to the settings channel of the two supported keyboards for the page. Nothing else is opened.
// Rogue 65 and the Womier L65's 2.4G receiver send packets both ways (BOARDS). The Womier L65 on its cable uses
// feature report 6 (collection 6); that code is at the end.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod knob;
mod sound;

use hidapi::{HidApi, HidDevice};
use std::ffi::CString;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc, Mutex,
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

const BOARDS: [Board; 2] = [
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
];

enum Msg {
    Write(Vec<u8>),
    Stop,
}

#[derive(Default)]
struct Links([Mutex<Option<mpsc::Sender<Msg>>>; 2]);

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
    let device = api.open_path(&path).map_err(|e| e.to_string())?;
    let (tx, rx) = mpsc::channel::<Msg>();
    *slot = Some(tx);
    std::thread::spawn(move || {
        let mut buf = [0u8; 65];
        let mut lost = false;
        'run: loop {
            loop {
                match rx.try_recv() {
                    Ok(Msg::Write(data)) => {
                        let mut out = vec![b.report];
                        out.extend_from_slice(&data);
                        if device.write(&out).is_err() {
                            lost = true;
                            break 'run;
                        }
                    }
                    Ok(Msg::Stop) | Err(mpsc::TryRecvError::Disconnected) => break 'run,
                    Err(mpsc::TryRecvError::Empty) => break,
                }
            }
            match device.read_timeout(&mut buf, 5) {
                Ok(0) => {}
                Ok(len) => {
                    // A numbered report arrives with its ID in front; the page gets only the data.
                    let start = usize::from(b.report != 0);
                    app.emit(&format!("hid-input-{n}"), buf[start..len].to_vec()).ok();
                }
                Err(_) => {
                    lost = true;
                    break 'run;
                }
            }
        }
        *app.state::<Links>().0[n].lock().unwrap() = None;
        if lost {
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

// Collection 5 has the same usage but is the bootloader channel, so the collection number must match too.
fn find_womier(api: &HidApi) -> Option<CString> {
    api.device_list()
        .find(|d| {
            d.vendor_id() == WOMIER_VENDOR
                && d.product_id() == WOMIER_PRODUCT
                && d.usage_page() == 0xff00
                && d.path().to_string_lossy().to_lowercase().contains("&col06#")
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
    tauri::Builder::default()
        .manage(Links::default())
        .manage(Womier::default())
        .manage(sound::Sound::default())
        .manage(knob::Knob::default())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                end_live_colours(&window.state::<Womier>());
            }
        })
        .invoke_handler(tauri::generate_handler![
            hid_present, hid_open, hid_write, hid_close,
            womier_present, womier_open, womier_send, womier_receive, womier_close,
            sound::audio_start, sound::audio_samples, sound::audio_stop, knob::knob_set
        ])
        .run(tauri::generate_context!())
        .expect("the app failed to start");
}
