use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime};

use ignore::{WalkBuilder, WalkState};
use rayon::prelude::*;
use sysinfo::Disks;
use tauri::{AppHandle, Emitter};
use walkdir::WalkDir;

use crate::models::{
    ArtifactItem, ArtifactKind, DiskInfo, PeekFileEntry, SafetyStatus, ScanOptions, ScanProgress,
    ScanResult, TechCategory,
};

pub fn get_suggested_paths() -> Vec<String> {
    let mut paths = Vec::new();
    let mut seen = HashSet::new();

    let mut push_unique = |p: PathBuf| {
        let s = p.to_string_lossy().to_string();
        if p.is_dir() && seen.insert(s.to_lowercase()) {
            paths.push(s);
        }
    };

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
            push_unique(home.join(name));
        }
        push_unique(home);
    }

    if let Ok(disks) = Disks::new_with_refreshed_list() {
        for disk in &disks {
            let mount = disk.mount_point().to_path_buf();
            #[cfg(target_os = "windows")]
            {
                push_unique(mount);
            }
            #[cfg(not(target_os = "windows"))]
            {
                let s = mount.to_string_lossy();
                if s.starts_with("/Volumes/") || s.starts_with("/mnt/") || s.starts_with("/media/")
                {
                    push_unique(mount);
                }
            }
        }
    }

    paths
}

pub fn get_disk_info_for_path(target: &Path) -> Option<DiskInfo> {
    let canonical = fs::canonicalize(target).unwrap_or_else(|_| target.to_path_buf());
    let target_str = canonical.to_string_lossy().to_lowercase();

    let disks = Disks::new_with_refreshed_list().ok()?;
    let mut best_match: Option<DiskInfo> = None;
    let mut best_len = 0usize;

    for disk in &disks {
        let mount = disk.mount_point().to_string_lossy().to_string();
        let mount_lower = mount.to_lowercase();
        if target_str.starts_with(&mount_lower) && mount_lower.len() >= best_len {
            best_len = mount_lower.len();
            let raw_name = disk.name().to_string_lossy().to_string();
            best_match = Some(DiskInfo {
                mount_point: mount,
                name: if raw_name.is_empty() {
                    "Local Disk".to_string()
                } else {
                    raw_name
                },
                total_bytes: disk.total_space(),
                available_bytes: disk.available_space(),
            });
        }
    }

    best_match
}

pub fn classify_and_verify_dir(dir_path: &Path) -> Option<TechCategory> {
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
        ".next" | ".nuxt" | ".turbo" | ".parcel-cache" | ".svelte-kit" | ".astro" => {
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
        "_build" | "deps" => {
            if parent.join("mix.exs").is_file() {
                Some(TechCategory::Elixir)
            } else {
                None
            }
        }
        ".terraform" => {
            if has_extension_in_dir(parent, "tf") {
                Some(TechCategory::Infra)
            } else {
                None
            }
        }
        _ => None,
    }
}

