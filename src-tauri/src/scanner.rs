use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime};

use ignore::{WalkBuilder, WalkState};
use rayon::prelude::*;
use tauri::{AppHandle, Emitter};
use walkdir::WalkDir;

use crate::models::{
    ArtifactItem, SafetyStatus, ScanOptions, ScanProgress, ScanResult, TechCategory,
};

/// Zwraca sugerowane foldery startowe dopasowane do systemu (Windows / macOS / Linux)
pub fn get_suggested_paths() -> Vec<String> {
    let mut paths = Vec::new();
    if let Some(home) = dirs::home_dir() {
        let candidates = [
            "Projects",
            "projects",
            "dev",
            "Dev",
            "workspace",
            "Workspace",
            "repos",
            "source/repos",
            "Documents",
            "Desktop",
        ];
        for name in candidates {
            let p = home.join(name);
            if p.is_dir() {
                paths.push(p.to_string_lossy().to_string());
            }
        }
        paths.push(home.to_string_lossy().to_string());
    }
    paths
}

/// Weryfikacja kontekstowa — zapobiega fałszywym trafieniom
pub fn classify_and_verify(dir_path: &Path) -> Option<TechCategory> {
    let dir_name = dir_path.file_name()?.to_str()?;
    let parent = dir_path.parent()?;

    match dir_name {
        "node_modules" => {
            if parent.join("package.json").is_file()
                || dir_path.join(".package-lock.json").is_file()
                || dir_path.join(".modules.yaml").is_file()
            {
                Some(TechCategory::Node)
            } else {
                None
            }
        }
        ".next" | ".nuxt" | ".turbo" | ".parcel-cache" => {
            if parent.join("package.json").is_file() {
                Some(TechCategory::Node)
            } else {
                None
            }
        }
        "dist" => {
            if parent.join("package.json").is_file() {
                Some(TechCategory::Node)
            } else if parent.join("pyproject.toml").is_file() || parent.join("setup.py").is_file() {
                Some(TechCategory::Python)
            } else {
                None
            }
        }
        ".venv" | "venv" | "env" => {
            if is_valid_python_venv(dir_path) {
                Some(TechCategory::Python)
            } else {
                None
            }
        }
        "__pycache__" | ".pytest_cache" | ".mypy_cache" | ".ruff_cache" => {
            Some(TechCategory::Python)
        }
        "target" => {
            if parent.join("Cargo.toml").is_file() {
                Some(TechCategory::Rust)
            } else if parent.join("pom.xml").is_file() {
                Some(TechCategory::Java)
            } else {
                None
            }
        }
        ".gradle" => {
            if has_gradle_marker(parent) {
                Some(TechCategory::Java)
            } else {
                None
            }
        }
        "bin" | "obj" => {
            if has_dotnet_project_file(parent) {
                Some(TechCategory::DotNet)
            } else {
                None
            }
        }
        "build" => {
            if parent.join("pubspec.yaml").is_file() {
                Some(TechCategory::Dart)
            } else if has_gradle_marker(parent) {
                Some(TechCategory::Java)
            } else if parent.join("CMakeLists.txt").is_file() {
                Some(TechCategory::Cpp)
            } else if parent.join("package.json").is_file() {
                Some(TechCategory::Node)
            } else {
                None
            }
        }
        "cmake-build-debug" | "cmake-build-release" => {
            if parent.join("CMakeLists.txt").is_file() {
                Some(TechCategory::Cpp)
            } else {
                None
            }
        }
        "vendor" => {
            if parent.join("composer.json").is_file() {
                Some(TechCategory::Php)
            } else {
                None
            }
        }
        ".dart_tool" => {
            if parent.join("pubspec.yaml").is_file() {
                Some(TechCategory::Dart)
            } else {
                None
            }
        }
        _ => None,
    }
}

fn is_valid_python_venv(dir_path: &Path) -> bool {
    dir_path.join("pyvenv.cfg").is_file()
        || dir_path.join("Scripts").join("python.exe").is_file()
        || dir_path.join("bin").join("python").is_file()
        || dir_path.join("bin").join("python3").is_file()
}

fn has_gradle_marker(parent: &Path) -> bool {
    parent.join("build.gradle").is_file()
        || parent.join("build.gradle.kts").is_file()
        || parent.join("settings.gradle").is_file()
        || parent.join("settings.gradle.kts").is_file()
}

