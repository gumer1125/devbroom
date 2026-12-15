use std::fs;
use std::path::Path;

use tauri::{AppHandle, Emitter};
use walkdir::WalkDir;

use crate::models::{SweepError, SweepProgress, SweepResult, SweepTarget};
use crate::scanner::{classify_and_verify_dir, classify_and_verify_junk_file};

fn is_verified_target(path: &Path) -> bool {
    if path.is_dir() {
        classify_and_verify_dir(path).is_some()
    } else if path.is_file() {
        classify_and_verify_junk_file(path).is_some()
    } else {
        false
    }
}

fn force_remove_path(path: &Path) -> Result<(), String> {
    if path.is_file() {
        if let Err(e) = fs::remove_file(path) {
            if let Ok(meta) = fs::metadata(path) {
                let mut perms = meta.permissions();
                perms.set_readonly(false);
                let _ = fs::set_permissions(path, perms);
            }
            return fs::remove_file(path).map_err(|_| format!("Błąd usuwania pliku: {}", e));
        }
        return Ok(());
    }

    if fs::remove_dir_all(path).is_ok() {
        return Ok(());
    }

    for entry in WalkDir::new(path).follow_links(false).into_iter().flatten() {
        if let Ok(meta) = entry.metadata() {
            let mut perms = meta.permissions();
            if perms.readonly() {
                perms.set_readonly(false);
                let _ = fs::set_permissions(entry.path(), perms);
            }
        }
    }

    fs::remove_dir_all(path).map_err(|e| format!("Błąd trwałego usuwania: {}", e))
}

pub fn sweep_targets(
    app: &AppHandle,
    targets: Vec<SweepTarget>,
    permanent: bool,
) -> SweepResult {
    let total = targets.len();
    let mut deleted_paths = Vec::new();
    let mut failed = Vec::new();
    let mut reclaimed_bytes: u64 = 0;

    for (idx, target) in targets.into_iter().enumerate() {
        let path = Path::new(&target.path);

        let _ = app.emit(
            "sweep-progress",
            SweepProgress {
                current: idx + 1,
                total,
                current_path: target.path.clone(),
            },
        );

        if !is_verified_target(path) {
            failed.push(SweepError {
                path: target.path,
                reason: "Cel nie istnieje lub nie jest zweryfikowanym artefaktem deweloperskim."
                    .to_string(),
            });
            continue;
        }

        let op_result = if permanent {
            force_remove_path(path)
        } else {
            trash::delete(path).map_err(|e| {
                format!(
                    "Nie udało się przenieść do Kosza (plik może być otwarty przez inny program): {}",
                    e
                )
            })
        };

        match op_result {
            Ok(_) => {
                reclaimed_bytes = reclaimed_bytes.saturating_add(target.size_bytes);
                deleted_paths.push(target.path);
            }
            Err(reason) => {
                failed.push(SweepError {
                    path: target.path,
                    reason,
                });
            }
        }
    }

    SweepResult {
        deleted_paths,
        failed,
        reclaimed_bytes,
    }
}