pub fn classify_and_verify_junk_file(file_path: &Path) -> Option<TechCategory> {
    let name = file_path.file_name()?.to_str()?;
    let parent = file_path.parent()?;
    let lower = name.to_lowercase();

    if !has_any_project_marker(parent) {
        return None;
    }

    if lower == ".coverage" || lower == "coverage.xml" {
        return Some(TechCategory::Python);
    }
    if lower == ".eslintcache"
        || lower == ".prettiercache"
        || lower == ".stylelintcache"
        || lower.ends_with(".tsbuildinfo")
        || lower.starts_with("npm-debug.log")
        || lower.starts_with("yarn-error.log")
        || lower.starts_with("pnpm-debug.log")
    {
        return Some(TechCategory::Node);
    }
    if lower.starts_with("hs_err_pid") && lower.ends_with(".log") {
        return Some(TechCategory::Java);
    }
    if lower == ".ds_store" || lower == "thumbs.db" {
        return Some(TechCategory::Infra);
    }

    None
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

fn has_extension_in_dir(parent: &Path, target_ext: &str) -> bool {
    let Ok(entries) = fs::read_dir(parent) else {
        return false;
    };
    for entry in entries.flatten() {
        if let Some(ext) = entry.path().extension().and_then(|e| e.to_str()) {
            if ext.eq_ignore_ascii_case(target_ext) {
                return true;
            }
        }
    }
    false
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

fn has_any_project_marker(dir: &Path) -> bool {
    const MARKERS: &[&str] = &[
        ".git",
        "package.json",
        "Cargo.toml",
        "pyproject.toml",
        "setup.py",
        "requirements.txt",
        "pom.xml",
        "build.gradle",
        "build.gradle.kts",
        "CMakeLists.txt",
        "composer.json",
        "pubspec.yaml",
        "mix.exs",
    ];
    if MARKERS.iter().any(|m| dir.join(m).exists()) {
        return true;
    }
    has_dotnet_project_file(dir) || has_extension_in_dir(dir, "py")
}

/// Szuka nadrzędnego korzenia projektu, żeby pogrupować np. smartsort/ui/__pycache__ pod smartsort
fn resolve_project_root(artifact_path: &Path, scan_root: &Path) -> PathBuf {
    let mut current = artifact_path.parent();
    let mut best: Option<PathBuf> = None;

    while let Some(dir) = current {
        if dir == scan_root {
            break;
        }
        if dir.join(".git").exists()
            || dir.join("Cargo.toml").is_file()
            || dir.join("package.json").is_file()
            || dir.join("pyproject.toml").is_file()
            || dir.join("setup.py").is_file()
            || dir.join("pubspec.yaml").is_file()
            || dir.join("composer.json").is_file()
            || dir.join("mix.exs").is_file()
            || has_dotnet_project_file(dir)
        {
            best = Some(dir.to_path_buf());
        } else if best.is_none() && (dir.join("requirements.txt").is_file() || has_extension_in_dir(dir, "py"))
        {
            // Pozwala zgrupować luźne projekty Pythonowe wyżej jeśli rodzic ma pliki .py
            best = Some(dir.to_path_buf());
        }
        current = dir.parent();
    }

    best.unwrap_or_else(|| {
        artifact_path
            .parent()
            .unwrap_or(scan_root)
            .to_path_buf()
    })
}

fn check_duplicate_copy(project_root: &Path) -> bool {
    let path_lower = project_root.to_string_lossy().to_lowercase();
    ["kopia", "copy", "backup", "_bak", "-old", "(1)", "(2)"]
        .iter()
        .any(|kw| path_lower.contains(kw))
}

fn build_rebuild_hint(name: &str, category: &TechCategory, kind: &ArtifactKind) -> String {
    if *kind == ArtifactKind::File {
        return "Safe temp/log file".to_string();
    }
    match (category, name) {
        (TechCategory::Node, "node_modules") => "npm install / pnpm install".to_string(),
        (TechCategory::Node, _) => "npm run build".to_string(),
        (TechCategory::Python, "__pycache__" | ".pytest_cache" | ".mypy_cache" | ".ruff_cache") => {
            "Auto-regenerated by Python".to_string()
        }
        (TechCategory::Python, _) => "python -m venv .venv && pip install -r requirements.txt".to_string(),
        (TechCategory::Rust, _) => "cargo build".to_string(),
        (TechCategory::Java, "target") => "mvn compile".to_string(),
        (TechCategory::Java, _) => "gradle build".to_string(),
        (TechCategory::DotNet, _) => "dotnet build".to_string(),
        (TechCategory::Cpp, _) => "cmake --build .".to_string(),
        (TechCategory::Php, _) => "composer install".to_string(),
        (TechCategory::Dart, _) => "flutter pub get".to_string(),
        (TechCategory::Elixir, _) => "mix deps.get && mix compile".to_string(),
        (TechCategory::Infra, _) => "terraform init".to_string(),
    }
}

fn is_cloud_placeholder(meta: &fs::Metadata) -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::MetadataExt;
        let attrs = meta.file_attributes();
        const FILE_ATTRIBUTE_OFFLINE: u32 = 0x00001000;
        const FILE_ATTRIBUTE_RECALL_ON_OPEN: u32 = 0x00040000;
        const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS: u32 = 0x00400000;
        (attrs & (FILE_ATTRIBUTE_OFFLINE | FILE_ATTRIBUTE_RECALL_ON_OPEN | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS)) != 0
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = meta;
        false
    }
}

