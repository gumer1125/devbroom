mod caches;
mod models;
mod scanner;
mod sweeper;

use std::process::Command;

use models::{
    GlobalCacheScanResult, GlobalCacheSweepTarget, PeekFileEntry, ScanOptions, ScanResult,
    SweepResult, SweepTarget,
};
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

#[tauri::command]
async fn peek_artifact(path: String) -> Result<Vec<PeekFileEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || scanner::peek_largest_files(&path))
        .await
        .map_err(|e| format!("Błąd podglądu: {}", e))?
}

#[tauri::command]
async fn scan_global_caches() -> Result<GlobalCacheScanResult, String> {
    tauri::async_runtime::spawn_blocking(caches::scan_global_caches)
        .await
        .map_err(|e| format!("Błąd skanowania cache: {}", e))
}

#[tauri::command]
async fn sweep_global_caches(
    targets: Vec<GlobalCacheSweepTarget>,
    permanent: bool,
) -> Result<SweepResult, String> {
    tauri::async_runtime::spawn_blocking(move || caches::sweep_global_caches(targets, permanent))
        .await
        .map_err(|e| format!("Błąd czyszczenia cache: {}", e))
}

#[tauri::command]
fn open_in_vscode(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        Command::new("cmd")
            .args(["/C", "code", &path])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Nie udało się uruchomić VS Code ('code'): {}", e))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        Command::new("code")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Nie udało się uruchomić VS Code ('code'): {}", e))?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_suggested_paths,
            scan_workspace,
            sweep_artifacts,
            peek_artifact,
            scan_global_caches,
            sweep_global_caches,
            open_in_vscode
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}