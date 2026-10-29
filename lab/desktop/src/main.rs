#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::{sync::Mutex, thread, time::Duration};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_shell::{process::CommandChild, ShellExt};
struct Backend(Mutex<Option<CommandChild>>);
fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let resource = app.path().resource_dir()?;
            let data = app.path().app_local_data_dir()?;
            std::fs::create_dir_all(&data)?;
            let token = uuid::Uuid::new_v4().to_string();
            let (_events, child) = app.shell().sidecar("node")?
                .arg(resource.join("backend/server.mjs").to_string_lossy().to_string())
                .env("LAB_DATA_DIR", data.to_string_lossy().to_string())
                .env("LAB_TOKEN", &token)
                .env("LAB_PORT", "52152")
                .spawn()?;
            app.manage(Backend(Mutex::new(Some(child))));
            // The bundled frontend retries its API connection; no remote frontend or shell permissions.
            let handle = app.handle().clone();
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(700));
                let _ = WebviewWindowBuilder::new(&handle, "main", WebviewUrl::App(format!("index.html?token={token}").into()))
                    .title("52 Research Lab")
                    .inner_size(1320.0, 880.0)
                    .min_inner_size(800.0, 600.0)
                    .build();
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Failed to start 52 Research Lab");
    app.run(|handle, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            if let Some(backend) = handle.try_state::<Backend>() {
                if let Ok(mut guard) = backend.0.lock() {
                    if let Some(child) = guard.take() { let _ = child.kill(); }
                }
            }
        }
    });
}