fn should_skip_directory(path: &Path, root: &Path, excluded_lower: &[String]) -> bool {
    if path == root {
        return false;
    }

    if path.join(".broomignore").is_file() {
        return true;
    }

    let p_lower = path.to_string_lossy().to_lowercase();
    if excluded_lower.iter().any(|ex| p_lower == *ex || p_lower.starts_with(ex)) {
        return true;
    }

    if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
        if matches!(
            name,
            ".git"
                | ".hg"
                | ".svn"
                | "$Recycle.Bin"
                | "System Volume Information"
                | ".Trash"
                | ".vscode"
                | ".vscode-insiders"
                | ".cursor"
                | ".windsurf"
                | ".zed"
        ) {
            return true;
        }
    }

    #[cfg(target_os = "windows")]
    {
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

        // Chroni AppData podczas skanowania katalogu domowego/dysku C (chyba że sam wybrałeś AppData)
        if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
            if name.eq_ignore_ascii_case("AppData") {
                return true;
            }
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
        if let Some(home) = dirs::home_dir() {
            if (path == home.join(".local") || path == home.join(".config") || path == home.join(".cache"))
                && root != path
            {
                return true;
            }
        }
    }

    false
}

pub(crate) fn calculate_dir_stats(path: &Path) -> (u64, u64) {
    let mut bytes: u64 = 0;
    let mut files: u64 = 0;

    for entry in WalkDir::new(path).follow_links(false).into_iter().flatten() {
        if entry.file_type().is_file() {
            if let Ok(meta) = entry.metadata() {
                if !is_cloud_placeholder(&meta) {
                    bytes = bytes.saturating_add(meta.len());
                    files = files.saturating_add(1);
                }
            }
        }
    }
    (bytes, files)
}

fn estimate_days_since_activity(artifact_path: &Path, project_root: &Path) -> u64 {
    let mut newest: Option<SystemTime> = artifact_path
        .metadata()
        .and_then(|m| m.modified())
        .ok();

    let mut update_newest = |t: SystemTime| {
        if newest.map_or(true, |prev| t > prev) {
            newest = Some(t);
        }
    };

    let git_index = project_root.join(".git").join("index");
    if let Ok(Ok(mtime)) = fs::metadata(&git_index).map(|m| m.modified()) {
        update_newest(mtime);
    }

    if let Ok(entries) = fs::read_dir(project_root) {
        for entry in entries.flatten().take(40) {
            if entry.path().is_file() {
                if let Ok(Ok(mtime)) = entry.metadata().map(|m| m.modified()) {
                    update_newest(mtime);
                }
            }
        }
    }

    let src_dir = project_root.join("src");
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

    let now = SystemTime::now();
    newest
        .and_then(|t| now.duration_since(t).ok())
        .map(|d| d.as_secs() / 86_400)
        .unwrap_or(0)
}

pub fn peek_largest_files(path_str: &str) -> Result<Vec<PeekFileEntry>, String> {
    let path = Path::new(path_str);
    if !path.exists() {
        return Err("Ścieżka nie istnieje.".to_string());
    }
    if path.is_file() {
        let len = path.metadata().map(|m| m.len()).unwrap_or(0);
        return Ok(vec![PeekFileEntry {
            path: path_str.to_string(),
            name: path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default(),
            size_bytes: len,
        }]);
    }

    let mut entries: Vec<PeekFileEntry> = Vec::new();
    for entry in WalkDir::new(path).follow_links(false).into_iter().flatten() {
        if entry.file_type().is_file() {
            if let Ok(meta) = entry.metadata() {
                entries.push(PeekFileEntry {
                    path: entry.path().to_string_lossy().to_string(),
                    name: entry.file_name().to_string_lossy().to_string(),
                    size_bytes: meta.len(),
                });
            }
        }
    }
    entries.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    entries.truncate(10);
    Ok(entries)
}

