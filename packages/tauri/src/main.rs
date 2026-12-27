#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    env,
    io::{self, BufRead, BufReader, Read, Write},
    os::windows::process::CommandExt,
    path::Path,
    process::{Child, Command, Stdio},
    ptr::null_mut,
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};
use tauri::{
    ipc::CapabilityBuilder,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};
use tauri::{webview::NewWindowResponse, Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder};
use windows_sys::Win32::{
    System::Threading::CREATE_NO_WINDOW,
    UI::{
        Shell::ShellExecuteW,
        WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, SW_SHOWNORMAL},
    },
};

fn ready_port(line: &str) -> Option<u16> {
    let message: serde_json::Value = serde_json::from_str(line).ok()?;
    let text = message["url"].as_str()?.strip_prefix("http://127.0.0.1:")?;
    let port = text.parse::<u16>().ok()?;
    (port != 0 && text == port.to_string()).then_some(port)
}

fn pair_url(value: &str, port: u16) -> Option<Url> {
    let code = value.strip_prefix(&format!("http://127.0.0.1:{port}/auth/connect/"))?;
    if code.is_empty()
        || !code
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    {
        return None;
    }
    Url::parse(value).ok()
}

fn local(url: &Url, port: u16) -> bool {
    url.scheme() == "http"
        && url.host_str() == Some("127.0.0.1")
        && url.port_or_known_default() == Some(port)
        && url.username().is_empty()
        && url.password().is_none()
}

fn external(url: &Url) -> bool {
    url.scheme() == "https" && url.username().is_empty() && url.password().is_none()
}

fn report(message: &'static str) {
    let text: Vec<_> = message.encode_utf16().chain([0]).collect();
    unsafe {
        MessageBoxW(
            null_mut(),
            text.as_ptr(),
            windows_sys::w!("Molly"),
            MB_ICONERROR,
        )
    };
}

fn open_browser(url: &Url) {
    if !external(url) {
        return;
    }
    let target: Vec<_> = url.as_str().encode_utf16().chain([0]).collect();
    let result = unsafe {
        ShellExecuteW(
            null_mut(),
            windows_sys::w!("open"),
            target.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    if result as isize <= 32 {
        report("Could not open the default browser.");
    }
}

struct Service(Child);

impl Drop for Service {
    fn drop(&mut self) {
        // Closing the lease lets the CLI flush state before the forced-stop fallback.
        drop(self.0.stdin.take());
        let deadline = Instant::now() + Duration::from_secs(2);
        while Instant::now() < deadline {
            match self.0.try_wait() {
                Ok(Some(_)) => return,
                Ok(None) => thread::sleep(Duration::from_millis(25)),
                Err(_) => break,
            }
        }
        if self.0.kill().is_ok() {
            let _ = self.0.wait();
        }
    }
}

fn service_command(home: &Path, port: u16) -> Result<Command, &'static str> {
    if port != 0 {
        std::net::TcpListener::bind(("127.0.0.1", port)).map_err(|_| {
            "Molly's local port is busy. Close any other Molly window and try again."
        })?;
    }
    let exe = env::current_exe()
        .map_err(|_| "Cannot locate Molly.")?
        .with_file_name("molly-cli.exe");
    let mut command = Command::new(exe);
    for (name, _) in env::vars_os() {
        let key = name.to_string_lossy().to_ascii_uppercase();
        if key.starts_with("OPENCODE_")
            || matches!(key.as_str(), "CLAUDECODE" | "CLAUDE_PID" | "CLAUDE_EFFORT")
            || (key.starts_with("CLAUDE_CODE_") && !key.starts_with("CLAUDE_CODE_USE_"))
            || key.starts_with("CLAUDE_AGENT_SDK_")
            || key.starts_with("CLAUDE_PREVIEW_")
        {
            command.env_remove(name);
        }
    }
    command
        .args(["serve", "--stdio", "--hostname", "127.0.0.1", "--port"])
        .arg(port.to_string())
        .env("MOLLY_HOME", home)
        .env("OPENCODE_DIR_NAME", "molly-tauri")
        .env("OPENCODE_CLIENT", "desktop")
        .env("OPENCODE_BRAND", "molly")
        .env("OPENCODE_DISABLE_AUTOUPDATE", "1")
        .env("OPENCODE_DISABLE_FREE_MODELS", "1")
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    Ok(command)
}

fn saved_port(home: &Path) -> Result<u16, &'static str> {
    match std::fs::read_to_string(home.join("port")) {
        Ok(text) => text
            .parse::<u16>()
            .ok()
            .filter(|p| *p != 0)
            .ok_or("Invalid saved Molly port."),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(0),
        Err(_) => Err("Cannot read the Molly port."),
    }
}

fn remember_port(home: &Path, port: u16) -> Result<(), &'static str> {
    std::fs::File::create_new(home.join("port"))
        .and_then(|mut file| write!(file, "{port}"))
        .map_err(|_| "Cannot save the Molly port. Check for another instance.")
}

