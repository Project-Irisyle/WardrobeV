//! Global application settings persisted in `%APPDATA%/WardrobeV/settings.json`.

use super::types::ExportFormat;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

fn default_max_dim() -> u32 {
    2048
}

fn default_texture_format() -> String {
    "bc7".to_string()
}

fn default_export_format() -> ExportFormat {
    ExportFormat::FiveMResource
}

fn default_auto_check_updates() -> bool {
    true
}

fn default_track_cache_binaries() -> bool {
    true
}

fn default_source_updates() -> String {
    "ask".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecentProject {
    pub name: String,
    pub path: String,
    pub last_opened: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    #[serde(default)]
    pub gta_path: Option<String>,
    #[serde(default = "default_max_dim")]
    pub default_max_dim: u32,
    #[serde(default = "default_texture_format")]
    pub default_texture_format: String,
    #[serde(default = "default_export_format")]
    pub default_export_format: ExportFormat,
    #[serde(default = "default_track_cache_binaries")]
    pub git_track_cache_binaries: bool,
    #[serde(default = "default_auto_check_updates")]
    pub auto_check_updates: bool,
    /// What to do when a texture's linked source file is saved: "off", "ask" or "on".
    #[serde(default = "default_source_updates")]
    pub source_updates: String,
    #[serde(default)]
    pub recent_projects: Vec<RecentProject>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            gta_path: None,
            default_max_dim: default_max_dim(),
            default_texture_format: default_texture_format(),
            default_export_format: default_export_format(),
            git_track_cache_binaries: default_track_cache_binaries(),
            auto_check_updates: default_auto_check_updates(),
            source_updates: default_source_updates(),
            recent_projects: Vec::new(),
        }
    }
}

pub fn settings_path() -> PathBuf {
    let base = std::env::var("APPDATA")
        .or_else(|_| std::env::var("LOCALAPPDATA"))
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    let dir = base.join("WardrobeV");
    let _ = fs::create_dir_all(&dir);
    dir.join("settings.json")
}

pub fn load() -> AppSettings {
    let path = settings_path();
    fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save(settings: &AppSettings) -> Result<(), String> {
    let path = settings_path();
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json).map_err(|e| format!("Failed to write settings: {}", e))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Failed to save settings: {}", e))
}

pub fn record_recent(name: &str, path: &str) -> AppSettings {
    let mut s = load();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    s.recent_projects.retain(|r| !r.path.eq_ignore_ascii_case(path));
    s.recent_projects.insert(
        0,
        RecentProject {
            name: name.to_string(),
            path: path.to_string(),
            last_opened: now,
        },
    );
    s.recent_projects.truncate(12);
    let _ = save(&s);
    s
}

/// Remove the derived caches in `%LOCALAPPDATA%/WardrobeV`: every file under `cache/` (drawable
/// previews and the base-ped meshes, which are rebuilt from `base_ped/` on the next load) and the
/// optimised copies in `generated/` that no open item uses (`keep`). Returns bytes freed.
pub fn clear_preview_cache(keep: &[String]) -> Result<u64, String> {
    let root = std::env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("WardrobeV");
    let keep: std::collections::HashSet<String> = keep.iter().map(|p| normalize(p)).collect();
    let mut freed = 0u64;
    for (dir, check_keep) in [(root.join("cache"), false), (root.join("generated"), true)] {
        if !dir.exists() {
            continue;
        }
        for entry in walkdir::WalkDir::new(&dir).into_iter().filter_map(|e| e.ok()) {
            if !entry.file_type().is_file() {
                continue;
            }
            if check_keep && keep.contains(&normalize(&entry.path().to_string_lossy())) {
                continue;
            }
            let len = entry.metadata().map(|m| m.len()).unwrap_or(0);
            if fs::remove_file(entry.path()).is_ok() {
                freed += len;
            }
        }
    }
    Ok(freed)
}

fn normalize(path: &str) -> String {
    path.replace('/', "\\").to_ascii_lowercase()
}
