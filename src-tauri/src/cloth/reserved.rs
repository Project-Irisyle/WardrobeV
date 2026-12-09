//! Dummy (reserved) drawables and textures: tiny placeholder files that hold a slot number or
//! a texture letter in the export. The files come from grzyClothTool (GPL-3.0), so packs made
//! with either tool recognise each other's placeholders.

use super::scanner::make_file;
use super::types::{ClothItem, ClothTexture, ComponentSlot, HealthStatus, PedGender};
use std::fs;
use std::path::{Path, PathBuf};

pub const DRAWABLE: &[u8] = include_bytes!("../../assets/reserved/reservedDrawable.ydd");
pub const TEXTURE: &[u8] = include_bytes!("../../assets/reserved/reservedTexture.ytd");

fn same_bytes(path: &Path, expected: &[u8]) -> bool {
    match fs::metadata(path) {
        Ok(m) if m.len() == expected.len() as u64 => fs::read(path).map(|b| b == expected).unwrap_or(false),
        _ => false,
    }
}

/// The file is the placeholder drawable.
pub fn is_reserved_drawable(path: &Path) -> bool {
    same_bytes(path, DRAWABLE)
}

/// The file is the placeholder texture.
pub fn is_reserved_texture(path: &Path) -> bool {
    same_bytes(path, TEXTURE)
}

fn default_dir() -> PathBuf {
    std::env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("WardrobeV")
        .join("generated")
}

/// Write a new copy of a placeholder file into `dir` (the project's Cache/drawables), so every
/// dummy has its own path.
fn write_copy(dir: Option<&Path>, stem: &str, ext: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let dir = dir.map(Path::to_path_buf).unwrap_or_else(default_dir);
    fs::create_dir_all(&dir).map_err(|e| format!("{}: {}", dir.display(), e))?;
    let mut n = 1u32;
    let path = loop {
        let candidate = dir.join(if n == 1 { format!("{}.{}", stem, ext) } else { format!("{}_{}.{}", stem, n, ext) });
        if !candidate.exists() {
            break candidate;
        }
        n += 1;
    };
    fs::write(&path, bytes).map_err(|e| format!("{}: {}", path.display(), e))?;
    Ok(path)
}

/// A new dummy texture (letter and type are set when the item is refreshed).
pub fn new_texture(dir: Option<&Path>) -> Result<ClothTexture, String> {
    let path = write_copy(dir, "dummy_texture", "ytd", TEXTURE)?;
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("dummy_texture.ytd").to_string();
    Ok(ClothTexture {
        file: make_file(&path, &name, TEXTURE.len() as u64),
        texture_letter: String::new(),
        texture_type: String::new(),
        source_path: None,
        label: None,
        live_source: None,
        live_baked_stamp: None,
        reserved: true,
        shared_id: None,
    })
}

/// A new dummy drawable at `index`, with one dummy texture.
pub fn new_drawable(gender: PedGender, slot: ComponentSlot, index: u32, dir: Option<&Path>) -> Result<ClothItem, String> {
    let path = write_copy(dir, "dummy_drawable", "ydd", DRAWABLE)?;
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("dummy_drawable.ydd").to_string();
    let path_s = path.to_string_lossy().to_string();
    let mut item = ClothItem {
        id: path_s,
        name: String::new(),
        label: String::new(),
        gender,
        slot,
        drawable_index: index,
        model_variation: if slot.is_prop() { String::new() } else { "u".to_string() },
        drawable_file: make_file(&path, &name, DRAWABLE.len() as u64),
        textures: vec![new_texture(dir)?],
        first_person_path: None,
        flags: 0,
        expression_mods: [0.0; 5],
        audio: "none".to_string(),
        render_flags: 0,
        status: HealthStatus::Ready,
        findings: Vec::new(),
        preview_source: None,
        reserved: true,
    };
    item.rebuild_names();
    Ok(item)
}

/// Mark placeholder files found by a scan or import as dummies.
pub fn mark(items: &mut [ClothItem]) {
    for item in items.iter_mut() {
        if is_reserved_drawable(Path::new(&item.drawable_file.path)) {
            item.reserved = true;
        }
        for t in item.textures.iter_mut() {
            if is_reserved_texture(Path::new(&t.file.path)) {
                t.reserved = true;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_distinct_dummies_and_recognises_them() {
        let dir = std::env::temp_dir().join(format!("wv_reserved_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let a = new_drawable(PedGender::Male, ComponentSlot::Tops, 4, Some(&dir)).unwrap();
        let b = new_drawable(PedGender::Male, ComponentSlot::Tops, 5, Some(&dir)).unwrap();
        assert_ne!(a.id, b.id);
        assert_ne!(a.textures[0].file.path, b.textures[0].file.path);
        assert!(a.reserved && a.textures[0].reserved);
        assert_eq!(a.drawable_file.filename, "jbib_004_u.ydd");
        assert!(is_reserved_drawable(Path::new(&a.id)));
        assert!(is_reserved_texture(Path::new(&a.textures[0].file.path)));
        assert!(!is_reserved_texture(Path::new(&a.id)));
        let _ = fs::remove_dir_all(&dir);
    }
}
