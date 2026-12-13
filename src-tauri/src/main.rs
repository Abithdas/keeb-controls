// Talks to the settings channel of the two supported keyboards for the page. Nothing else is opened.
// Rogue 65: usage page 0xFF00, usage 2. Womier L65: feature report 6 (collection 6); the code is at the end.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use hidapi::{HidApi, HidDevice};
use std::ffi::CString;
use std::sync::{mpsc, Mutex};
use tauri::{AppHandle, Emitter, Manager, State};

const VENDOR: u16 = 0x35ae;
const PRODUCT: u16 = 0x02a4;
const USAGE_PAGE: u16 = 0xff00;
const USAGE: u16 = 2;
const REPORT: usize = 64;

enum Msg {
    Write(Vec<u8>),
    Stop,
}

#[derive(Default)]
struct Link(Mutex<Option<mpsc::Sender<Msg>>>);

fn find(api: &HidApi) -> Option<CString> {
    api.device_list()
        .find(|d| d.vendor_id() == VENDOR && d.product_id() == PRODUCT && d.usage_page() == USAGE_PAGE && d.usage() == USAGE)
        .map(|d| d.path().to_owned())
}

#[tauri::command]
fn hid_present() -> bool {
    HidApi::new().map(|api| find(&api).is_some()).unwrap_or(false)
}

#[tauri::command]
fn hid_open(app: AppHandle, link: State<Link>) -> Result<(), String> {
    let mut slot = link.0.lock().unwrap();
    if slot.is_some() {
        return Ok(());
    }
    let api = HidApi::new().map_err(|e| e.to_string())?;
    let path = find(&api).ok_or("The Rogue 65 was not found")?;
    let device = api.open_path(&path).map_err(|e| e.to_string())?;
    let (tx, rx) = mpsc::channel::<Msg>();
    *slot = Some(tx);
    std::thread::spawn(move || {
        let mut buf = [0u8; REPORT + 1];
        let mut lost = false;
        'run: loop {
            loop {
                match rx.try_recv() {
                    Ok(Msg::Write(data)) => {
                        // Report ID 0 goes in front of the 64 data bytes.
                        let mut out = vec![0u8];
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
            match device.read_timeout(&mut buf, 20) {
                Ok(0) => {}
                Ok(n) => {
                    app.emit("hid-input", buf[..n].to_vec()).ok();
                }
                Err(_) => {
                    lost = true;
                    break 'run;
                }
            }
        }
        *app.state::<Link>().0.lock().unwrap() = None;
        if lost {
            app.emit("hid-disconnect", ()).ok();
        }
    });
    Ok(())
}

#[tauri::command]
fn hid_write(data: Vec<u8>, link: State<Link>) -> Result<(), String> {
    if data.len() != REPORT {
        return Err(format!("A report is {REPORT} bytes"));
    }
    match link.0.lock().unwrap().as_ref() {
        Some(tx) => tx.send(Msg::Write(data)).map_err(|_| "The keyboard is not open".to_string()),
        None => Err("The keyboard is not open".to_string()),
    }
}

#[tauri::command]
fn hid_close(link: State<Link>) {
    if let Some(tx) = link.0.lock().unwrap().take() {
        tx.send(Msg::Stop).ok();
    }
}

const WOMIER_VENDOR: u16 = 0x258a;
const WOMIER_PRODUCT: u16 = 0x010c;
const WOMIER_REPORT: u8 = 6;
const WOMIER_SIZE: usize = 520; // report ID included

#[derive(Default)]
struct Womier(Mutex<Option<HidDevice>>);

// Collection 5 has the same usage but is the bootloader channel, so the collection number must match too.
fn find_womier(api: &HidApi) -> Option<CString> {
    api.device_list()
        .find(|d| {
            d.vendor_id() == WOMIER_VENDOR
                && d.product_id() == WOMIER_PRODUCT
                && d.usage_page() == USAGE_PAGE
                && d.path().to_string_lossy().to_lowercase().contains("&col06#")
        })
        .map(|d| d.path().to_owned())
}

// The settings commands the page uses: key layers, settings, macros, key colours, colour table, and their reads.
fn womier_command_allowed(command: u8) -> bool {
    matches!(command & 0x7f, 0x03..=0x06 | 0x0a)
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_settings_commands_are_allowed() {
        for ok in [0x03, 0x04, 0x05, 0x06, 0x0a, 0x83, 0x84, 0x85, 0x86, 0x8a] {
            assert!(womier_command_allowed(ok));
        }
        for bad in [0x00, 0x01, 0x02, 0x07, 0x08, 0x0b, 0x75, 0x5a, 0xaa, 0xff] {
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
        .manage(Link::default())
        .manage(Womier::default())
        .invoke_handler(tauri::generate_handler![
            hid_present, hid_open, hid_write, hid_close,
            womier_present, womier_open, womier_send, womier_receive, womier_close
        ])
        .run(tauri::generate_context!())
        .expect("the app failed to start");
}
