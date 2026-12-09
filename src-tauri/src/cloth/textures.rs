//! Texture operations backed by rage_bridge: optimise (downscale + mipmaps), convert,
//! inspect, and decode to PNG for previews.
//! Generated files go to the project's Cache/drawables folder (or %LOCALAPPDATA%/WardrobeV/generated
//! when no project folder is known); originals are never touched.

use super::bridge;
use super::optimizer::TextureInfo;
use super::types::*;
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

/// Largest texture edge we accept without a finding (and the default optimise target).
pub const MAX_RECOMMENDED_DIM: u32 = 2048;

#[derive(Debug, Clone, Deserialize)]
struct InspectResponse {
    status: String,
    error: Option<String>,
    #[serde(default)]
    textures: Vec<TextureInfo>,
}

#[derive(Debug, Clone, Deserialize)]
struct OpResponse {
    status: String,
    error: Option<String>,
    output_path: String,
    #[serde(default)]
    textures: Vec<TextureInfo>,
    data_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GeneratedTexture {
    pub path: String,
    pub size_bytes: u64,
    pub textures: Vec<TextureInfo>,
}

pub fn generated_dir() -> PathBuf {
    let base = std::env::var("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(|_| std::env::temp_dir());
    let dir = base.join("WardrobeV").join("generated");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn unique_name_in(dir: &Path, stem: &str, suffix: &str, ext: &str) -> PathBuf {
    let _ = fs::create_dir_all(dir);
    let safe: String = stem.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' }).collect();
    let base = if suffix.is_empty() { safe } else { format!("{}_{}", safe, suffix) };
    let candidate = dir.join(format!("{}.{}", base, ext));
    if !candidate.exists() {
        return candidate;
    }
    for n in 2..1000 {
        let next = dir.join(format!("{}_{}.{}", base, n, ext));
        if !next.exists() {
            return next;
        }
    }
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    dir.join(format!("{}_{:x}.{}", base, nanos, ext))
}

fn unique_name(stem: &str, ext: &str) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let safe: String = stem.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' { c } else { '_' }).collect();
    generated_dir().join(format!("{}_{:x}.{}", safe, nanos, ext))
}

fn op(args: &[&str]) -> Result<OpResponse, String> {
    let resp: OpResponse = bridge::run(args)?;
    if resp.status != "ok" {
        return Err(resp.error.unwrap_or_else(|| "Texture operation failed".to_string()));
    }
    Ok(resp)
}

fn generated(resp: OpResponse) -> Result<GeneratedTexture, String> {
    let size = fs::metadata(&resp.output_path).map_err(|e| e.to_string())?.len();
    Ok(GeneratedTexture { path: resp.output_path, size_bytes: size, textures: resp.textures })
}

/// Shrink textures above `max_dim`, convert to `format` (defaults to "bc7"), and rebuild all mipmaps into a new .ytd.
/// When `cache_dir` is provided (e.g. `<Project Folder>/Cache/drawables`), writes a
/// human-readable filename there instead of AppData.
pub fn optimise(path: &str, max_dim: u32, format: &str, cache_dir: Option<&Path>) -> Result<GeneratedTexture, String> {
    let stem = Path::new(path).file_stem().and_then(|s| s.to_str()).unwrap_or("texture");
    let out = match cache_dir {
        Some(dir) => unique_name_in(dir, stem, "opt", "ytd"),
        None => unique_name(stem, "ytd"),
    };
    let out_s = out.to_string_lossy().to_string();
    generated(op(&["optimize-ytd", path, &out_s, &max_dim.to_string(), format])?)
}

/// Convert all textures in a `.ytd` to a target GTA V pixel format (bc7, bc3/dxt5, bc2/dxt3,
/// bc1/dxt1, bc4/ati1, bc5/ati2, rgba, bgra) without downscaling.
pub fn convert_format(path: &str, format: &str, cache_dir: Option<&Path>) -> Result<GeneratedTexture, String> {
    let stem = Path::new(path).file_stem().and_then(|s| s.to_str()).unwrap_or("texture");
    let suffix = format.to_ascii_lowercase();
    let out = match cache_dir {
        Some(dir) => unique_name_in(dir, stem, &suffix, "ytd"),
        None => unique_name(&format!("{}_{}", stem, suffix), "ytd"),
    };
    let out_s = out.to_string_lossy().to_string();
    generated(op(&["convert-ytd", path, &out_s, format])?)
}

/// Decode the diffuse texture of a .ytd (or read an image file, including TGA) as a data URL.
pub fn to_data_url(path: &str) -> Result<String, String> {
    let lower = path.to_ascii_lowercase();
    if lower.ends_with(".ytd") || lower.ends_with(".tga") {
        let out = unique_name("preview", "png");
        let out_s = out.to_string_lossy().to_string();
        let cmd = if lower.ends_with(".ytd") { "ytd-to-png" } else { "image-to-png" };
        let resp = op(&[cmd, path, &out_s]);
        let _ = fs::remove_file(&out);
        return resp?.data_url.ok_or_else(|| "No image data".to_string());
    }
    let mime = if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".bmp") {
        "image/bmp"
    } else {
        return Err(format!("Unsupported image type: {}", path));
    };
    let bytes = fs::read(path).map_err(|e| format!("{}: {}", path, e))?;
    Ok(format!("data:{};base64,{}", mime, base64::engine::general_purpose::STANDARD.encode(bytes)))
}

/// Image files that can be imported as textures (converted to a .ytd).
pub const IMAGE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "dds", "tga", "bmp"];

