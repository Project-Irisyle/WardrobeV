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
    let fmt = format.trim().to_ascii_lowercase();
    rebuild_ytd(path, &out, |t| {
        let (mut w, mut h) = (floor_pow2(t.width), floor_pow2(t.height));
        while max_dim > 0 && (w > max_dim || h > max_dim) {
            w = (w / 2).max(4);
            h = (h / 2).max(4);
        }
        // Normal maps stay BC5 unless another format was asked for explicitly.
        let keep_bc5 = t.format == "D3DFMT_ATI2" && matches!(fmt.as_str(), "auto" | "bc7");
        let format = if keep_bc5 { "bc5".to_string() } else { fmt.clone() };
        Ok(Step::Encode { pixels: None, width: w, height: h, format })
    })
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
    rebuild_ytd(path, &out, |t| {
        Ok(Step::Encode { pixels: None, width: floor_pow2(t.width).max(4), height: floor_pow2(t.height).max(4), format: format.to_string() })
    })
}

fn floor_pow2(v: u32) -> u32 {
    if v == 0 { 1 } else { 1 << (31 - v.leading_zeros()) }
}

#[derive(Debug, Deserialize)]
struct UnpackResponse {
    status: String,
    error: Option<String>,
    #[serde(default)]
    textures: Vec<Unpacked>,
}

/// One texture of a .ytd, as the bridge's ytd-unpack describes it.
#[derive(Debug, Deserialize)]
struct Unpacked {
    name: String,
    width: u32,
    height: u32,
    format: String,
    diffuse: bool,
    /// Mip 0 as raw RGBA8, when the bridge could decode it.
    rgba: Option<String>,
}

/// One texture for the bridge's ytd-pack: kept from a .ytd, a ready DDS, or RGBA to encode.
#[derive(Debug, Default, Serialize)]
struct PackEntry {
    name: String,
    keep_ytd: Option<String>,
    keep_index: usize,
    dds: Option<String>,
    rgba: Option<String>,
    width: u32,
    height: u32,
    target_width: u32,
    target_height: u32,
    format: String,
}

/// What to do with one texture of a .ytd being rebuilt.
enum Step {
    Keep,
    /// Encode at `width` x `height` (powers of two) in `format`, from `pixels` or, when
    /// None, from the texture's own decoded pixels.
    Encode { pixels: Option<super::layered_image::Image>, width: u32, height: u32, format: String },
}