fn start(home: &Path) -> Result<(Service, u16, Url), &'static str> {
    std::fs::create_dir_all(home).map_err(|_| "Cannot create the Molly data directory.")?;
    let requested = saved_port(home)?;
    let mut service = Service(
        service_command(home, requested)?
            .spawn()
            .map_err(|_| "Cannot start molly-cli.exe. Check the Molly installation.")?,
    );
    let secret = uuid::Uuid::new_v4().simple().to_string();
    writeln!(service.0.stdin.as_mut().unwrap(), "{secret}")
        .map_err(|_| "Cannot initialize the Molly service.")?;
    let mut stdout = BufReader::new(service.0.stdout.take().unwrap());
    let (send, receive) = mpsc::channel();
    thread::spawn(move || {
        for line in stdout.by_ref().take(65536).lines().map_while(Result::ok) {
            if let Some(port) = ready_port(&line) {
                let _ = send.send(port);
                break;
            }
        }
        drop(send);
        let _ = io::copy(&mut stdout, &mut io::sink());
    });
    let port = receive
        .recv_timeout(Duration::from_secs(30))
        .map_err(|error| match error {
            mpsc::RecvTimeoutError::Timeout => "The Molly service did not start within 30 seconds.",
            mpsc::RecvTimeoutError::Disconnected => {
                "The Molly service closed or returned an invalid address."
            }
        })?;
    if requested != 0 && requested != port {
        return Err("The Molly service could not use its saved port.");
    }
    let origin = format!("http://127.0.0.1:{port}");
    let client = reqwest::blocking::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|_| "Cannot initialize the local HTTP client.")?;
    let response = client
        .post(format!("{origin}/api/pair"))
        .basic_auth("opencode", Some(secret))
        .send()
        .map_err(|_| "Cannot reach the Molly service.")?;
    if !response.status().is_success() {
        return Err("The Molly service rejected pairing.");
    }
    let body: serde_json::Value = response.json().map_err(|_| "Invalid pairing response.")?;
    let code = body["code"].as_str().ok_or("Missing pairing code.")?;
    let url =
        pair_url(&format!("{origin}/auth/connect/{code}"), port).ok_or("Invalid pairing code.")?;
    if requested == 0 {
        remember_port(home, port)?;
    }
    Ok((service, port, url))
}

struct Background(std::path::PathBuf);

impl Background {
    fn enabled(&self) -> bool {
        matches!(self.0.try_exists(), Ok(false))
    }

    fn hide_on_close(&self, tray: bool) -> bool {
        tray && self.enabled()
    }

    fn update(&self, enabled: bool) -> io::Result<bool> {
        if enabled {
            match std::fs::remove_file(&self.0) {
                Err(e) if e.kind() == io::ErrorKind::NotFound => (),
                result => result?,
            }
        } else {
            std::fs::write(&self.0, b"")?;
        }
        Ok(enabled)
    }
}

#[tauri::command]
fn background(setting: tauri::State<'_, Background>, enabled: Option<bool>) -> Result<bool, ()> {
    match enabled {
        Some(value) => setting.update(value).map_err(|_| ()),
        None => Ok(setting.enabled()),
    }
}

fn restore(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn create_tray(app: &tauri::App, icon: tauri::image::Image<'_>) -> tauri::Result<()> {
    let russian =
        unsafe { windows_sys::Win32::Globalization::GetUserDefaultUILanguage() } & 0x3ff == 0x19;
    let open = MenuItem::with_id(
        app,
        "open",
        if russian {
            "Открыть Molly"
        } else {
            "Open Molly"
        },
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(
        app,
        "quit",
        if russian { "Выйти" } else { "Quit" },
        true,
        None::<&str>,
    )?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    TrayIconBuilder::with_id("molly")
        .icon(icon)
        .tooltip("Molly")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => restore(app),
            "quit" => app.exit(0),
            _ => (),
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                restore(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn run() -> Result<(), &'static str> {
    let app = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![background])
        .build(tauri::generate_context!())
        .map_err(|_| "Cannot initialize Molly. Check the WebView2 runtime.")?;
    let home = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "Cannot locate Molly data.")?
        .join("home");
    let (service, port, url) = start(&home)?;
    app.manage(Background(home.join("quit-on-close")));
    let tray = app
        .default_window_icon()
        .is_some_and(|icon| create_tray(&app, icon.clone()).is_ok());
    if tray {
        app.add_capability(
            CapabilityBuilder::new("tray-setting")
                .local(false)
                .remote(format!("http://127.0.0.1:{port}/*"))
                .window("main")
                .permission("allow-background"),
        )
        .map_err(|_| "Cannot initialize the background setting.")?;
    }
    let window = WebviewWindowBuilder::new(&app, "main", WebviewUrl::External(url))
        .title("Molly")
        .inner_size(1200.0, 800.0)
        .on_navigation(move |url| local(url, port))
        .on_new_window(|url, _| {
            open_browser(&url);
            NewWindowResponse::Deny
        })
        .build()
        .map_err(|_| "Cannot open the Molly window. Check the WebView2 runtime.")?;
    let handle = app.handle().clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            if handle.state::<Background>().hide_on_close(tray)
                && handle
                    .get_webview_window("main")
                    .is_some_and(|window| window.hide().is_ok())
            {
                api.prevent_close();
            }
        }
    });
    // Tauri exits the process after the event loop, bypassing ordinary stack drops.
    let mut owned = Some(service);
    app.run(move |_, event| {
        if matches!(event, RunEvent::Exit) {
            drop(owned.take());
        }
    });
    Ok(())
}

