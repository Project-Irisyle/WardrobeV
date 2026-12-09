//! Auto-updater backed by GitHub Releases (`/releases/latest` tag).
//!
//! Queries `https://api.github.com/repos/Project-Irisyle/WardrobeV/releases/latest`,
//! compares the latest release tag against the compiled `CARGO_PKG_VERSION`, and can
//! download & launch the Windows NSIS/MSI installer automatically.

use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const GITHUB_REPO: &str = "Project-Irisyle/WardrobeV";
pub const LATEST_RELEASE_API: &str =
    "https://api.github.com/repos/Project-Irisyle/WardrobeV/releases/latest";
pub const RELEASES_PAGE_URL: &str = "https://github.com/Project-Irisyle/WardrobeV/releases/latest";
pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub tag_name: String,
    pub update_available: bool,
    pub release_name: String,
    pub release_notes: String,
    pub release_url: String,
    pub published_at: Option<String>,
    pub asset_name: Option<String>,
    pub asset_url: Option<String>,
    pub asset_size: Option<u64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitHubAsset {
    pub name: String,
    pub browser_download_url: String,
    pub size: u64,
}

#[derive(Debug, Deserialize)]
struct GitHubRelease {
    tag_name: String,
    name: Option<String>,
    body: Option<String>,
    html_url: String,
    published_at: Option<String>,
    #[serde(default)]
    assets: Vec<GitHubAsset>,
}

/// Parse a semver-ish tag (`v0.2.1`, `0.2.1-beta.1`, `1.0`) into `((major, minor, patch), is_prerelease)`.
fn parse_version(raw: &str) -> Option<((u64, u64, u64), bool)> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let (core, pre) = match trimmed.split_once('-') {
        Some((c, p)) => (c, !p.is_empty()),
        None => (trimmed, false),
    };
    let core = core.split('+').next().unwrap_or(core);
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some(((major, minor, patch), pre))
}

/// Returns `true` if `latest` is strictly newer than `current`.
pub fn is_newer_version(current: &str, latest: &str) -> bool {
    match (parse_version(current), parse_version(latest)) {
        (Some((cur_v, cur_pre)), Some((lat_v, lat_pre))) => {
            if lat_v != cur_v {
                lat_v > cur_v
            } else {
                // Same numeric version: stable release is newer than a prerelease.
                cur_pre && !lat_pre
            }
        }
        _ => false,
    }
}

/// Pick the best Windows installer asset attached to a GitHub Release.
/// Priority: NSIS `.exe` installer > `.msi` installer > Windows `.zip` archive.
pub fn select_windows_asset(assets: &[GitHubAsset]) -> Option<&GitHubAsset> {
    let is_skip = |name: &str| {
        let lower = name.to_ascii_lowercase();
        lower.ends_with(".sig")
            || lower.ends_with(".json")
            || lower.ends_with(".dmg")
            || lower.ends_with(".appimage")
            || lower.ends_with(".deb")
            || lower.ends_with(".rpm")
            || lower.ends_with(".tar.gz")
    };

    // 1. Prefer NSIS setup .exe
    if let Some(a) = assets.iter().find(|a| {
        let l = a.name.to_ascii_lowercase();
        !is_skip(&l) && l.ends_with(".exe") && (l.contains("setup") || l.contains("x64") || l.contains("win"))
    }) {
        return Some(a);
    }
    // 2. Any .exe
    if let Some(a) = assets
        .iter()
        .find(|a| !is_skip(&a.name) && a.name.to_ascii_lowercase().ends_with(".exe"))
    {
        return Some(a);
    }
    // 3. .msi installer
    if let Some(a) = assets
        .iter()
        .find(|a| !is_skip(&a.name) && a.name.to_ascii_lowercase().ends_with(".msi"))
    {
        return Some(a);
    }
    // 4. .zip fallback
    assets
        .iter()
        .find(|a| !is_skip(&a.name) && a.name.to_ascii_lowercase().ends_with(".zip"))
}

/// Restrict download URLs to official GitHub release hosts for WardrobeV.
pub fn validate_download_url(url: &str) -> Result<(), String> {
    let allowed = url.starts_with(&format!("https://github.com/{}/releases/", GITHUB_REPO))
        || url.starts_with("https://objects.githubusercontent.com/")
        || url.starts_with("https://release-assets.githubusercontent.com/");
    if allowed {
        Ok(())
    } else {
        Err(format!("Refusing to download update from untrusted URL: {}", url))
    }
}

fn http_agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout_read(Duration::from_secs(30))
        .user_agent(&format!("WardrobeV/{}", CURRENT_VERSION))
        .build()
}