fn has_dotnet_project_file(parent: &Path) -> bool {
    let Ok(entries) = fs::read_dir(parent) else {
        return false;
    };
    for entry in entries.flatten() {
        if let Some(ext) = entry.path().extension().and_then(|e| e.to_str()) {
            let ext_lower = ext.to_lowercase();
            if matches!(ext_lower.as_str(), "csproj" | "fsproj" | "vbproj" | "sln") {
                return true;
            }
        }
    }
    false
}

/// Chroni foldery systemowe i wewnętrzne VCS na Windows, macOS i Linux
fn should_skip_directory(path: &Path, root: &Path) -> bool {
    if path == root {
        return false;
    }

    if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
        if matches!(
            name,
            ".git" | ".hg" | ".svn" | "$Recycle.Bin" | "System Volume Information" | ".Trash"
        ) {
            return true;
        }
    }

    #[cfg(target_os = "windows")]
    {
        let p_lower = path.to_string_lossy().to_lowercase();
        let protected_prefixes = [
            "c:\\windows",
            "c:\\program files",
            "c:\\program files (x86)",
            "c:\\programdata",
            "c:\\recovery",
        ];
        if protected_prefixes.iter().any(|pref| p_lower == *pref) {
            return true;
        }
    }

    #[cfg(target_os = "macos")]
    {
        let p_str = path.to_string_lossy();
        if matches!(
            p_str.as_ref(),
            "/System" | "/Library" | "/Applications" | "/private" | "/Volumes" | "/usr" | "/bin" | "/sbin"
        ) {
            return true;
        }
        // Pomijaj ~/Library jeśli skanowany jest cały katalog domowy (zapobiega psuciu aplikacji)
        if let Some(home) = dirs::home_dir() {
            if path == home.join("Library") && root != path {
                return true;
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        let p_str = path.to_string_lossy();
        if matches!(
            p_str.as_ref(),
            "/proc" | "/sys" | "/dev" | "/run" | "/boot" | "/usr" | "/lib" | "/lib64" | "/snap" | "/var/lib"
        ) {
            return true;
        }
    }

    false
}

fn calculate_dir_stats(path: &Path) -> (u64, u64) {
    let mut bytes: u64 = 0;
    let mut files: u64 = 0;

    for entry in WalkDir::new(path).follow_links(false).into_iter().flatten() {
        if entry.file_type().is_file() {
            if let Ok(meta) = entry.metadata() {
                bytes = bytes.saturating_add(meta.len());
                files = files.saturating_add(1);
            }
        }
    }
    (bytes, files)
}

/// Szacuje liczbę dni od ostatniej rzeczywistej aktywności w projekcie
fn estimate_days_since_activity(artifact_path: &Path) -> u64 {
    let mut newest: Option<SystemTime> = artifact_path
        .metadata()
        .and_then(|m| m.modified())
        .ok();

    let mut update_newest = |t: SystemTime| {
        if newest.map_or(true, |prev| t > prev) {
            newest = Some(t);
        }
    };

    if let Some(parent) = artifact_path.parent() {
        // 1. Sprawdź indeks Gita (bardzo dokładny wskaźnik ostatniej pracy)
        let git_index = parent.join(".git").join("index");
        if let Ok(Ok(mtime)) = fs::metadata(&git_index).map(|m| m.modified()) {
            update_newest(mtime);
        }

        // 2. Sprawdź pliki bezpośrednio w katalogu głównym projektu
        if let Ok(entries) = fs::read_dir(parent) {
            for entry in entries.flatten().take(40) {
                let p = entry.path();
                if p.is_file() {
                    if let Ok(Ok(mtime)) = entry.metadata().map(|m| m.modified()) {
                        update_newest(mtime);
                    }
                }
            }
        }

        // 3. Sprawdź płytko folder src/ jeśli istnieje
        let src_dir = parent.join("src");
        if src_dir.is_dir() {
            for entry in WalkDir::new(src_dir)
                .max_depth(2)
                .follow_links(false)
                .into_iter()
                .flatten()
                .take(60)
            {
                if entry.file_type().is_file() {
                    if let Ok(Ok(mtime)) = entry.metadata().map(|m| m.modified()) {
                        update_newest(mtime);
                    }
                }
            }
        }
    }

    let now = SystemTime::now();
    newest
        .and_then(|t| now.duration_since(t).ok())
        .map(|d| d.as_secs() / 86_400)
        .unwrap_or(0)
}

pub fn run_scan(app: &AppHandle, options: ScanOptions) -> Result<ScanResult, String> {
    let start = Instant::now();
    let root = PathBuf::from(&options.root_path);

    if !root.is_dir() {
        return Err(format!("Ścieżka nie jest poprawnym folderem: {}", options.root_path));
    }

    let min_size_bytes = options.min_size_mb.saturating_mul(1024 * 1024);
    let candidates: Arc<Mutex<Vec<(PathBuf, TechCategory)>>> = Arc::new(Mutex::new(Vec::new()));
    let scanned_counter = Arc::new(AtomicUsize::new(0));
    let found_counter = Arc::new(AtomicUsize::new(0));

    let threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .min(8);

    // Wyłączamy respektowanie .gitignore i ukrytych plików, bo szukamy właśnie .venv / node_modules / target
    let walker = WalkBuilder::new(&root)
        .hidden(false)
        .git_ignore(false)
        .git_global(false)
        .git_exclude(false)
        .ignore(false)
        .parents(false)
        .follow_links(false)
        .threads(threads)
        .build_parallel();

    walker.run(|| {
        let candidates = Arc::clone(&candidates);
        let scanned_counter = Arc::clone(&scanned_counter);
        let found_counter = Arc::clone(&found_counter);
        let root_clone = root.clone();
        let app_handle = app.clone();

        Box::new(move |entry_res| {
            let Ok(entry) = entry_res else {
                return WalkState::Continue;
            };

            let Some(ft) = entry.file_type() else {
                return WalkState::Continue;
            };

            // Pomijaj pliki oraz symlinki
            if !ft.is_dir() || ft.is_symlink() {
                return WalkState::Continue;
            }

            let path = entry.path();
            if should_skip_directory(path, &root_clone) {
                return WalkState::Skip;
            }

            let scanned = scanned_counter.fetch_add(1, Ordering::Relaxed) + 1;
            if scanned % 150 == 0 {
                let _ = app_handle.emit(
                    "scan-progress",
                    ScanProgress {
                        scanned_dirs: scanned,
                        found_count: found_counter.load(Ordering::Relaxed),
                        current_path: path.to_string_lossy().to_string(),
                    },
                );
            }

            if path != root_clone {
                if let Some(category) = classify_and_verify(path) {
                    if let Ok(mut list) = candidates.lock() {
                        list.push((path.to_path_buf(), category));
                    }
                    found_counter.fetch_add(1, Ordering::Relaxed);
                    // Kluczowe: nie wchodzimy głębiej do znalezionego node_modules / .venv / target!
                    return WalkState::Skip;
                }
            }

            WalkState::Continue
        })
    });

    let raw_candidates = Arc::try_unwrap(candidates)
        .map_err(|_| "Błąd wewnętrzny podczas zbierania wyników".to_string())?
        .into_inner()
        .map_err(|_| "Błąd blokady wyników".to_string())?;

    // Równoległe liczenie rozmiarów i ocena bezpieczeństwa
    let mut items: Vec<ArtifactItem> = raw_candidates
        .into_par_iter()
        .filter_map(|(path, category)| {
            let (size_bytes, file_count) = calculate_dir_stats(&path);
            if size_bytes < min_size_bytes {
                return None;
            }

            let days = estimate_days_since_activity(&path);
            let safety = if days >= options.stale_days_threshold {
                SafetyStatus::Safe
            } else if days <= 7 {
                SafetyStatus::Active
            } else {
                SafetyStatus::Moderate
            };

            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default();
            let project_name = path
                .parent()
                .and_then(|p| p.file_name())
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "Unknown".to_string());
            let path_str = path.to_string_lossy().to_string();

            Some(ArtifactItem {
                id: path_str.clone(),
                name,
                project_name,
                path: path_str,
                category,
                size_bytes,
                file_count,
                days_since_activity: days,
                safety,
            })
        })
        .collect();

    // Sortuj od najcięższych śmieci
    items.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    let total_size_bytes = items.iter().map(|i| i.size_bytes).sum();

    Ok(ScanResult {
        items,
        total_size_bytes,
        elapsed_ms: start.elapsed().as_millis() as u64,
    })
}