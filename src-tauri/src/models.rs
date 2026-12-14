use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub enum TechCategory {
    Node,
    Python,
    Rust,
    Java,
    DotNet,
    Cpp,
    Php,
    Dart,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub enum SafetyStatus {
    Safe,     // nietknięty >= próg dni (np. 30 dni)
    Moderate, // 8 - 29 dni
    Active,   // edytowany w ostatnich 7 dniach
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactItem {
    pub id: String,
    pub name: String,
    pub project_name: String,
    pub path: String,
    pub category: TechCategory,
    pub size_bytes: u64,
    pub file_count: u64,
    pub days_since_activity: u64,
    pub safety: SafetyStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanOptions {
    pub root_path: String,
    pub min_size_mb: u64,
    pub stale_days_threshold: u64,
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