/// Query GitHub Releases `/latest` and compare against the running version.
pub fn check_for_updates() -> Result<UpdateCheckResult, String> {
    let agent = http_agent();
    let resp = agent
        .get(LATEST_RELEASE_API)
        .set("Accept", "application/vnd.github+json")
        .set("X-GitHub-Api-Version", "2022-11-28")
        .call();

    let release: GitHubRelease = match resp {
        Ok(r) => r
            .into_json()
            .map_err(|e| format!("Failed to parse GitHub release response: {}", e))?,
        Err(ureq::Error::Status(404, _)) => {
            // No published releases on GitHub yet — treat as up-to-date.
            return Ok(UpdateCheckResult {
                current_version: CURRENT_VERSION.to_string(),
                latest_version: CURRENT_VERSION.to_string(),
                tag_name: format!("v{}", CURRENT_VERSION),
                update_available: false,
                release_name: "No releases published yet".to_string(),
                release_notes: String::new(),
                release_url: RELEASES_PAGE_URL.to_string(),
                published_at: None,
                asset_name: None,
                asset_url: None,
                asset_size: None,
            });
        }
        Err(ureq::Error::Status(code, r)) => {
            let msg = r.into_string().unwrap_or_default();
            return Err(format!("GitHub API returned HTTP {} ({})", code, msg.trim()));
        }
        Err(e) => {
            return Err(format!("Could not reach GitHub Releases: {}", e));
        }
    };

    let latest_clean = release
        .tag_name
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();
    let update_available = is_newer_version(CURRENT_VERSION, &release.tag_name);
    let asset = select_windows_asset(&release.assets);

    Ok(UpdateCheckResult {
        current_version: CURRENT_VERSION.to_string(),
        latest_version: latest_clean,
        tag_name: release.tag_name,
        update_available,
        release_name: release
            .name
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "WardrobeV Update".to_string()),
        release_notes: release.body.unwrap_or_default(),
        release_url: release.html_url,
        published_at: release.published_at,
        asset_name: asset.map(|a| a.name.clone()),
        asset_url: asset.map(|a| a.browser_download_url.clone()),
        asset_size: asset.map(|a| a.size),
    })
}

/// Download a release asset to `%TEMP%/WardrobeV-Update/` and launch it.
/// Returns `(downloaded_path, should_exit_app)`.
pub fn download_and_launch_installer(
    asset_url: &str,
    asset_name: &str,
) -> Result<(PathBuf, bool), String> {
    validate_download_url(asset_url)?;

    let safe_name: String = Path::new(asset_name)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("WardrobeV-Update.exe")
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();

    let update_dir = std::env::temp_dir().join("WardrobeV-Update");
    fs::create_dir_all(&update_dir)
        .map_err(|e| format!("Failed to create temp update folder: {}", e))?;
    let dest = update_dir.join(&safe_name);

    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(300))
        .user_agent(&format!("WardrobeV/{}", CURRENT_VERSION))
        .build();

    let resp = agent
        .get(asset_url)
        .call()
        .map_err(|e| format!("Failed to download update: {}", e))?;

    let mut reader = resp.into_reader();
    let mut file = fs::File::create(&dest)
        .map_err(|e| format!("Failed to create installer file {}: {}", dest.display(), e))?;
    io::copy(&mut reader, &mut file)
        .map_err(|e| format!("Download interrupted: {}", e))?;
    drop(file);

    let lower = safe_name.to_ascii_lowercase();
    #[cfg(windows)]
    {
        if lower.ends_with(".exe") {
            std::process::Command::new(&dest)
                .spawn()
                .map_err(|e| format!("Failed to launch installer: {}", e))?;
            return Ok((dest, true));
        } else if lower.ends_with(".msi") {
            std::process::Command::new("msiexec")
                .args(["/i", &dest.to_string_lossy()])
                .spawn()
                .map_err(|e| format!("Failed to launch MSI installer: {}", e))?;
            return Ok((dest, true));
        } else {
            let _ = std::process::Command::new("explorer")
                .args(["/select,", &dest.to_string_lossy()])
                .spawn();
            return Ok((dest, false));
        }
    }
    #[cfg(not(windows))]
    {
        let _ = lower;
        Ok((dest, false))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_semver_versions_correctly() {
        assert!(is_newer_version("0.1.0", "v0.2.0"));
        assert!(is_newer_version("0.1.0", "0.1.1"));
        assert!(is_newer_version("0.1.0", "v1.0.0"));
        assert!(is_newer_version("0.2.0-beta.1", "v0.2.0"));
        assert!(!is_newer_version("0.2.0", "v0.2.0"));
        assert!(!is_newer_version("0.2.0", "v0.1.9"));
        assert!(!is_newer_version("0.2.0", "v0.2.0-rc.1"));
    }

    #[test]
    fn selects_best_windows_installer_asset() {
        let assets = vec![
            GitHubAsset {
                name: "WardrobeV_0.2.0_x64.dmg".into(),
                browser_download_url: "https://github.com/Project-Irisyle/WardrobeV/releases/download/v0.2.0/WardrobeV_0.2.0_x64.dmg".into(),
                size: 100,
            },
            GitHubAsset {
                name: "WardrobeV_0.2.0_x64_en-US.msi".into(),
                browser_download_url: "https://github.com/Project-Irisyle/WardrobeV/releases/download/v0.2.0/WardrobeV_0.2.0_x64_en-US.msi".into(),
                size: 200,
            },
            GitHubAsset {
                name: "WardrobeV_0.2.0_x64-setup.exe".into(),
                browser_download_url: "https://github.com/Project-Irisyle/WardrobeV/releases/download/v0.2.0/WardrobeV_0.2.0_x64-setup.exe".into(),
                size: 300,
            },
        ];
        let picked = select_windows_asset(&assets).unwrap();
        assert_eq!(picked.name, "WardrobeV_0.2.0_x64-setup.exe");
    }

    #[test]
    fn validates_github_download_urls() {
        assert!(validate_download_url(
            "https://github.com/Project-Irisyle/WardrobeV/releases/download/v0.2.0/WardrobeV_0.2.0_x64-setup.exe"
        )
        .is_ok());
        assert!(validate_download_url("https://objects.githubusercontent.com/abc/installer.exe").is_ok());
        assert!(validate_download_url("https://evil.example.com/malware.exe").is_err());
    }
}
