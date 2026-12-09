use super::bridge;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::Read;
use std::path::Path;

const BUDGET_BYTES: u64 = 16 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TextureInfo {
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub mip_levels: u32,
    pub format: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TextureBudgetReport {
    pub file_path: String,
    pub filename: String,
    pub current_size_bytes: u64,
    pub current_size_mb: f64,
    pub exceeds_budget: bool,
    pub textures: Vec<TextureInfo>,
    pub recommended_action: String,
}

#[derive(Deserialize)]
struct YtdInspectResponse {
    status: String,
    error: Option<String>,
    textures: Vec<TextureInfo>,
}

pub struct TextureOptimizer;

impl TextureOptimizer {
    /// Reads the header of a loose `.dds` file.
    pub fn inspect_dds(path: &Path) -> Option<TextureInfo> {
        let mut file = File::open(path).ok()?;
        let mut buf = [0u8; 128];
        file.read_exact(&mut buf).ok()?;
        if &buf[0..4] != b"DDS " {
            return None;
        }
        let u32_at = |o: usize| u32::from_le_bytes(buf[o..o + 4].try_into().unwrap());
        // DDS_HEADER starts at 4: height @+8, width @+12, mipMapCount @+24, pixel format fourCC @+80.
        let format = match &buf[84..88] {
            b"DXT1" => "DXT1 (BC1)",
            b"DXT3" => "DXT3 (BC2)",
            b"DXT5" => "DXT5 (BC3)",
            b"ATI1" | b"BC4U" => "BC4",
            b"ATI2" | b"BC5U" => "BC5",
            b"DX10" => "DX10 (see extended header)",
            _ => "Uncompressed",
        };
        Some(TextureInfo {
            name: path.file_stem()?.to_string_lossy().to_string(),
            width: u32_at(16),
            height: u32_at(12),
            mip_levels: u32_at(28).max(1),
            format: format.to_string(),
        })
    }

    /// Lists the textures inside a `.ytd` (a compressed RAGE resource) via rage_bridge.
    pub fn inspect_ytd(path: &Path) -> Result<Vec<TextureInfo>, String> {
        let p = path.to_string_lossy().to_string();
        let resp: YtdInspectResponse = bridge::run(&["inspect-ytd", &p])?;
        if resp.status != "ok" {
            return Err(resp.error.unwrap_or_else(|| "Could not read texture dictionary".to_string()));
        }
        Ok(resp.textures)
    }

    pub fn analyze_budget(path: &Path) -> Result<TextureBudgetReport, String> {
        Self::budget_report(path, None)
    }

    /// Budget report for one file. `inspected` is the bridge's texture list for a `.ytd`
    /// when the caller already has it (batch analysis); otherwise the bridge is asked.
    pub fn budget_report(
        path: &Path,
        inspected: Option<Result<Vec<TextureInfo>, String>>,
    ) -> Result<TextureBudgetReport, String> {
        let filename = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default()
            .to_string();
        let size_bytes = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
        let exceeds_budget = size_bytes > BUDGET_BYTES;

        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        let textures = match ext.as_str() {
            "ytd" => match inspected {
                Some(r) => r?,
                None => Self::inspect_ytd(path)?,
            },
            "dds" => Self::inspect_dds(path).into_iter().collect(),
            _ => Vec::new(),
        };

        Ok(TextureBudgetReport {
            file_path: path.to_string_lossy().to_string(),
            filename,
            current_size_bytes: size_bytes,
            current_size_mb: ((size_bytes as f64 / 1_048_576.0) * 10.0).round() / 10.0,
            exceeds_budget,
            recommended_action: Self::recommend(exceeds_budget, &textures),
            textures,
        })
    }

    fn recommend(exceeds_budget: bool, textures: &[TextureInfo]) -> String {
        let largest = textures.iter().max_by_key(|t| t.width as u64 * t.height as u64);
        let missing_mips: Vec<&str> = textures
            .iter()
            .filter(|t| t.mip_levels <= 1 && t.width > 4 && t.height > 4)
            .map(|t| t.name.as_str())
            .collect();

        if exceeds_budget {
            return match largest {
                Some(t) if t.width >= 4096 || t.height >= 4096 => format!(
                    "Largest texture '{}' is {}x{}. Downscale to {}x{} (about 75% less memory) to clear the FiveM 16MB warning.",
                    t.name, t.width, t.height, t.width / 2, t.height / 2
                ),
                _ => "Over the 16MB streaming budget. Recompress with DXT5/BC7 and generate mipmaps.".to_string(),
            };
        }
        if !missing_mips.is_empty() {
            return format!(
                "No mipmaps on: {}. Generate mipmaps to stop texture shimmering in-game.",
                missing_mips.join(", ")
            );
        }
        if textures.is_empty() {
            return "Size is within the streaming budget.".to_string();
        }
        "Size, resolution and mipmaps are within FiveM streaming guidelines.".to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_dds_header() {
        let mut buf = vec![0u8; 128];
        buf[0..4].copy_from_slice(b"DDS ");
        buf[12..16].copy_from_slice(&512u32.to_le_bytes()); // height
        buf[16..20].copy_from_slice(&1024u32.to_le_bytes()); // width
        buf[28..32].copy_from_slice(&10u32.to_le_bytes()); // mips
        buf[84..88].copy_from_slice(b"DXT5");
        let path = std::env::temp_dir().join(format!("ocs_test_{}.dds", std::process::id()));
        std::fs::write(&path, &buf).unwrap();
        let info = TextureOptimizer::inspect_dds(&path).unwrap();
        let _ = std::fs::remove_file(&path);
        assert_eq!((info.width, info.height, info.mip_levels), (1024, 512, 10));
        assert_eq!(info.format, "DXT5 (BC3)");
    }
}
