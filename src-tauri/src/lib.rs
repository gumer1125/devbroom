mod models;
mod scanner;
mod sweeper;

use models::{ScanOptions, ScanResult, SweepResult, SweepTarget};
use tauri::AppHandle;

#[tauri::command]
fn get_suggested_paths() -> Vec<String> {
    scanner::get_suggested_paths()
}

#[tauri::command]
async fn scan_workspace(app: AppHandle, options: ScanOptions) -> Result<ScanResult, String> {
    tauri::async_runtime::spawn_blocking(move || scanner::run_scan(&app, options))
        .await
        .map_err(|e| format!("Błąd wątku skanującego: {}", e))?
}

#[tauri::command]
async fn sweep_artifacts(
    app: AppHandle,
    targets: Vec<SweepTarget>,
    permanent: bool,
) -> Result<SweepResult, String> {
    tauri::async_runtime::spawn_blocking(move || sweeper::sweep_targets(&app, targets, permanent))
        .await
        .map_err(|e| format!("Błąd wątku czyszczącego: {}", e))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_suggested_paths,
            scan_workspace,
            sweep_artifacts
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}