/// Rebuild a .ytd into `out`, deciding per texture with `plan`. BC7 / BC3 / BC1 are
/// compressed here (fast_dds); other formats are encoded by the bridge, and kept textures
/// are copied from `input` unchanged.
fn rebuild_ytd(input: &str, out: &Path, mut plan: impl FnMut(&Unpacked) -> Result<Step, String>) -> Result<GeneratedTexture, String> {
    let dir = unique_name("ytd_work", "dir");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let result = (|| {
        let dir_s = dir.to_string_lossy().to_string();
        let unpacked: UnpackResponse = bridge::run(&["ytd-unpack", input, &dir_s])?;
        if unpacked.status != "ok" {
            return Err(unpacked.error.unwrap_or_else(|| "Could not read the texture dictionary".to_string()));
        }
        if unpacked.textures.is_empty() {
            return Err("Texture dictionary is empty".to_string());
        }
        let mut entries = Vec::with_capacity(unpacked.textures.len());
        for (i, t) in unpacked.textures.iter().enumerate() {
            let mut entry = PackEntry { name: t.name.clone(), ..Default::default() };
            match plan(t)? {
                Step::Keep => {
                    entry.keep_ytd = Some(input.to_string());
                    entry.keep_index = i;
                }
                Step::Encode { pixels, width, height, format } => {
                    let img = match pixels {
                        Some(img) => img,
                        None => {
                            let path = t.rgba.as_ref().ok_or_else(|| format!("Cannot decode texture '{}' ({})", t.name, t.format))?;
                            let rgba = fs::read(path).map_err(|e| e.to_string())?;
                            super::layered_image::Image { width: t.width, height: t.height, rgba }
                        }
                    };
                    match super::fast_dds::Format::from_hint(&format) {
                        Some(fast) => {
                            let dds = dir.join(format!("{}.dds", i));
                            fs::write(&dds, super::fast_dds::encode_dds_sized(&img, width, height, fast)?).map_err(|e| e.to_string())?;
                            entry.dds = Some(dds.to_string_lossy().to_string());
                        }
                        None => {
                            let raw = dir.join(format!("{}_src.rgba", i));
                            fs::write(&raw, &img.rgba).map_err(|e| e.to_string())?;
                            entry.rgba = Some(raw.to_string_lossy().to_string());
                            (entry.width, entry.height) = (img.width, img.height);
                            (entry.target_width, entry.target_height) = (width, height);
                            entry.format = format;
                        }
                    }
                }
            }
            entries.push(entry);
        }
        let list = dir.join("pack.json");
        fs::write(&list, serde_json::to_vec(&entries).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        let (out_s, list_s) = (out.to_string_lossy().to_string(), list.to_string_lossy().to_string());
        generated(op(&["ytd-pack", &out_s, &list_s])?)
    })();
    let _ = fs::remove_dir_all(&dir);
    result
}

/// A new single-texture .ytd from decoded pixels, fitted to power-of-two sizes of at most
/// `max_dim`. BC7 / BC3 / BC1 are compressed here; other formats by the bridge.
fn ytd_from_image(img: &super::layered_image::Image, name: &str, max_dim: u32, format: &str, out: &str) -> Result<GeneratedTexture, String> {
    let max_s = max_dim.to_string();
    let (tmp, data) = match super::fast_dds::Format::from_hint(format) {
        Some(fast) => (unique_name(name, "dds"), super::fast_dds::encode_dds(img, max_dim, fast)?),
        None => (unique_name(name, "png"), super::layered_image::encode_png(img)?),
    };
    fs::write(&tmp, data).map_err(|e| e.to_string())?;
    let tmp_s = tmp.to_string_lossy().to_string();
    let result = op(&["image-to-ytd", &tmp_s, out, name, format, &max_s]);
    let _ = fs::remove_file(&tmp);
    generated(result?)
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
    if super::fast_dds::Format::from_hint(format).is_none() {
        return bridge(path);
    }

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

    ytd_from_image(&img, stem, max_dim, format, &out_s)
}

fn decode_image(path: &str) -> Result<super::layered_image::Image, String> {
    let img = image::open(path).map_err(|e| format!("{}: {}", path, e))?.to_rgba8();
    Ok(super::layered_image::Image { width: img.width(), height: img.height(), rgba: img.into_raw() })
}

/// Pixels of a source file: the flattened image of a .psd / .pdn, or an image (a .dds, and
/// anything the image crate can't read, is decoded by the bridge).
pub fn decode_source(path: &str) -> Result<super::layered_image::Image, String> {
    if super::layered_image::is_layered_image(path) {
        return super::layered_image::decode_file(Path::new(path));
    }
    if !path.to_ascii_lowercase().ends_with(".dds") {
        if let Ok(img) = decode_image(path) {
            return Ok(img);
        }
    }
    let stem = Path::new(path).file_stem().and_then(|s| s.to_str()).unwrap_or("source");
    let png = unique_name(stem, "png");
    let png_s = png.to_string_lossy().to_string();
    let decoded = op(&["image-to-png", path, &png_s]).and_then(|_| decode_image(&png_s));
    let _ = fs::remove_file(&png);
    decoded
}

/// Bake a source file (.psd / .pdn / image) into a new .ytd, at most `max_dim` pixels on a
/// side. With an existing `.ytd` to replace, its texture name and secondary maps (normal,
/// specular...) are kept and only the diffuse is re-encoded; otherwise a new diffuse
/// dictionary is built.
pub fn bake_source(
    source: &str,
    original_ytd: Option<&str>,
    max_dim: u32,
    format: &str,
    cache_dir: Option<&Path>,
) -> Result<GeneratedTexture, String> {
    let img = decode_source(source)?;

    let base = original_ytd.unwrap_or(source);
    let stem = Path::new(base).file_stem().and_then(|s| s.to_str()).unwrap_or("texture");
    let out = match cache_dir {
        Some(dir) => unique_name_in(dir, stem, "baked", "ytd"),
        None => unique_name(&format!("{}_baked", stem), "ytd"),
    };
    let out_s = out.to_string_lossy().to_string();
    let mut image = Some(img);
    if let Some(ytd) = original_ytd.filter(|p| p.to_ascii_lowercase().ends_with(".ytd") && Path::new(p).is_file()) {
        // Replace the diffuse texture; keep every other map as it is.
        let result = rebuild_ytd(ytd, &out, |t| match (t.diffuse, image.take()) {
            (true, Some(img)) => {
                let (width, height) = super::fast_dds::target_size(img.width, img.height, max_dim.max(4));
                Ok(Step::Encode { pixels: Some(img), width, height, format: format.to_string() })
            }
            (_, img) => {
                image = img;
                Ok(Step::Keep)
            }
        });
        match (result, image.is_some()) {
            (Ok(baked), false) => return Ok(baked),
            (Err(e), false) => return Err(e),
            // No texture to replace (an empty dictionary): build a new one instead.
            _ => {}
        }
    }
    let img = image.ok_or("The image was already used")?;
    ytd_from_image(&img, "diffuse", max_dim, format, &out_s)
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
        for tex in item.textures.iter().filter(|t| !t.reserved) {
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
