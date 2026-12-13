// Music lighting: keeps the last moment of what Windows is playing in memory for the page to look at.
// Runs only between audio_start and audio_stop. Nothing is written anywhere.
use std::collections::VecDeque;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc, Arc, Mutex,
};
use std::time::Duration;
use windows::core::Result;
use windows::Win32::Media::Audio::{
    eConsole, eRender, IAudioCaptureClient, IAudioClient, IMMDeviceEnumerator, MMDeviceEnumerator, AUDCLNT_BUFFERFLAGS_SILENT,
    AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM, AUDCLNT_STREAMFLAGS_LOOPBACK, AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, WAVEFORMATEX,
};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED};

const SAMPLES: usize = 2048;
const RATE: u32 = 48000; // the page expects this rate
const FLOAT_FORMAT: u16 = 3;

struct Recording {
    run: Arc<AtomicBool>,
    samples: Arc<Mutex<VecDeque<f32>>>,
}

#[derive(Default)]
pub struct Sound(Mutex<Option<Recording>>);

impl Drop for Recording {
    fn drop(&mut self) {
        self.run.store(false, Ordering::Relaxed);
    }
}

fn open() -> Result<(IAudioClient, IAudioCaptureClient)> {
    // Windows converts whatever the speakers use to one channel of 48 kHz float.
    let format = WAVEFORMATEX { wFormatTag: FLOAT_FORMAT, nChannels: 1, nSamplesPerSec: RATE, nAvgBytesPerSec: RATE * 4, nBlockAlign: 4, wBitsPerSample: 32, cbSize: 0 };
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let client: IAudioClient = devices.GetDefaultAudioEndpoint(eRender, eConsole)?.Activate(CLSCTX_ALL, None)?;
        let flags = AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
        client.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 2_000_000, 0, &format, None)?; // 0.2 seconds
        let capture = client.GetService()?;
        client.Start()?;
        Ok((client, capture))
    }
}

fn record(capture: &IAudioCaptureClient, run: &AtomicBool, samples: &Mutex<VecDeque<f32>>) -> Result<()> {
    let mut quiet = 0;
    while run.load(Ordering::Relaxed) {
        std::thread::sleep(Duration::from_millis(10));
        let mut heard = false;
        unsafe {
            while capture.GetNextPacketSize()? > 0 {
                let (mut data, mut frames, mut flags) = (std::ptr::null_mut(), 0, 0);
                capture.GetBuffer(&mut data, &mut frames, &mut flags, None, None)?;
                let silent = flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0;
                let mut kept = samples.lock().unwrap();
                for i in 0..frames as usize {
                    kept.pop_front();
                    kept.push_back(if silent { 0.0 } else { data.cast::<f32>().add(i).read_unaligned() });
                }
                capture.ReleaseBuffer(frames)?;
                heard = true;
            }
        }
        // While nothing plays, Windows sends nothing at all, so the last sound has to be cleared here.
        quiet = if heard { 0 } else { quiet + 1 };
        if quiet == 10 {
            samples.lock().unwrap().iter_mut().for_each(|s| *s = 0.0);
        }
    }
    Ok(())
}

fn start() -> std::result::Result<Recording, String> {
    let recording = Recording { run: Arc::new(AtomicBool::new(true)), samples: Arc::new(Mutex::new(VecDeque::from(vec![0.0; SAMPLES]))) };
    let (run, samples) = (recording.run.clone(), recording.samples.clone());
    let (ready, opened) = mpsc::channel();
    std::thread::spawn(move || match open() {
        Ok((client, capture)) => {
            ready.send(Ok(())).ok();
            record(&capture, &run, &samples).ok();
            run.store(false, Ordering::Relaxed);
            unsafe { client.Stop().ok() };
        }
        Err(error) => {
            ready.send(Err(format!("Windows did not give access to the sound: {}", error.message()))).ok();
        }
    });
    opened.recv().map_err(|e| e.to_string())??;
    Ok(recording)
}

#[tauri::command(async)]
pub fn audio_start(sound: tauri::State<Sound>) -> std::result::Result<(), String> {
    let recording = start()?;
    *sound.0.lock().unwrap() = Some(recording);
    Ok(())
}

#[tauri::command]
pub fn audio_samples(sound: tauri::State<Sound>) -> std::result::Result<Vec<f32>, String> {
    match sound.0.lock().unwrap().as_ref() {
        Some(r) if r.run.load(Ordering::Relaxed) => Ok(r.samples.lock().unwrap().iter().copied().collect()),
        _ => Err("The sound device changed. Start music lighting again".to_string()),
    }
}

#[tauri::command]
pub fn audio_stop(sound: tauri::State<Sound>) {
    *sound.0.lock().unwrap() = None;
}

#[cfg(test)]
mod tests {
    // Needs a sound device. Run by hand: cargo test -- --ignored
    #[test]
    #[ignore]
    fn records_what_windows_plays() {
        let recording = super::start().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(1500));
        let samples = recording.samples.lock().unwrap();
        println!("loudest sample: {}", samples.iter().fold(0f32, |a, b| a.max(b.abs())));
        assert_eq!(samples.len(), super::SAMPLES);
        assert!(recording.run.load(std::sync::atomic::Ordering::Relaxed));
    }
}
