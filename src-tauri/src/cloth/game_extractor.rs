use rpf_archive::crypto::GtaKeys;
use rpf_archive::{RpfArchive, RpfEntryKind, RpfFile};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GameDetectionResult {
    pub found: bool,
    pub game_path: Option<String>,
    pub exe_path: Option<String>,
    pub keys_extracted: bool,
    pub base_ped_extracted: bool,
    pub message: String,
}

pub struct GameExtractor;

impl GameExtractor {
    /// Folder names GTA V uses inside a Steam library.
    const STEAM_FOLDER_NAMES: &'static [&'static str] = &["Grand Theft Auto V", "Grand Theft Auto V Legacy"];

    /// Locations used when the registry and Steam give no answer.
    const FALLBACK_PATHS: &'static [&'static str] = &[
        r"C:\Program Files\Rockstar Games\Grand Theft Auto V",
        r"C:\Program Files (x86)\Steam\steamapps\common\Grand Theft Auto V",
        r"C:\Program Files\Epic Games\GTAV",
    ];

    /// A usable install has GTA5.exe and an x64v.rpf that really is an RPF7 archive
    /// (rejects incomplete / zero-filled copies that registry keys sometimes point at).
    pub fn is_game_dir(p: &Path) -> bool {
        use std::io::Read;
        if !p.join("GTA5.exe").is_file() {
            return false;
        }
        let mut magic = [0u8; 4];
        fs::File::open(p.join("x64v.rpf"))
            .and_then(|mut f| f.read_exact(&mut magic))
            .map(|_| &magic == b"7FPR")
            .unwrap_or(false)
    }

    /// Reads a string value with `reg.exe` (avoids an extra crate; Windows only).
    fn reg_query(key: &str, value: &str) -> Option<String> {
        let mut cmd = std::process::Command::new("reg");
        cmd.args(["query", key, "/v", value]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let out = cmd.output().ok()?;
        if !out.status.success() {
            return None;
        }
        let text = String::from_utf8_lossy(&out.stdout);
        text.lines().find_map(|line| {
            let line = line.trim();
            let rest = line.strip_prefix(value)?.trim_start();
            let rest = rest.strip_prefix("REG_SZ").or_else(|| rest.strip_prefix("REG_EXPAND_SZ"))?;
            let v = rest.trim().trim_matches('"').to_string();
            (!v.is_empty()).then_some(v)
        })
    }

    /// Library folders listed in Steam's libraryfolders.vdf.
    fn steam_libraries() -> Vec<PathBuf> {
        let mut libs = Vec::new();
        let steam = Self::reg_query(r"HKCU\Software\Valve\Steam", "SteamPath")
            .or_else(|| Self::reg_query(r"HKLM\SOFTWARE\WOW6432Node\Valve\Steam", "InstallPath"));
        if let Some(steam) = steam {
            let steam = PathBuf::from(steam.replace('/', "\\"));
            libs.push(steam.clone());
            if let Ok(vdf) = fs::read_to_string(steam.join("steamapps").join("libraryfolders.vdf")) {
                for line in vdf.lines() {
                    let parts: Vec<&str> = line.split('"').collect();
                    // "path"    "D:\SteamLibrary"
                    if parts.len() >= 4 && parts[1] == "path" {
                        libs.push(PathBuf::from(parts[3].replace("\\\\", "\\")));
                    }
                }
            }
        }
        libs
    }

    /// Finds GTA V via the Rockstar/Epic registry keys, then Steam libraries, then common folders.
    pub fn detect_game_directory() -> Option<PathBuf> {
        let mut candidates: Vec<PathBuf> = Vec::new();

        for (key, value) in [
            (r"HKLM\SOFTWARE\WOW6432Node\Rockstar Games\Grand Theft Auto V", "InstallFolder"),
            (r"HKLM\SOFTWARE\WOW6432Node\Rockstar Games\GTAV", "InstallFolderSteam"),
            (r"HKLM\SOFTWARE\WOW6432Node\Rockstar Games\GTAV", "InstallFolderEpic"),
        ] {
            if let Some(v) = Self::reg_query(key, value) {
                let p = PathBuf::from(v);
                // InstallFolderSteam sometimes ends in a trailing "GTAV" folder.
                let parent = p.parent().map(Path::to_path_buf);
                candidates.push(p);
                candidates.extend(parent);
            }
        }

        for lib in Self::steam_libraries() {
            for name in Self::STEAM_FOLDER_NAMES {
                candidates.push(lib.join("steamapps").join("common").join(name));
            }
        }

        candidates.extend(Self::FALLBACK_PATHS.iter().map(PathBuf::from));
        candidates.into_iter().find(|p| Self::is_game_dir(p))
    }

    /// Cache directory for extracted keys and base ped models.
    /// Falls back to the legacy OpenClothStudio cache if base peds were already extracted there.
    pub fn get_cache_dir() -> PathBuf {
        let appdata = std::env::var("LOCALAPPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("."));
        let wv = appdata.join("WardrobeV");
        let legacy = appdata.join("OpenClothStudio");
        if !wv.join("base_ped").exists() && legacy.join("base_ped").exists() {
            return legacy;
        }
        let _ = fs::create_dir_all(&wv);
        wv
    }

    /// Extract or load encryption keys from GTA5.exe
    pub fn get_or_extract_keys(exe_path: &Path) -> Result<GtaKeys, String> {
        let cache_keys_dir = Self::get_cache_dir().join("keys");
        let _ = fs::create_dir_all(&cache_keys_dir);

        // Try loading pre-cached keys first
        if let Ok(keys) = GtaKeys::load_from_path(&cache_keys_dir) {
            return Ok(keys);
        }

        // Extract from GTA5.exe
        if !exe_path.exists() {
            return Err(format!("GTA5.exe not found at {}", exe_path.display()));
        }

        GtaKeys::extract_from_exe(exe_path, Some(&cache_keys_dir))
            .map_err(|e| format!("Failed to extract encryption keys from GTA5.exe: {}", e))
    }

    /// Check if base peds are already extracted to cache
    pub fn is_base_ped_cached() -> bool {
        let ped_dir = Self::get_cache_dir().join("base_ped");
        let male_ready = ped_dir.join("mp_m_freemode_01").join("head_000_r.ydd").exists()
            || ped_dir.join("mp_m_freemode_01.yft").exists();
        let female_ready = ped_dir.join("mp_f_freemode_01").join("head_000_r.ydd").exists()
            || ped_dir.join("mp_f_freemode_01.yft").exists();

        male_ready && female_ready
    }

    /// Fast, targeted extraction of base ped skeletons, drawables, and textures from x64v.rpf -> streamedpeds_mp.rpf
    pub fn extract_base_peds(game_dir: &Path) -> Result<PathBuf, String> {
        let exe_path = game_dir.join("GTA5.exe");
        let x64v_path = game_dir.join("x64v.rpf");

        if !x64v_path.exists() {
            return Err(format!("x64v.rpf not found in game directory: {}", game_dir.display()));
        }

        // 1. Get or extract keys
        let keys = Self::get_or_extract_keys(&exe_path)?;

        let ped_dest_dir = Self::get_cache_dir().join("base_ped");
        let male_dir = ped_dest_dir.join("mp_m_freemode_01");
        let female_dir = ped_dest_dir.join("mp_f_freemode_01");
        fs::create_dir_all(&male_dir).map_err(|e| e.to_string())?;
        fs::create_dir_all(&female_dir).map_err(|e| e.to_string())?;

        // 2. Open x64v.rpf
        let rpf = RpfFile::open(&x64v_path, Some(&keys))
            .map_err(|e| format!("Failed to open x64v.rpf: {}", e))?;

        // 3. Extract streamedpeds_mp.rpf archive directly
        let streamed_data = rpf
            .extract_by_name("streamedpeds_mp.rpf", Some(&keys))
            .map_err(|e| format!("Failed to extract streamedpeds_mp.rpf from x64v.rpf: {}", e))?;

        // 4. Parse streamedpeds_mp.rpf archive
        let streamed_rpf = RpfArchive::parse(&streamed_data, "streamedpeds_mp.rpf", Some(&keys))
            .map_err(|e| format!("Failed to parse streamedpeds_mp.rpf: {}", e))?;

        let mut extracted_count = 0;

        // 5. Extract top-level base models and metadata (.yft, .ymt)
        for entry in &streamed_rpf.entries {
            let name_lower = entry.name_lower.as_str();
            if name_lower == "mp_m_freemode_01.yft"
                || name_lower == "mp_m_freemode_01.ymt"
                || name_lower == "mp_f_freemode_01.yft"
                || name_lower == "mp_f_freemode_01.ymt"
            {
                if let Ok(file_bytes) = streamed_rpf.extract_entry(&streamed_data, entry, Some(&keys)) {
                    let dest = ped_dest_dir.join(&entry.name);
                    if fs::write(&dest, file_bytes).is_ok() {
                        extracted_count += 1;
                    }
                }
            }

            // 6. Extract directory contents: base body parts per Plebmasters Forge specifications
            if name_lower == "mp_m_freemode_01" || name_lower == "mp_f_freemode_01" {
                let target_sub = if name_lower == "mp_m_freemode_01" {
                    &male_dir
                } else {
                    &female_dir
                };

                if let RpfEntryKind::Directory { entries_index, entries_count } = entry.kind {
                    for i in 0..entries_count {
                        let child = &streamed_rpf.entries[(entries_index + i) as usize];
                        let child_name = child.name_lower.as_str();

                        // Base anatomical meshes and textures per Plebmasters Forge:
                        // head_000 (head/face), uppr_000 (torso/arms), lowr_000 (legs/pelvis), feet_000 (feet), hair_000 (hair)
                        // plus matching diffuse textures (*_diff_000_*)
                        let is_base_part = child_name.starts_with("head_000")
                            || child_name.starts_with("head_diff_000")
                            || child_name.starts_with("uppr_015")
                            || child_name.starts_with("uppr_diff_015")
                            || child_name.starts_with("uppr_000")
                            || child_name.starts_with("uppr_diff_000")
                            || child_name.starts_with("lowr_015")
                            || child_name.starts_with("lowr_diff_015")
                            || child_name.starts_with("lowr_000")
                            || child_name.starts_with("lowr_diff_000")
                            || child_name.starts_with("feet_000")
                            || child_name.starts_with("feet_diff_000")
                            || child_name.starts_with("hair_000")
                            || child_name.starts_with("hair_diff_000");

                        if is_base_part {
                            if let Ok(data) = streamed_rpf.extract_entry(&streamed_data, child, Some(&keys)) {
                                let dest = target_sub.join(&child.name);
                                if fs::write(&dest, data).is_ok() {
                                    extracted_count += 1;
                                }
                            }
                        }
                    }
                }
            }
        }

        if extracted_count == 0 {
            return Err("Failed to extract base ped drawables from streamedpeds_mp.rpf.".to_string());
        }

        // Save manifest
        let manifest_content = format!(
            r#"{{"extracted_count": {}, "male_path": "mp_m_freemode_01", "female_path": "mp_f_freemode_01"}}"#,
            extracted_count
        );
        let _ = fs::write(ped_dest_dir.join("extraction_manifest.json"), manifest_content);

        Ok(ped_dest_dir)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore]
    fn test_extract_base_peds() {
        let Some(game_dir) = GameExtractor::detect_game_directory() else {
            eprintln!("GTA V not found; skipping");
            return;
        };
        let dest = GameExtractor::extract_base_peds(&game_dir).unwrap();
        println!("Base peds successfully extracted to: {}", dest.display());

        let male_dir = dest.join("mp_m_freemode_01");
        let female_dir = dest.join("mp_f_freemode_01");

        assert!(dest.join("mp_m_freemode_01.yft").exists(), "Male yft missing");
        assert!(dest.join("mp_m_freemode_01.ymt").exists(), "Male ymt missing");
        assert!(dest.join("mp_f_freemode_01.yft").exists(), "Female yft missing");
        assert!(dest.join("mp_f_freemode_01.ymt").exists(), "Female ymt missing");

        assert!(male_dir.join("head_000_r.ydd").exists(), "Male head missing");
        assert!(male_dir.join("uppr_000_r.ydd").exists(), "Male uppr missing");
        assert!(male_dir.join("lowr_000_r.ydd").exists(), "Male lowr missing");
        assert!(male_dir.join("feet_000_u.ydd").exists(), "Male feet missing");

        assert!(female_dir.join("head_000_r.ydd").exists(), "Female head missing");
        assert!(female_dir.join("uppr_000_r.ydd").exists(), "Female uppr missing");
        assert!(female_dir.join("lowr_000_r.ydd").exists(), "Female lowr missing");
        assert!(female_dir.join("feet_000_r.ydd").exists(), "Female feet missing");

        assert!(GameExtractor::is_base_ped_cached());
    }
}
