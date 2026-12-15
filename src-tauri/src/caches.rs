use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Instant;

use rayon::prelude::*;

use crate::models::{
    GlobalCacheItem, GlobalCacheScanResult, GlobalCacheSweepTarget, SweepError, SweepResult,
};
use crate::scanner::calculate_dir_stats;

struct CacheDef {
    id: &'static str,
    name: &'static str,
    ecosystem: &'static str,
    path: PathBuf,
    description: &'static str,
}

fn silent_command(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn collect_known_caches() -> Vec<CacheDef> {
    let mut list = Vec::new();
    let home = dirs::home_dir();
    let cache_dir = dirs::cache_dir();
    let local_data = dirs::data_local_dir();

    if let Some(ref h) = home {
        list.push(CacheDef {
            id: "cargo-registry-cache",
            name: "Cargo Registry Cache",
            ecosystem: "Rust",
            path: h.join(".cargo/registry/cache"),
            description: "Downloaded .crate archives (safely re-downloaded on build)",
        });
        list.push(CacheDef {
            id: "cargo-registry-src",
            name: "Cargo Extracted Sources",
            ecosystem: "Rust",
            path: h.join(".cargo/registry/src"),
            description: "Unpacked crate sources in ~/.cargo/registry/src",
        });
        list.push(CacheDef {
            id: "cargo-git-db",
            name: "Cargo Git Cache",
            ecosystem: "Rust",
            path: h.join(".cargo/git/db"),
            description: "Cached git repositories fetched by Cargo",
        });
        list.push(CacheDef {
            id: "gradle-caches",
            name: "Gradle Build & Dependency Cache",
            ecosystem: "Java",
            path: h.join(".gradle/caches"),
            description: "Global Gradle jars and transform caches",
        });
        list.push(CacheDef {
            id: "maven-repo",
            name: "Maven Local Repository",
            ecosystem: "Java",
            path: h.join(".m2/repository"),
            description: "Downloaded Maven artifacts (~/.m2/repository)",
        });
        list.push(CacheDef {
            id: "nuget-packages",
            name: "NuGet Global Packages",
            ecosystem: ".NET",
            path: h.join(".nuget/packages"),
            description: "Global .NET NuGet package cache",
        });
        list.push(CacheDef {
            id: "go-mod-cache",
            name: "Go Module Cache",
            ecosystem: "Go",
            path: h.join("go/pkg/mod/cache"),
            description: "Downloaded Go module zip archives",
        });
        list.push(CacheDef {
            id: "npm-home-cache",
            name: "npm Cache (~/.npm)",
            ecosystem: "Node.js",
            path: h.join(".npm/_cacache"),
            description: "Global npm HTTP package cache",
        });
        list.push(CacheDef {
            id: "bun-cache",
            name: "Bun Package Cache",
            ecosystem: "Node.js",
            path: h.join(".bun/install/cache"),
            description: "Global Bun package cache",
        });
        list.push(CacheDef {
            id: "conda-pkgs",
            name: "Conda Package Tarballs",
            ecosystem: "Python",
            path: h.join(".conda/pkgs"),
            description: "Cached Conda/Mamba tarballs",
        });
        list.push(CacheDef {
            id: "android-build-cache",
            name: "Android Build Cache",
            ecosystem: "Android",
            path: h.join(".android/build-cache"),
            description: "Android Studio global build cache",
        });

        #[cfg(target_os = "macos")]
        {
            list.push(CacheDef {
                id: "xcode-derived-data",
                name: "Xcode DerivedData",
                ecosystem: "Apple",
                path: h.join("Library/Developer/Xcode/DerivedData"),
                description: "Xcode build intermediates & indexes (often 10-40 GB)",
            });
            list.push(CacheDef {
                id: "xcode-device-support",
                name: "Xcode iOS DeviceSupport",
                ecosystem: "Apple",
                path: h.join("Library/Developer/Xcode/iOS DeviceSupport"),
                description: "Old iOS debug symbols from connected iPhones",
            });
        }
    }

    if let Some(ref c) = cache_dir {
        list.push(CacheDef {
            id: "pip-cache",
            name: "pip Download Cache",
            ecosystem: "Python",
            path: c.join("pip"),
            description: "Cached Python wheels and source tarballs",
        });
        list.push(CacheDef {
            id: "uv-cache",
            name: "uv Package Cache",
            ecosystem: "Python",
            path: c.join("uv"),
            description: "Astral uv global package cache",
        });
        list.push(CacheDef {
            id: "poetry-cache",
            name: "Poetry Cache",
            ecosystem: "Python",
            path: c.join("pypoetry/cache"),
            description: "Poetry wheel & artifact cache",
        });
        list.push(CacheDef {
            id: "yarn-cache",
            name: "Yarn Cache",
            ecosystem: "Node.js",
            path: c.join("Yarn"),
            description: "Global Yarn cache",
        });
        list.push(CacheDef {
            id: "pnpm-cache",
            name: "pnpm Store",
            ecosystem: "Node.js",
            path: c.join("pnpm"),
            description: "Global pnpm cache/store",
        });
    }

    if let Some(ref l) = local_data {
        list.push(CacheDef {
            id: "win-npm-cache",
            name: "npm-cache (LocalAppData)",
            ecosystem: "Node.js",
            path: l.join("npm-cache"),
            description: "Windows npm global cache",
        });
        list.push(CacheDef {
            id: "win-pnpm-store",
            name: "pnpm Store (LocalAppData)",
            ecosystem: "Node.js",
            path: l.join("pnpm/store"),
            description: "Windows global pnpm store",
        });
    }

    list
}

fn parse_docker_size(raw: &str) -> u64 {
    let token = raw.split_whitespace().next().unwrap_or("0B");
    let idx = token
        .find(|c: char| c.is_alphabetic())
        .unwrap_or(token.len());
    let num: f64 = token[..idx].parse().unwrap_or(0.0);
    let unit = token[idx..].to_ascii_lowercase();

    let mult: f64 = match unit.as_str() {
        "b" => 1.0,
        "kb" | "kib" => 1024.0,
        "mb" | "mib" => 1024.0 * 1024.0,
        "gb" | "gib" => 1024.0 * 1024.0 * 1024.0,
        "tb" | "tib" => 1024.0 * 1024.0 * 1024.0 * 1024.0,
        _ => 1.0,
    };
    (num * mult) as u64
}

fn probe_docker_caches() -> (bool, Vec<GlobalCacheItem>) {
    let Ok(output) = silent_command("docker")
        .args(["system", "df", "--format", "{{json .}}"])
        .output()
    else {
        return (false, Vec::new());
    };

    if !output.status.success() {
        return (false, Vec::new());
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut items = Vec::new();

    for line in stdout.lines() {
        let Ok(val) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        let kind = val["Type"].as_str().unwrap_or_default();
        let reclaimable_raw = val["Reclaimable"].as_str().unwrap_or("0B");
        let bytes = parse_docker_size(reclaimable_raw);
        if bytes == 0 {
            continue;
        }

        match kind {
            "Build Cache" => items.push(GlobalCacheItem {
                id: "docker-build-cache".to_string(),
                name: "Docker Buildx / Layer Cache".to_string(),
                ecosystem: "Docker".to_string(),
                path: "docker builder prune -af".to_string(),
                size_bytes: bytes,
                description: format!("Reclaimable build cache ({})", reclaimable_raw),
                is_docker: true,
                docker_action: Some("builder_prune".to_string()),
            }),
            "Images" => items.push(GlobalCacheItem {
                id: "docker-unused-images".to_string(),
                name: "Docker Unused / Dangling Images".to_string(),
                ecosystem: "Docker".to_string(),
                path: "docker image prune -af".to_string(),
                size_bytes: bytes,
                description: format!(
                    "Unused images not attached to any container ({})",
                    reclaimable_raw
                ),
                is_docker: true,
                docker_action: Some("image_prune".to_string()),
            }),
            "Containers" => items.push(GlobalCacheItem {
                id: "docker-stopped-containers".to_string(),
                name: "Docker Stopped Containers".to_string(),
                ecosystem: "Docker".to_string(),
                path: "docker container prune -f".to_string(),
                size_bytes: bytes,
                description: format!("Exited containers ({})", reclaimable_raw),
                is_docker: true,
                docker_action: Some("container_prune".to_string()),
            }),
            _ => {}
        }
    }

    (true, items)
}

pub fn scan_global_caches() -> GlobalCacheScanResult {
    let start = Instant::now();
    let defs = collect_known_caches();

    let mut seen = std::collections::HashSet::new();
    let unique_defs: Vec<CacheDef> = defs
        .into_iter()
        .filter(|d| {
            d.path.is_dir() && seen.insert(d.path.to_string_lossy().to_lowercase())
        })
        .collect();

    let mut items: Vec<GlobalCacheItem> = unique_defs
        .into_par_iter()
        .filter_map(|def| {
            let (size_bytes, _) = calculate_dir_stats(&def.path);
            if size_bytes < 1024 * 1024 {
                return None;
            }
            Some(GlobalCacheItem {
                id: def.id.to_string(),
                name: def.name.to_string(),
                ecosystem: def.ecosystem.to_string(),
                path: def.path.to_string_lossy().to_string(),
                size_bytes,
                description: def.description.to_string(),
                is_docker: false,
                docker_action: None,
            })
        })
        .collect();

    let (docker_available, docker_items) = probe_docker_caches();
    items.extend(docker_items);

    items.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    let total_size_bytes = items.iter().map(|i| i.size_bytes).sum();

    GlobalCacheScanResult {
        items,
        total_size_bytes,
        docker_available,
        elapsed_ms: start.elapsed().as_millis() as u64,
    }
}

pub fn sweep_global_caches(targets: Vec<GlobalCacheSweepTarget>, permanent: bool) -> SweepResult {
    let known: Vec<PathBuf> = collect_known_caches().into_iter().map(|c| c.path).collect();
    let mut deleted_paths = Vec::new();
    let mut failed = Vec::new();
    let mut reclaimed_bytes = 0u64;

    for target in targets {
        if target.is_docker {
            let args: Option<&[&str]> = match target.docker_action.as_deref() {
                Some("builder_prune") => Some(&["builder", "prune", "-af"]),
                Some("image_prune") => Some(&["image", "prune", "-af"]),
                Some("container_prune") => Some(&["container", "prune", "-f"]),
                _ => None,
            };

            let Some(docker_args) = args else {
                failed.push(SweepError {
                    path: target.path,
                    reason: "Nieznana komenda Dockera.".to_string(),
                });
                continue;
            };

            match silent_command("docker").args(docker_args).output() {
                Ok(out) if out.status.success() => {
                    reclaimed_bytes = reclaimed_bytes.saturating_add(target.size_bytes);
                    deleted_paths.push(target.id);
                }
                Ok(out) => {
                    failed.push(SweepError {
                        path: target.path,
                        reason: String::from_utf8_lossy(&out.stderr).to_string(),
                    });
                }
                Err(e) => {
                    failed.push(SweepError {
                        path: target.path,
                        reason: format!("Nie można uruchomić Dockera: {}", e),
                    });
                }
            }
            continue;
        }

        let path = Path::new(&target.path);
        let is_verified_cache = known
            .iter()
            .any(|k| k.to_string_lossy().eq_ignore_ascii_case(&target.path));

        if !is_verified_cache || !path.is_dir() {
            failed.push(SweepError {
                path: target.path,
                reason: "Ścieżka nie jest znanym katalogiem globalnego cache.".to_string(),
            });
            continue;
        }

        let op = if permanent {
            fs::remove_dir_all(path).map_err(|e| e.to_string())
        } else {
            trash::delete(path).map_err(|e| e.to_string())
        };

        match op {
            Ok(_) => {
                reclaimed_bytes = reclaimed_bytes.saturating_add(target.size_bytes);
                deleted_paths.push(target.id);
            }
            Err(reason) => failed.push(SweepError {
                path: target.path,
                reason,
            }),
        }
    }

    SweepResult {
        deleted_paths,
        failed,
        reclaimed_bytes,
    }
}