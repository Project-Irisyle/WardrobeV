//! Locating and running the `rage_bridge` helper (tools/rage_bridge), which uses
//! CodeWalker to read and write GTA V resource files.

use serde::de::DeserializeOwned;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

static RESOURCE_DIR: OnceLock<PathBuf> = OnceLock::new();

/// Called once at startup with Tauri's resource directory (where the bundled bridge lives).
pub fn set_resource_dir(dir: PathBuf) {
    let _ = RESOURCE_DIR.set(dir);
}

const DEV_CANDIDATES: &[&str] = &[
    "tools/rage_bridge/publish/rage_bridge.exe",
    "tools/rage_bridge/bin/Release/net10.0/rage_bridge.exe",
    "tools/rage_bridge/bin/Debug/net10.0/rage_bridge.exe",
];

/// Walk up to the first folder containing a dev build; if several builds exist
/// (publish / Release / Debug), use the most recently built so a stale one never wins.
fn search_upwards(start: &Path) -> Option<PathBuf> {
    let mut cur = Some(start);
    while let Some(dir) = cur {
        let newest = DEV_CANDIDATES
            .iter()
            .map(|rel| dir.join(rel))
            .filter(|c| c.is_file())
            .max_by_key(|c| std::fs::metadata(c).and_then(|m| m.modified()).ok());
        if newest.is_some() {
            return newest;
        }
        cur = dir.parent();
    }
    None
}

pub fn locate() -> Result<PathBuf, String> {
    // In dev builds, prefer the workspace's newest tools/rage_bridge build so a stale copy
    // sitting in target/debug can never shadow fresh C# builds.
    #[cfg(debug_assertions)]
    {
        if let Ok(cwd) = std::env::current_dir() {
            if let Some(found) = search_upwards(&cwd) {
                return Ok(found);
            }
        }
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                if let Some(found) = search_upwards(dir) {
                    return Ok(found);
                }
            }
        }
    }

    // 1. Bundled with the installed app.
    if let Some(res) = RESOURCE_DIR.get() {
        let bundled = res.join("rage_bridge").join("rage_bridge.exe");
        if bundled.is_file() {
            return Ok(bundled);
        }
    }
    // 2. Next to the executable.
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let next_to = dir.join("rage_bridge.exe");
            if next_to.is_file() {
                return Ok(next_to);
            }
            // 3. Development fallback: walk up from target/release to the project root.
            if let Some(found) = search_upwards(dir) {
                return Ok(found);
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        if let Some(found) = search_upwards(&cwd) {
            return Ok(found);
        }
    }
    Err("rage_bridge.exe not found. Build it with `npm run build:bridge`.".to_string())
}

/// Run the bridge with `args` and parse the JSON it prints on stdout.
/// The bridge prints a JSON error object even when it fails, so stdout is parsed
/// regardless of the exit code.
pub fn run<T: DeserializeOwned>(args: &[&str]) -> Result<T, String> {
    let exe = locate()?;
    let mut cmd = Command::new(&exe);
    if let Some(parent) = exe.parent() {
        cmd.current_dir(parent);
    }
    cmd.args(args);

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let output = cmd
        .output()
        .map_err(|e| format!("Failed to run rage_bridge: {}", e))?;
    let stdout = String::from_utf8_lossy(&output.stdout);

    serde_json::from_str::<T>(stdout.trim()).map_err(|e| {
        format!(
            "rage_bridge returned unreadable output ({}). exit: {}, stderr: {}, stdout: {}",
            e,
            output.status,
            String::from_utf8_lossy(&output.stderr).trim(),
            stdout.chars().take(500).collect::<String>()
        )
    })
}
