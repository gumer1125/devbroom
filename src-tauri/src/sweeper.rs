use std::fs;
use std::path::Path;

use tauri::{AppHandle, Emitter};

use crate::models::{SweepError, SweepProgress, SweepResult, SweepTarget};
use crate::scanner::classify_and_verify;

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

        // Dodatkowa tarcza bezpieczeństwa: usuwamy wyłącznie zweryfikowane artefakty
        if !path.is_dir() || classify_and_verify(path).is_none() {
            failed.push(SweepError {
                path: target.path,
                reason: "Cel nie istnieje lub nie jest zweryfikowanym artefaktem deweloperskim."
                    .to_string(),
            });
            continue;
        }

        let op_result = if permanent {
            fs::remove_dir_all(path).map_err(|e| format!("Błąd trwałego usuwania: {}", e))
        } else {
            trash::delete(path).map_err(|e| {
                format!(
                    "Nie udało się przenieść do Kosza (plik może być używany przez inny program lub ścieżka jest zbyt długa): {}",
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