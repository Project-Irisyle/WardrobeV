//! Converter for grzyClothTool project files (`autosave.json`, `autosave.external.json`, `*.json`)
//! into a full WardrobeV project workspace (`Cache/`, `Exports/`, `<pack>.wvproj`).

use super::exporter::sanitize_pack_name;
use super::reindexer::sort_items;
use super::scanner::make_file;
use super::textures;
use super::types::*;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct GrzyProject {
    #[serde(default)]
    project_name: Option<String>,
    #[serde(default)]
    addons: Vec<GrzyAddon>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct GrzyAddon {
    #[serde(default)]
    drawables: Vec<GrzyDrawable>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct GrzyFlag {
    #[serde(default)]
    value: i64,
    #[serde(default)]
    is_selected: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct GrzyTexture {
    #[serde(default)]
    file_path: String,
    #[serde(default)]
    txt_number: usize,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct GrzyDrawable {
    #[serde(default)]
    file_path: String,
    #[serde(default)]
    display_name: Option<String>,
    #[serde(default)]
    is_reserved: bool,
    #[serde(default)]
    type_numeric: u32,
    #[serde(default)]
    type_name: Option<String>,
    #[serde(default)]
    sex: Option<u32>,
    #[serde(default)]
    sex_name: Option<String>,
    #[serde(default)]
    is_prop: bool,
    #[serde(default)]
    number: u32,
    #[serde(default)]
    first_person_path: Option<String>,
    #[serde(default)]
    has_skin: bool,
    #[serde(default)]
    enable_hair_scale: bool,
    #[serde(default)]
    hair_scale_value: f32,
    #[serde(default)]
    enable_high_heels: bool,
    #[serde(default)]
    high_heels_value: f32,
    #[serde(default)]
    audio: Option<String>,
    #[serde(default)]
    selected_flags: Vec<GrzyFlag>,
    #[serde(default)]
    render_flag: Option<String>,
    #[serde(default)]
    textures: Vec<GrzyTexture>,
}

#[derive(Debug, Clone, Serialize)]
pub struct GrzyConversionResult {
    pub path: String,
    pub project: Project,
    /// Reserved drawables, kept as dummy slots.
    pub reserved_drawables: usize,
    pub missing_files: usize,
    pub warnings: Vec<String>,
}

fn slot_from_grzy(type_numeric: u32, is_prop: bool, type_name: Option<&str>) -> ComponentSlot {
    if let Some(name) = type_name {
        let s = ComponentSlot::from_code(name);
        if s != ComponentSlot::Unknown {
            return s;
        }
    }
    ComponentSlot::ALL
        .iter()
        .copied()
        .find(|s| s.is_prop() == is_prop && s.component_id() == type_numeric)
        .unwrap_or(ComponentSlot::Unknown)
}

fn gender_from_grzy(sex: Option<u32>, sex_name: Option<&str>) -> PedGender {
    if let Some(name) = sex_name {
        let lower = name.to_ascii_lowercase();
        if lower.contains("female") || lower == "f" {
            return PedGender::Female;
        }
        if lower.contains("male") || lower == "m" {
            return PedGender::Male;
        }
    }
    match sex {
        Some(0) => PedGender::Female, // grzyClothTool Enums.SexType: female = 0, male = 1
        Some(1) => PedGender::Male,
        _ => PedGender::Male,
    }
}

fn render_flags_from_grzy(flag: Option<&str>) -> u32 {
    let Some(f) = flag else { return 0 };
    let mut bits = 0u32;
    if f.contains("PRF_ALPHA") {
        bits |= 1;
    }
    if f.contains("PRF_DECAL") {
        bits |= 2;
    }
    if f.contains("PRF_CUTOUT") {
        bits |= 4;
    }
    bits
}

/// Resolve a grzyClothTool file path against the save file's directory and `project_assets/`.
fn resolve_grzy_path(save_dir: &Path, raw: &str) -> Option<PathBuf> {
    if raw.trim().is_empty() {
        return None;
    }
    let p = Path::new(raw);
    if p.is_absolute() && p.is_file() {
        return Some(p.to_path_buf());
    }
    let assets_dir = save_dir.join("project_assets");
    let candidates = [
        assets_dir.join(raw),
        save_dir.join(raw),
        p.file_name().map(|f| assets_dir.join(f)).unwrap_or_default(),
        p.file_name().map(|f| save_dir.join(f)).unwrap_or_default(),
    ];
    candidates.into_iter().find(|c| !c.as_os_str().is_empty() && c.is_file())
}

fn copy_into_cache(src: &Path, cache_dir: &Path) -> Result<PathBuf, String> {
    fs::create_dir_all(cache_dir).map_err(|e| e.to_string())?;
    let fname = src.file_name().and_then(|n| n.to_str()).unwrap_or("asset.bin");
    let mut target = cache_dir.join(fname);
    if target.exists() {
        let stem = src.file_stem().and_then(|s| s.to_str()).unwrap_or("asset");
        let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("");
        for n in 2..1000 {
            let cand = cache_dir.join(if ext.is_empty() {
                format!("{}_{}", stem, n)
            } else {
                format!("{}_{}.{}", stem, n, ext)
            });
            if !cand.exists() {
                target = cand;
                break;
            }
        }
    }
    fs::copy(src, &target).map_err(|e| format!("Failed to copy {}: {}", src.display(), e))?;
    Ok(target)
}

pub fn convert_grzy_project(grzy_json_path: &Path, new_root_dir: &Path) -> Result<GrzyConversionResult, String> {
    let text = fs::read_to_string(grzy_json_path)
        .map_err(|e| format!("Could not read {}: {}", grzy_json_path.display(), e))?;
    let grzy: GrzyProject = serde_json::from_str(&text)
        .map_err(|e| format!("Not a valid grzyClothTool project JSON: {}", e))?;

    let save_dir = grzy_json_path.parent().unwrap_or(Path::new("."));
    let raw_name = grzy
        .project_name
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| save_dir.file_name().and_then(|n| n.to_str()))
        .unwrap_or("converted_pack");
    let pack_name = sanitize_pack_name(raw_name).unwrap_or_else(|_| "converted_pack".to_string());

    let drawables_cache = new_root_dir.join("Cache").join("drawables");
    let tattoos_cache = new_root_dir.join("Cache").join("tattoos");
    let exports_dir = new_root_dir.join("Exports");
    fs::create_dir_all(&drawables_cache).map_err(|e| e.to_string())?;
    fs::create_dir_all(&tattoos_cache).map_err(|e| e.to_string())?;
    fs::create_dir_all(&exports_dir).map_err(|e| e.to_string())?;

    let mut items = Vec::new();
    let mut reserved_drawables = 0usize;
    let mut missing_files = 0usize;
    let mut warnings = Vec::new();

    for addon in &grzy.addons {
        for d in &addon.drawables {
            let slot = slot_from_grzy(d.type_numeric, d.is_prop, d.type_name.as_deref());
            let gender = gender_from_grzy(d.sex, d.sex_name.as_deref());

            // A reserved drawable holds its slot number: keep it as a dummy slot.
            if d.is_reserved || d.file_path.to_ascii_lowercase().contains("reserveddrawable.ydd") {
                reserved_drawables += 1;
                items.push(super::reserved::new_drawable(gender, slot, d.number, Some(&drawables_cache))?);
                continue;
            }

            let (ydd_path, ydd_size) = match resolve_grzy_path(save_dir, &d.file_path) {
                Some(resolved) => {
                    let copied = copy_into_cache(&resolved, &drawables_cache)?;
                    let size = fs::metadata(&copied).map(|m| m.len()).unwrap_or(0);
                    (copied, size)
                }
                None => {
                    missing_files += 1;
                    (PathBuf::from(&d.file_path), 0)
                }
            };

            let mut grzy_texs: Vec<&GrzyTexture> = d.textures.iter().collect();
            grzy_texs.sort_by_key(|t| t.txt_number);

            let mut cloth_textures = Vec::new();
            for (idx, t) in grzy_texs.into_iter().enumerate() {
                let (tex_path, tex_size) = match resolve_grzy_path(save_dir, &t.file_path) {
                    Some(resolved) => {
                        let copied = copy_into_cache(&resolved, &drawables_cache)?;
                        let size = fs::metadata(&copied).map(|m| m.len()).unwrap_or(0);
                        (copied, size)
                    }
                    None => {
                        missing_files += 1;
                        (PathBuf::from(&t.file_path), 0)
                    }
                };
                let fname = tex_path.file_name().and_then(|n| n.to_str()).unwrap_or("texture.ytd").to_string();
                cloth_textures.push(ClothTexture {
                    file: make_file(&tex_path, &fname, tex_size),
                    texture_letter: ((b'a' + (idx as u8).min(25)) as char).to_string(),
                    texture_type: if d.is_prop { String::new() } else if d.has_skin { "whi".to_string() } else { "uni".to_string() },
                    source_path: None,
                    label: None,
                    live_source: None,
                    live_baked_stamp: None,
                    reserved: false,
                    shared_id: None,
                });
            }

            let first_person_path = d
                .first_person_path
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .map(|raw_fp| match resolve_grzy_path(save_dir, raw_fp) {
                    Some(resolved) => copy_into_cache(&resolved, &drawables_cache)
                        .map(|p| p.to_string_lossy().to_string())
                        .unwrap_or_else(|_| raw_fp.to_string()),
                    None => {
                        missing_files += 1;
                        raw_fp.to_string()
                    }
                });

            let flags: u32 = d
                .selected_flags
                .iter()
                .filter(|f| f.is_selected && f.value > 0)
                .fold(0u32, |acc, f| acc | (f.value as u32));

            let mut expression_mods = [0.0f32; 5];
            if !d.is_prop && d.enable_high_heels {
                expression_mods[4] = d.high_heels_value;
            }
            if d.enable_hair_scale {
                if d.is_prop {
                    expression_mods[0] = -d.hair_scale_value.abs();
                } else if slot == ComponentSlot::Hair {
                    expression_mods[2] = d.hair_scale_value;
                }
            }

            let audio = d
                .audio
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("none"))
                .unwrap_or("none")
                .to_string();

            let ydd_fname = ydd_path.file_name().and_then(|n| n.to_str()).unwrap_or("drawable.ydd").to_string();
            let mut item = ClothItem {
                id: ydd_path.to_string_lossy().to_string(),
                name: String::new(),
                label: d.display_name.clone().unwrap_or_default(),
                gender,
                slot,
                drawable_index: d.number,
                model_variation: if d.is_prop { String::new() } else if d.has_skin { "r".to_string() } else { "u".to_string() },
                drawable_file: make_file(&ydd_path, &ydd_fname, ydd_size),
                textures: cloth_textures,
                first_person_path,
                flags,
                expression_mods,
                audio,
                render_flags: if d.is_prop { render_flags_from_grzy(d.render_flag.as_deref()) } else { 0 },
                status: HealthStatus::Ready,
                findings: Vec::new(),
                preview_source: None,
                reserved: false,
            };
            item.rebuild_names();
            items.push(item);
        }
    }

    if reserved_drawables > 0 {
        warnings.push(format!("Kept {} reserved drawable(s) as dummy slots.", reserved_drawables));
    }
    if missing_files > 0 {
        warnings.push(format!("{} referenced asset file(s) could not be found on disk.", missing_files));
    }

    textures::check_missing_files(&mut items);
    let _ = textures::annotate(&mut items);
    sort_items(&mut items);

    let project = Project {
        version: PROJECT_VERSION,
        name: raw_name.trim().to_string(),
        author: String::new(),
        description: "Converted from grzyClothTool project".to_string(),
        recovery_mode: false,
        items,
        tattoos: Vec::new(),
        settings: serde_json::json!({
            "pack_name": pack_name,
            "target_folder": exports_dir.to_string_lossy().to_string(),
            "format": ExportFormat::FiveMResource,
            "export_versioning": false,
            "export_destination": pack_name,
        }),
    };

    let proj_path = new_root_dir.join(format!("{}.wvproj", pack_name)).to_string_lossy().to_string();
    Ok(GrzyConversionResult {
        path: proj_path,
        project,
        reserved_drawables,
        missing_files,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_grzy_project_with_flags_heels_props_and_relative_assets() {
        let tmp = std::env::temp_dir().join(format!("wv_grzy_conv_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let grzy_dir = tmp.join("grzy_src");
        let assets = grzy_dir.join("project_assets");
        let out_root = tmp.join("wv_out");
        fs::create_dir_all(&assets).unwrap();

        fs::write(assets.join("heels.ydd"), b"ydd1").unwrap();
        fs::write(assets.join("heels_a.ytd"), b"ytd1").unwrap();
        fs::write(assets.join("hat.ydd"), b"ydd2").unwrap();
        fs::write(assets.join("hat_a.ytd"), b"ytd2").unwrap();

        let grzy_json = r#"{
          "ProjectName": "My Grzy Pack",
          "Addons": [{
            "Name": "addon_1",
            "Drawables": [
              {
                "FilePath": "heels.ydd",
                "DisplayName": "Red Heels",
                "IsReserved": false,
                "TypeNumeric": 6,
                "IsProp": false,
                "Sex": 0,
                "Number": 3,
                "HasSkin": true,
                "EnableHighHeels": true,
                "HighHeelsValue": 0.85,
                "Audio": "shoe_heels",
                "SelectedFlags": [
                  { "Value": 2, "IsSelected": true },
                  { "Value": 512, "IsSelected": true },
                  { "Value": 4, "IsSelected": false }
                ],
                "Textures": [{ "FilePath": "heels_a.ytd", "TxtNumber": 0 }]
              },
              {
                "FilePath": "hat.ydd",
                "DisplayName": "Police Cap",
                "IsReserved": false,
                "TypeNumeric": 0,
                "IsProp": true,
                "Sex": 1,
                "Number": 0,
                "EnableHairScale": true,
                "HairScaleValue": 0.5,
                "RenderFlag": "PRF_ALPHA",
                "Textures": [{ "FilePath": "hat_a.ytd", "TxtNumber": 0 }]
              },
              {
                "FilePath": "reservedDrawable.ydd",
                "IsReserved": true,
                "TypeNumeric": 11,
                "IsProp": false,
                "Sex": 1,
                "Number": 0,
                "Textures": []
              }
            ]
          }]
        }"#;

        let json_path = grzy_dir.join("autosave.json");
        fs::write(&json_path, grzy_json).unwrap();

        let res = convert_grzy_project(&json_path, &out_root).unwrap();
        assert_eq!(res.reserved_drawables, 1);
        assert_eq!(res.missing_files, 0);
        assert_eq!(res.project.items.len(), 3);
        let dummy = res.project.items.iter().find(|i| i.reserved).unwrap();
        assert_eq!(dummy.slot, ComponentSlot::Tops);
        assert!(dummy.textures.len() == 1 && dummy.textures[0].reserved);

        let heels = res.project.items.iter().find(|i| i.label == "Red Heels").unwrap();
        assert_eq!(heels.gender, PedGender::Female);
        assert_eq!(heels.slot, ComponentSlot::Feet);
        assert_eq!(heels.model_variation, "r");
        assert_eq!(heels.flags, 514);
        assert!((heels.expression_mods[4] - 0.85).abs() < 0.001);
        assert_eq!(heels.audio, "shoe_heels");
        assert!(heels.drawable_file.path.contains("Cache"));

        let hat = res.project.items.iter().find(|i| i.label == "Police Cap").unwrap();
        assert_eq!(hat.gender, PedGender::Male);
        assert_eq!(hat.slot, ComponentSlot::PropHead);
        assert_eq!(hat.render_flags, 1);
        assert!((hat.expression_mods[0] - (-0.5)).abs() < 0.001);

        let _ = fs::remove_dir_all(&tmp);
    }
}
