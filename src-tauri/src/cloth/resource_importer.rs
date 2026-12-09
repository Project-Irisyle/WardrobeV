//! Bulk FiveM resource folder importer.
//! Ingests drawables, textures, first-person alternates, and PedDecorationCollection tattoos
//! from an existing FiveM resource directory (optionally copying assets into `<Project>/Cache/`).

use super::scanner::ClothScanner;
use super::textures;
use super::types::*;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResourceImportResult {
    pub resource_name: String,
    pub items: Vec<ClothItem>,
    pub tattoos: Vec<Tattoo>,
    pub orphaned_textures_count: usize,
    pub warnings: Vec<String>,
}

fn copy_to_cache(src: &str, dest_dir: &Path) -> Result<String, String> {
    let src_p = Path::new(src);
    if !src_p.is_file() {
        return Ok(src.to_string());
    }
    fs::create_dir_all(dest_dir).map_err(|e| e.to_string())?;
    let fname = src_p.file_name().and_then(|n| n.to_str()).unwrap_or("asset.bin");
    let mut target = dest_dir.join(fname);
    if target.exists() {
        let stem = src_p.file_stem().and_then(|s| s.to_str()).unwrap_or("asset");
        let ext = src_p.extension().and_then(|e| e.to_str()).unwrap_or("");
        for n in 2..1000 {
            let cand = dest_dir.join(if ext.is_empty() {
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
    fs::copy(src_p, &target).map_err(|e| format!("Failed to copy {} to cache: {}", src, e))?;
    Ok(target.to_string_lossy().to_string())
}

/// Parse `<PedDecorationCollection>` XML into WardrobeV `Tattoo` items, merging M/F pairs
/// that share the same `(txdHash, zone)`.
pub fn parse_overlay_xml(xml: &str, ytd_lookup: &HashMap<String, PathBuf>) -> Vec<Tattoo> {
    if !xml.contains("<PedDecorationCollection") {
        return Vec::new();
    }
    let item_re = Regex::new(r"(?s)<Item>(.*?)</Item>").unwrap();
    let tag = |block: &str, name: &str| -> Option<String> {
        let re = Regex::new(&format!(r"<{0}>\s*([^<]*?)\s*</{0}>", name)).ok()?;
        re.captures(block).and_then(|c| c.get(1)).map(|m| m.as_str().trim().to_string())
    };
    let xy_attr = |block: &str, name: &str| -> Option<[f32; 2]> {
        let re = Regex::new(&format!(r#"<{}\s+x="([^"]+)"\s+y="([^"]+)""#, name)).ok()?;
        let caps = re.captures(block)?;
        let x: f32 = caps.get(1)?.as_str().parse().ok()?;
        let y: f32 = caps.get(2)?.as_str().parse().ok()?;
        Some([x, y])
    };
    let val_attr = |block: &str, name: &str| -> Option<f32> {
        let re = Regex::new(&format!(r#"<{}\s+value="([^"]+)""#, name)).ok()?;
        re.captures(block)?.get(1)?.as_str().parse().ok()
    };

    let mut out: Vec<Tattoo> = Vec::new();
    let mut index_by_key: HashMap<(String, String), usize> = HashMap::new();

    for (i, caps) in item_re.captures_iter(xml).enumerate() {
        let block = &caps[1];
        let Some(txd) = tag(block, "txdHash").filter(|s| !s.is_empty()) else { continue };
        let zone = tag(block, "zone").unwrap_or_else(|| "ZONE_TORSO".to_string());
        let raw_gender = tag(block, "gender").unwrap_or_default();
        let gender = if raw_gender.contains("FEMALE") { "female" } else { "male" };
        let raw_type = tag(block, "type").unwrap_or_default();
        let kind = if raw_type.contains("BADGE") { "badge" } else { "tattoo" };
        let uv_pos = xy_attr(block, "uvPos").unwrap_or([0.5, 0.5]);
        let scale = xy_attr(block, "scale").unwrap_or([0.3, 0.3]);
        let rotation = val_attr(block, "rotation").unwrap_or(0.0);
        let name = tag(block, "nameHash").unwrap_or_else(|| txd.clone());

        let key = (txd.to_ascii_lowercase(), zone.clone());
        if let Some(&existing_idx) = index_by_key.get(&key) {
            if out[existing_idx].gender != gender {
                out[existing_idx].gender = "both".to_string();
            }
            continue;
        }

        let image_path = ytd_lookup
            .get(&txd.to_ascii_lowercase())
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|| format!("{}.ytd", txd));

        index_by_key.insert(key, out.len());
        out.push(Tattoo {
            id: format!("imp-tat-{}-{}", txd, i),
            name,
            image_path,
            zone,
            gender: gender.to_string(),
            kind: kind.to_string(),
            uv_pos,
            scale,
            rotation,
        });
    }

    out
}

pub fn import_fivem_resource(
    resource_dir: &Path,
    project_dir: Option<&Path>,
    copy_into_cache: bool,
) -> Result<ResourceImportResult, String> {
    if !resource_dir.is_dir() {
        return Err(format!("Resource folder does not exist: {}", resource_dir.display()));
    }

    let mut warnings = Vec::new();
    let has_manifest = resource_dir.join("fxmanifest.lua").is_file() || resource_dir.join("__resource.lua").is_file();
    if !has_manifest {
        warnings.push("No fxmanifest.lua or __resource.lua found; scanning folder as a raw clothing directory.".to_string());
    }

    let resource_name = resource_dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("imported_resource")
        .to_string();

    let scan_root = if resource_dir.join("stream").is_dir() {
        resource_dir.join("stream")
    } else {
        resource_dir.to_path_buf()
    };

    let mut scan = ClothScanner::scan_directory(&scan_root)?;
    super::reserved::mark(&mut scan.items);
    let mut items = scan.items;

    // Index all .ytd files by lowercase stem so tattoo overlay XMLs can locate their textures.
    let mut ytd_lookup: HashMap<String, PathBuf> = HashMap::new();
    for entry in WalkDir::new(&scan_root).into_iter().filter_map(|e| e.ok()) {
        if entry.file_type().is_file() {
            let p = entry.path();
            if p.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("ytd")).unwrap_or(false) {
                if let Some(stem) = p.file_stem().and_then(|s| s.to_str()) {
                    ytd_lookup.insert(stem.to_ascii_lowercase(), p.to_path_buf());
                }
            }
        }
    }

    // Parse any PedDecorationCollection XML files in the resource directory.
    let mut tattoos = Vec::new();
    for entry in WalkDir::new(resource_dir).max_depth(2).into_iter().filter_map(|e| e.ok()) {
        if entry.file_type().is_file() {
            let p = entry.path();
            if p.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("xml")).unwrap_or(false) {
                if let Ok(xml) = fs::read_to_string(p) {
                    tattoos.extend(parse_overlay_xml(&xml, &ytd_lookup));
                }
            }
        }
    }

    if copy_into_cache {
        if let Some(proj) = project_dir {
            let drawables_cache = proj.join("Cache").join("drawables");
            let tattoos_cache = proj.join("Cache").join("tattoos");
            for item in &mut items {
                let new_ydd = copy_to_cache(&item.drawable_file.path, &drawables_cache)?;
                item.id = new_ydd.clone();
                item.drawable_file.path = new_ydd;
                if let Some(fp) = &mut item.first_person_path {
                    *fp = copy_to_cache(fp, &drawables_cache)?;
                }
                for tex in &mut item.textures {
                    tex.file.path = copy_to_cache(&tex.file.path, &drawables_cache)?;
                }
            }
            for tat in &mut tattoos {
                if Path::new(&tat.image_path).is_file() {
                    tat.image_path = copy_to_cache(&tat.image_path, &tattoos_cache)?;
                }
            }
        }
    }

    let _ = textures::annotate(&mut items);

    Ok(ResourceImportResult {
        resource_name,
        items,
        tattoos,
        orphaned_textures_count: scan.orphaned_textures.len(),
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ped_decoration_collection_and_merges_genders() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<PedDecorationCollection>
  <presets>
    <Item>
      <uvPos x="0.400000" y="0.600000" />
      <scale x="0.250000" y="0.250000" />
      <rotation value="15.000000" />
      <nameHash>pack_tat_00_M</nameHash>
      <txdHash>pack_tat_00</txdHash>
      <txtHash>pack_tat_00</txtHash>
      <zone>ZONE_TORSO</zone>
      <type>TYPE_TATTOO</type>
      <gender>GENDER_MALE</gender>
    </Item>
    <Item>
      <uvPos x="0.400000" y="0.600000" />
      <scale x="0.250000" y="0.250000" />
      <rotation value="15.000000" />
      <nameHash>pack_tat_00_F</nameHash>
      <txdHash>pack_tat_00</txdHash>
      <txtHash>pack_tat_00</txtHash>
      <zone>ZONE_TORSO</zone>
      <type>TYPE_TATTOO</type>
      <gender>GENDER_FEMALE</gender>
    </Item>
  </presets>
</PedDecorationCollection>"#;

        let mut ytds = HashMap::new();
        ytds.insert("pack_tat_00".to_string(), PathBuf::from("stream/pack_tat_00.ytd"));
        let tats = parse_overlay_xml(xml, &ytds);
        assert_eq!(tats.len(), 1);
        assert_eq!(tats[0].gender, "both");
        assert_eq!(tats[0].zone, "ZONE_TORSO");
        assert_eq!(tats[0].uv_pos, [0.4, 0.6]);
        assert_eq!(tats[0].rotation, 15.0);
        assert!(tats[0].image_path.ends_with("pack_tat_00.ytd"));
    }

    #[test]
    fn imports_mock_fivem_resource_into_project_cache() {
        let tmp = std::env::temp_dir().join(format!("wv_res_imp_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let res_dir = tmp.join("my_pack");
        let stream_dir = res_dir.join("stream").join("[male]").join("jbib");
        let proj_dir = tmp.join("my_project");
        fs::create_dir_all(&stream_dir).unwrap();
        fs::create_dir_all(&proj_dir).unwrap();
        fs::write(res_dir.join("fxmanifest.lua"), "fx_version 'cerulean'\ngame 'gta5'\n").unwrap();
        fs::write(stream_dir.join("mp_m_freemode_01_my_pack^jbib_000_u.ydd"), b"ydd").unwrap();
        fs::write(stream_dir.join("mp_m_freemode_01_my_pack^jbib_diff_000_a_uni.ytd"), b"ytd").unwrap();

        let res = import_fivem_resource(&res_dir, Some(&proj_dir), true).unwrap();
        assert_eq!(res.resource_name, "my_pack");
        assert_eq!(res.items.len(), 1);
        assert!(res.items[0].drawable_file.path.contains("Cache"));
        assert!(Path::new(&res.items[0].drawable_file.path).is_file());
        let _ = fs::remove_dir_all(&tmp);
    }
}