fn main() {
    if let Err(message) = run() {
        report(message);
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn background_defaults_on_and_requires_a_working_tray() {
        let home = env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&home).unwrap();
        let setting = Background(home.join("quit-on-close"));
        assert!(setting.enabled());
        assert!(!setting.hide_on_close(false));
        assert!(setting.hide_on_close(true));
        assert!(!setting.update(false).unwrap());
        let reopened = Background(setting.0.clone());
        assert!(!reopened.hide_on_close(true));
        assert!(reopened.update(true).unwrap());
        assert!(setting.hide_on_close(true));
        std::fs::remove_dir(home).unwrap();
    }

    #[test]
    fn service_uses_its_own_consent_directory_and_requested_port() {
        let home = Path::new(r"C:\Local App Data\Molly\home");
        let command = service_command(home, 51234).unwrap();
        assert!(command
            .get_envs()
            .any(|(name, value)| name == "MOLLY_HOME" && value == Some(home.as_os_str())));
        assert_eq!(command.get_args().last().unwrap(), "51234");
    }

    #[test]
    fn first_launch_pins_the_origin_and_never_replaces_it() {
        let home = env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&home).unwrap();
        assert_eq!(saved_port(&home), Ok(0));
        remember_port(&home, 51234).unwrap();
        assert_eq!(saved_port(&home), Ok(51234));
        assert!(remember_port(&home, 51235).is_err());
        assert_eq!(saved_port(&home), Ok(51234));
        std::fs::write(home.join("port"), "0").unwrap();
        assert!(saved_port(&home).is_err());
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn occupied_port_stops_launch_before_any_pairing_request() {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        assert!(service_command(Path::new("home"), port).is_err());
    }

    #[test]
    fn shutdown_closes_the_lease_and_waits_for_the_service() {
        let mut child = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "$null = [Console]::In.ReadToEnd(); [Console]::Write('closed')",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut output = child.stdout.take().unwrap();
        drop(Service(child));
        let mut result = String::new();
        output.read_to_string(&mut result).unwrap();
        assert_eq!(result, "closed");
    }

    #[test]
    fn pairing_requires_exact_origin_and_one_code() {
        assert!(pair_url("http://127.0.0.1:49152/auth/connect/a_B-1", 49152).is_some());
        for invalid in [
            "http://example.org:49152/auth/connect/a",
            "http://127.0.0.1:49153/auth/connect/a",
            "https://127.0.0.1:49152/auth/connect/a",
            "http://user@127.0.0.1:49152/auth/connect/a",
            "http://127.0.0.1:49152/api/info",
            "http://127.0.0.1:49152/auth/connect/",
            "http://127.0.0.1:49152/auth/connect/a/b",
            "http://127.0.0.1:49152/auth/connect/a?next=x",
            "http://127.0.0.1:49152/auth/connect/a#x",
            "http://127.0.0.1:49152/auth/connect/%2f",
        ] {
            assert!(pair_url(invalid, 49152).is_none());
        }
    }

    #[test]
    fn readiness_requires_exact_loopback_address() {
        assert_eq!(
            ready_port(r#"{"url":"http://127.0.0.1:51234"}"#),
            Some(51234)
        );
        for url in [
            "http://localhost:1234",
            "http://127.0.0.1:0",
            "http://127.0.0.1:+1234",
            "http://example.org:1234",
            "http://127.0.0.1:1234/api",
        ] {
            assert!(ready_port(&format!(r#"{{"url":"{url}"}}"#)).is_none());
        }
    }

    #[test]
    fn navigation_stays_local_and_oauth_opens_externally() {
        let settings = Url::parse("http://127.0.0.1:49152/settings").unwrap();
        let oauth = Url::parse("https://auth.openai.com/oauth/authorize?state=test").unwrap();
        assert!(local(&settings, 49152));
        assert!(!local(&settings, 49153));
        assert!(!local(&oauth, 49152));
        assert!(external(&oauth));
        for value in [
            "javascript:void(0)",
            "file:///C:/test",
            "https://user@example.com",
            "http://127.0.0.1:49152/auth/connect/a",
        ] {
            assert!(!external(&Url::parse(value).unwrap()));
        }
    }
}
