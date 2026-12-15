use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub enum ArtifactKind {
    Directory,
    File,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub enum TechCategory {
    Node,
    Python,
    Rust,
    Java,
    DotNet,
    Cpp,
    Php,
    Dart,
    Elixir,
    Infra,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub enum SafetyStatus {
    Safe,
    Moderate,
    Active,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactItem {
    pub id: String,
    pub name: String,
    pub project_name: String,
    pub project_root: String,
    pub path: String,
    pub kind: ArtifactKind,
    pub category: TechCategory,
    pub size_bytes: u64,
    pub file_count: u64,
    pub days_since_activity: u64,
    pub safety: SafetyStatus,
    pub rebuild_hint: String,
    pub is_duplicate_copy: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskInfo {
    pub mount_point: String,
    pub name: String,
    pub total_bytes: u64,
    pub available_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanOptions {
    pub root_path: String,
    pub min_size_mb: u64,
    pub stale_days_threshold: u64,
    pub include_junk_files: bool,
    pub excluded_paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub scanned_dirs: usize,
    pub found_count: usize,
    pub current_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub items: Vec<ArtifactItem>,
    pub total_size_bytes: u64,
    pub elapsed_ms: u64,
    pub disk_info: Option<DiskInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeekFileEntry {
    pub path: String,
    pub name: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalCacheItem {
    pub id: String,
    pub name: String,
    pub ecosystem: String,
    pub path: String,
    pub size_bytes: u64,
    pub description: String,
    pub is_docker: bool,
    pub docker_action: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalCacheScanResult {
    pub items: Vec<GlobalCacheItem>,
    pub total_size_bytes: u64,
    pub docker_available: bool,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalCacheSweepTarget {
    pub id: String,
    pub path: String,
    pub size_bytes: u64,
    pub is_docker: bool,
    pub docker_action: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SweepTarget {
    pub path: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SweepProgress {
    pub current: usize,
    pub total: usize,
    pub current_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SweepError {
    pub path: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SweepResult {
    pub deleted_paths: Vec<String>,
    pub failed: Vec<SweepError>,
    pub reclaimed_bytes: u64,
}