pub fn run_scan(app: &AppHandle, options: ScanOptions) -> Result<ScanResult, String> {
    let start = Instant::now();
    let root = PathBuf::from(&options.root_path);

    if !root.is_dir() {
        return Err(format!("Ścieżka nie jest poprawnym folderem: {}", options.root_path));
    }

    let disk_info = get_disk_info_for_path(&root);
    let min_size_bytes = options.min_size_mb.saturating_mul(1024 * 1024);
    let excluded_lower: Vec<String> = options
        .excluded_paths
        .iter()
        .map(|s| s.to_lowercase())
        .collect();

    let candidates: Arc<Mutex<Vec<(PathBuf, TechCategory, ArtifactKind)>>> =
        Arc::new(Mutex::new(Vec::new()));
    let scanned_counter = Arc::new(AtomicUsize::new(0));
    let found_counter = Arc::new(AtomicUsize::new(0));

    let threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .min(8);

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

    let include_junk_files = options.include_junk_files;

    walker.run(|| {
        let candidates = Arc::clone(&candidates);
        let scanned_counter = Arc::clone(&scanned_counter);
        let found_counter = Arc::clone(&found_counter);
        let root_clone = root.clone();
        let app_handle = app.clone();
        let excluded_clone = excluded_lower.clone();

        Box::new(move |entry_res| {
            let Ok(entry) = entry_res else {
                return WalkState::Continue;
            };
            let Some(ft) = entry.file_type() else {
                return WalkState::Continue;
            };
            if ft.is_symlink() {
                return WalkState::Skip;
            }

            let path = entry.path();

            if ft.is_file() {
                if include_junk_files {
                    if let Some(category) = classify_and_verify_junk_file(path) {
                        if let Ok(mut list) = candidates.lock() {
                            list.push((path.to_path_buf(), category, ArtifactKind::File));
                        }
                        found_counter.fetch_add(1, Ordering::Relaxed);
                    }
                }
                return WalkState::Continue;
            }

            if !ft.is_dir() {
                return WalkState::Continue;
            }

            if should_skip_directory(path, &root_clone, &excluded_clone) {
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
                if let Some(category) = classify_and_verify_dir(path) {
                    if let Ok(mut list) = candidates.lock() {
                        list.push((path.to_path_buf(), category, ArtifactKind::Directory));
                    }
                    found_counter.fetch_add(1, Ordering::Relaxed);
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

    let mut items: Vec<ArtifactItem> = raw_candidates
        .into_par_iter()
        .filter_map(|(path, category, kind)| {
            let (size_bytes, file_count) = match kind {
                ArtifactKind::Directory => calculate_dir_stats(&path),
                ArtifactKind::File => {
                    let meta = fs::metadata(&path).ok()?;
                    if is_cloud_placeholder(&meta) {
                        return None;
                    }
                    (meta.len(), 1)
                }
            };

            if kind == ArtifactKind::Directory && size_bytes < min_size_bytes {
                return None;
            }

            let project_root = resolve_project_root(&path, &root);
            let days = estimate_days_since_activity(&path, &project_root);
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
            let project_name = project_root
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "Workspace".to_string());
            let path_str = path.to_string_lossy().to_string();
            let project_root_str = project_root.to_string_lossy().to_string();
            let rebuild_hint = build_rebuild_hint(&name, &category, &kind);
            let is_duplicate_copy = check_duplicate_copy(&project_root);

            Some(ArtifactItem {
                id: path_str.clone(),
                name,
                project_name,
                project_root: project_root_str,
                path: path_str,
                kind,
                category,
                size_bytes,
                file_count,
                days_since_activity: days,
                safety,
                rebuild_hint,
                is_duplicate_copy,
            })
        })
        .collect();

    items.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    let total_size_bytes = items.iter().map(|i| i.size_bytes).sum();

    Ok(ScanResult {
        items,
        total_size_bytes,
        elapsed_ms: start.elapsed().as_millis() as u64,
        disk_info,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_temp_dir(label: &str) -> PathBuf {
        let mut base = std::env::temp_dir();
        let unique = format!(
            "devbroom_test_{}_{}",
            label,
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        base.push(unique);
        fs::create_dir_all(&base).unwrap();
        base
    }

    #[test]
    fn verifies_rust_target_requires_cargo_toml() {
        let dir = make_temp_dir("rust");
        let target = dir.join("target");
        fs::create_dir_all(&target).unwrap();

        assert_eq!(classify_and_verify_dir(&target), None);

        fs::write(dir.join("Cargo.toml"), "[package]\nname = \"x\"").unwrap();
        assert_eq!(classify_and_verify_dir(&target), Some(TechCategory::Rust));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn verifies_python_venv_requires_marker() {
        let dir = make_temp_dir("venv");
        let fake_env = dir.join("env");
        fs::create_dir_all(&fake_env).unwrap();
        assert_eq!(classify_and_verify_dir(&fake_env), None);

        fs::write(fake_env.join("pyvenv.cfg"), "home = /usr/bin").unwrap();
        assert_eq!(classify_and_verify_dir(&fake_env), Some(TechCategory::Python));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn respects_broomignore() {
        let dir = make_temp_dir("broomignore");
        let project = dir.join("my_app");
        fs::create_dir_all(&project).unwrap();
        fs::write(project.join(".broomignore"), "").unwrap();

        assert!(should_skip_directory(&project, &dir, &[]));
        let _ = fs::remove_dir_all(&dir);
    }
}