/// Build a single-texture .ytd from a PNG / JPG / DDS / TGA / BMP. The image is fitted to
/// power-of-two sizes of at most `max_dim` and encoded as `format` with mipmaps; a DDS that
/// is already game-ready is kept as it is. Writes `<stem>.ytd` into `cache_dir` when given.
///
/// BC7, BC3 and BC1 are compressed here (fast_dds); the bridge then only packs the DDS.
/// Other formats, and anything the fast path cannot read, go through the bridge's encoder.
pub fn import_image(path: &str, max_dim: u32, format: &str, cache_dir: Option<&Path>) -> Result<GeneratedTexture, String> {
    let stem = Path::new(path).file_stem().and_then(|s| s.to_str()).unwrap_or("texture");
    let out = match cache_dir {
        Some(dir) => unique_name_in(dir, stem, "", "ytd"),
        None => unique_name(stem, "ytd"),
    };
    let out_s = out.to_string_lossy().to_string();
    let max_s = max_dim.to_string();
    let bridge = |input: &str| -> Result<GeneratedTexture, String> {
        generated(op(&["image-to-ytd", input, &out_s, stem, format, &max_s])?)
    };
    let Some(fast) = super::fast_dds::Format::from_hint(format) else {
        return bridge(path);
    };

    let is_dds = path.to_ascii_lowercase().ends_with(".dds");
    let img = if is_dds {
        // A game-ready DDS is packed as it is; any other is decoded by the bridge first.
        let bytes = fs::read(path).map_err(|e| format!("{}: {}", path, e))?;
        match super::fast_dds::dds_info(&bytes) {
            Some((w, h, mips)) if w.is_power_of_two() && h.is_power_of_two() && mips > 1 && w.max(h) <= max_dim => {
                return bridge(path);
            }
            _ => {}
        }
        let png = unique_name(stem, "png");
        let png_s = png.to_string_lossy().to_string();
        let decoded = op(&["image-to-png", path, &png_s]).and_then(|_| decode_image(&png_s));
        let _ = fs::remove_file(&png);
        match decoded {
            Ok(img) => img,
            Err(_) => return bridge(path),
        }
    } else {
        match decode_image(path) {
            Ok(img) => img,
            Err(_) => return bridge(path),
        }
    };

    let dds = super::fast_dds::encode_dds(&img, max_dim, fast)?;
    let tmp = unique_name(stem, "dds");
    fs::write(&tmp, dds).map_err(|e| e.to_string())?;
    let result = bridge(&tmp.to_string_lossy());
    let _ = fs::remove_file(&tmp);
    result
}

fn decode_image(path: &str) -> Result<super::layered_image::Image, String> {
    let img = image::open(path).map_err(|e| format!("{}: {}", path, e))?.to_rgba8();
    Ok(super::layered_image::Image { width: img.width(), height: img.height(), rgba: img.into_raw() })
}

/// Bake a PSD / PDN live source into a new .ytd. With an existing `.ytd` to replace, its
/// texture name, compression family, size limit and secondary maps (normal, specular...)
/// are kept; otherwise a new diffuse dictionary is built.
pub fn bake_layered_image(
    source: &str,
    original_ytd: Option<&str>,
    format: &str,
    cache_dir: Option<&Path>,
) -> Result<GeneratedTexture, String> {
    let img = super::layered_image::decode_file(Path::new(source))?;
    let png = super::layered_image::encode_png(&img)?;
    let png_path = unique_name("live", "png");
    fs::write(&png_path, png).map_err(|e| e.to_string())?;

    let base = original_ytd.unwrap_or(source);
    let stem = Path::new(base).file_stem().and_then(|s| s.to_str()).unwrap_or("texture");
    let out = match cache_dir {
        Some(dir) => unique_name_in(dir, stem, "live", "ytd"),
        None => unique_name(&format!("{}_live", stem), "ytd"),
    };
    let (png_s, out_s) = (png_path.to_string_lossy().to_string(), out.to_string_lossy().to_string());
    let result = match original_ytd.filter(|p| p.to_ascii_lowercase().ends_with(".ytd") && Path::new(p).is_file()) {
        Some(ytd) => op(&["replace-ytd-texture", ytd, &png_s, &out_s, "0", format]),
        None => op(&["image-to-ytd", &png_s, &out_s, "diffuse", format, &MAX_RECOMMENDED_DIM.to_string()]),
    };
    let _ = fs::remove_file(&png_path);
    generated(result?)
}

