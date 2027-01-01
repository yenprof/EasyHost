#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    fs,
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    process::{Child, Command, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use tauri::{path::BaseDirectory, Manager, RunEvent};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

struct BackendProcess {
    child: Mutex<Child>,
    port: u16,
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let (url, backend) = if cfg!(debug_assertions) {
                (
                    tauri::WebviewUrl::External(url::Url::parse("http://127.0.0.1:5173")?),
                    None,
                )
            } else {
                match start_backend(app) {
                    Ok(backend) => {
                        let url = dashboard_url(backend.port)?;
                        (url, Some(backend))
                    }
                    Err(error) => {
                        eprintln!("Could not start EasyHost: {error}");
                        tauri::WebviewWindowBuilder::new(
                            app,
                            "main",
                            tauri::WebviewUrl::App("desktop-error.html".into()),
                        )
                        .title("EasyHost")
                        .inner_size(720.0, 520.0)
                        .build()?;
                        return Ok(());
                    }
                }
            };

            if let Some(backend) = backend {
                app.manage(backend);
            }

            tauri::WebviewWindowBuilder::new(app, "main", url)
                .title("EasyHost")
                .inner_size(1240.0, 820.0)
                .min_inner_size(720.0, 560.0)
                .center()
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Could not initialize EasyHost.")
        .run(|app_handle, event| {
            if matches!(event, RunEvent::Exit) {
                if let Some(backend) = app_handle.try_state::<BackendProcess>() {
                    if let Err(error) = stop_managed_servers(backend.port) {
                        eprintln!("Could not stop managed servers cleanly: {error}");
                    }
                    if let Ok(mut child) = backend.child.lock() {
                        let _ = child.kill();
                        let _ = child.wait();
                    }
                }
            }
        });
}

fn start_backend(app: &tauri::App) -> Result<BackendProcess, String> {
    let runtime = app
        .path()
        .resolve("runtime", BaseDirectory::Resource)
        .map_err(|error| format!("Could not locate EasyHost's packaged runtime: {error}"))?;
    let node = runtime.join("node.exe");
    let server = runtime.join("dist-server").join("index.js");
    let web_root = runtime.join("dist");
    if !node.is_file() || !server.is_file() || !web_root.join("index.html").is_file() {
        return Err("EasyHost's runtime files are missing. Reinstall the desktop app.".to_string());
    }

    let data_directory = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Could not locate EasyHost's settings folder: {error}"))?;
    fs::create_dir_all(&data_directory)
        .map_err(|error| format!("Could not create EasyHost's settings folder: {error}"))?;
    let port = reserve_port()?;
    let mut command = Command::new(node);
    command
        .arg(server)
        .current_dir(&runtime)
        .env("DASHBOARD_PORT", port.to_string())
        .env("EASYHOST_DATA_DIR", data_directory)
        .env("EASYHOST_WEB_ROOT", web_root)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    let mut child = command
        .spawn()
        .map_err(|error| format!("Could not start EasyHost's local service: {error}"))?;

    if let Err(error) = wait_for_backend(port, &mut child) {
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    }
    Ok(BackendProcess {
        child: Mutex::new(child),
        port,
    })
}

fn reserve_port() -> Result<u16, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|error| format!("Could not reserve a local dashboard port: {error}"))?;
    listener
        .local_addr()
        .map(|address| address.port())
        .map_err(|error| format!("Could not read the reserved dashboard port: {error}"))
}

fn wait_for_backend(port: u16, child: &mut Child) -> Result<(), String> {
    let deadline = Instant::now() + Duration::from_secs(20);
    while Instant::now() < deadline {
        if let Some(status) = child
            .try_wait()
            .map_err(|error| format!("Could not check EasyHost's local service: {error}"))?
        {
            return Err(format!(
                "EasyHost's local service stopped while starting ({status}). Reinstall the app and try again."
            ));
        }
        if backend_is_healthy(port) {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(200));
    }
    Err("EasyHost's local service did not become ready in time. Reopen the app; if the problem continues, reinstall it.".to_string())
}

fn backend_is_healthy(port: u16) -> bool {
    let address = format!("127.0.0.1:{port}");
    let Ok(mut stream) = TcpStream::connect_timeout(
        &address
            .parse()
            .expect("A loopback socket address is valid."),
        Duration::from_millis(500),
    ) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
    let request =
        format!("GET /api/health HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n");
    if stream.write_all(request.as_bytes()).is_err() {
        return false;
    }
    let mut response = String::new();
    stream.read_to_string(&mut response).is_ok()
        && response.starts_with("HTTP/1.1 200")
        && response.contains("{\"ok\":true}")
}

fn dashboard_url(port: u16) -> Result<tauri::WebviewUrl, url::ParseError> {
    url::Url::parse(&format!("http://127.0.0.1:{port}")).map(tauri::WebviewUrl::External)
}

fn stop_managed_servers(port: u16) -> std::io::Result<()> {
    let address = format!("127.0.0.1:{port}");
    let mut stream = TcpStream::connect_timeout(
        &address
            .parse()
            .expect("A loopback socket address is valid."),
        Duration::from_secs(2),
    )?;
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    write!(
        stream,
        "POST /api/servers/stop-all HTTP/1.1\r\nHost: {address}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    )?;
    let mut response = String::new();
    stream.read_to_string(&mut response)?;
    if response.starts_with("HTTP/1.1 200") && response.contains("\"stopped\":true") {
        Ok(())
    } else {
        Err(std::io::Error::other(
            "The local service did not confirm that its servers stopped.",
        ))
    }
}