pub fn inspect(path: &str) -> Result<Vec<TextureInfo>, String> {
    let mut all = inspect_many(&[path.to_string()])?;
    all.pop().unwrap_or_else(|| Err("No result".to_string()))
}

/// One bridge process per chunk of paths (keeps command lines under Windows' limit).
pub fn inspect_many(paths: &[String]) -> Result<Vec<Result<Vec<TextureInfo>, String>>, String> {
    let mut out = Vec::with_capacity(paths.len());
    for chunk in paths.chunks(60) {
        let mut args: Vec<&str> = vec!["inspect-ytds"];
        args.extend(chunk.iter().map(String::as_str));
        let results: Vec<InspectResponse> = bridge::run(&args)?;
        out.extend(results.into_iter().map(|r| {
            if r.status == "ok" {
                Ok(r.textures)
            } else {
                Err(r.error.unwrap_or_else(|| "unreadable".to_string()))
            }
        }));
    }
    Ok(out)
}

/// Add mipmap / resolution / readability findings to every texture. Best effort:
/// if the bridge is unavailable the items are returned unchanged.
pub fn annotate(items: &mut [ClothItem]) -> Result<(), String> {
    let paths: Vec<String> = items
        .iter()
        .flat_map(|i| i.textures.iter().map(|t| t.file.path.clone()))
        .collect();
    if paths.is_empty() {
        return Ok(());
    }
    let results = inspect_many(&paths)?;
    let mut by_path = std::collections::HashMap::new();
    for (p, r) in paths.into_iter().zip(results) {
        by_path.insert(p, r);
    }

    for item in items.iter_mut() {
        item.findings.retain(|f| {
            !matches!(
                f.code,
                FindingCode::TextureNoMipmaps | FindingCode::TextureTooLarge | FindingCode::TextureUnreadable
            )
        });
        for tex in &item.textures {
            match by_path.get(&tex.file.path) {
                Some(Ok(infos)) => {
                    let no_mips: Vec<&str> = infos
                        .iter()
                        .filter(|t| t.mip_levels <= 1 && t.width > 4 && t.height > 4)
                        .map(|t| t.name.as_str())
                        .collect();
                    if !no_mips.is_empty() {
                        item.findings.push(Finding::on(
                            FindingCode::TextureNoMipmaps,
                            &tex.file.path,
                            format!("{}: no mipmaps (shimmers at a distance)", tex.file.filename),
                        ));
                    }
                    if let Some(big) = infos.iter().find(|t| t.width.max(t.height) > MAX_RECOMMENDED_DIM) {
                        item.findings.push(Finding::on(
                            FindingCode::TextureTooLarge,
                            &tex.file.path,
                            format!(
                                "{}: {}x{} is larger than the recommended {} px",
                                tex.file.filename, big.width, big.height, MAX_RECOMMENDED_DIM
                            ),
                        ));
                    }
                }
                Some(Err(e)) => item.findings.push(Finding::on(
                    FindingCode::TextureUnreadable,
                    &tex.file.path,
                    format!("{}: could not be read ({})", tex.file.filename, e),
                )),
                None => {}
            }
        }
    }
    refresh_status(items);
    Ok(())
}

/// Mark items whose files have disappeared (e.g. a project moved to another PC).
pub fn check_missing_files(items: &mut [ClothItem]) {
    for item in items.iter_mut() {
        item.findings.retain(|f| f.code != FindingCode::MissingFile);
        if !Path::new(&item.drawable_file.path).is_file() {
            item.findings.push(Finding::on(
                FindingCode::MissingFile,
                &item.drawable_file.path,
                format!("Drawable not found: {}", item.drawable_file.path),
            ));
        }
        for t in &item.textures {
            if !Path::new(&t.file.path).is_file() {
                item.findings.push(Finding::on(
                    FindingCode::MissingFile,
                    &t.file.path,
                    format!("Texture not found: {}", t.file.path),
                ));
            }
        }
        if let Some(fp) = &item.first_person_path {
            if !Path::new(fp).is_file() {
                item.findings.push(Finding::on(
                    FindingCode::MissingFile,
                    fp,
                    format!("First-person model not found: {}", fp),
                ));
            }
        }
    }
    refresh_status(items);
}

/// Return names of tattoos whose image files no longer exist on disk.
pub fn missing_tattoo_files(tattoos: &[Tattoo]) -> Vec<String> {
    tattoos
        .iter()
        .filter(|t| !Path::new(&t.image_path).is_file())
        .map(|t| format!("{} ({})", t.name, t.image_path))
        .collect()
}
