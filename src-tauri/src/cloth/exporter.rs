//! Export: plan the pack in Rust (validation, numbering, naming, addon splitting),
//! then let `rage_bridge` write the game files (binary .ymt, .meta, dlc.rpf).

use super::bridge;
use super::types::*;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

/// The game stores a drawable's number in one byte, so one addon holds at most
/// 256 drawables (000-255) per component / prop anchor per gender.
pub const MAX_DRAWABLES_PER_ADDON: usize = 256;
/// `CPedPropInfo.numAvailProps` is a u8, so one addon holds at most 255 total props per gender.
pub const MAX_PROPS_PER_ADDON: usize = 255;

// ----- Contract with tools/rage_bridge/PackBuilder.cs ---------------------------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PackTexture {
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PackDrawable {
    pub gender: String,
    pub is_prop: bool,
    pub type_id: u32,
    pub type_code: String,
    pub number: u32,
    pub has_skin: bool,
    pub name: String,
    pub ydd_path: String,
    pub textures: Vec<PackTexture>,
    pub flags: u32,
    pub expression_mods: [f32; 5],
    pub audio: String,
    pub render_flags: u32,
    pub first_person_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PackTattoo {
    /// ytd / texture name, e.g. `mypack_tat_00`. Presets are `<txd>_M` / `<txd>_F`.
    pub txd_name: String,
    pub label: String,
    pub image_path: String,
    pub zone: String,
    pub genders: Vec<String>,
    pub kind: String,
    pub uv_pos: [f32; 2],
    pub scale: [f32; 2],
    pub rotation: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PackAddon {
    pub dlc_name: String,
    pub drawables: Vec<PackDrawable>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BuildPackRequest {
    pub format: String,
    pub output_dir: String,
    pub resource_name: String,
    pub addons: Vec<PackAddon>,
    pub tattoos: Vec<PackTattoo>,
    /// `<resource>_overlays`; also the decoration collection name used in scripts.
    pub tattoo_collection: String,
    pub include_inspector: bool,
}

#[derive(Debug, Clone, Deserialize)]
struct BuildPackResponse {
    status: String,
    error: Option<String>,
    output_path: String,
    files_written: usize,
    #[serde(default)]
    warnings: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct PackPlan {
    pub resource_name: String,
    pub addons: Vec<PackAddon>,
    pub tattoos: Vec<PackTattoo>,
    pub warnings: Vec<String>,
}

pub const TATTOO_ZONES: [&str; 6] = [
    "ZONE_TORSO", "ZONE_HEAD", "ZONE_LEFT_ARM", "ZONE_RIGHT_ARM", "ZONE_LEFT_LEG", "ZONE_RIGHT_LEG",
];

fn plan_tattoos(tattoos: &[Tattoo], resource_name: &str) -> Result<Vec<PackTattoo>, String> {
    tattoos
        .iter()
        .enumerate()
        .map(|(i, t)| {
            if !TATTOO_ZONES.contains(&t.zone.as_str()) {
                return Err(format!("Tattoo '{}': unknown zone {}", t.name, t.zone));
            }
            let genders = match t.gender.as_str() {
                "male" => vec!["male".to_string()],
                "female" => vec!["female".to_string()],
                _ => vec!["male".to_string(), "female".to_string()],
            };
            Ok(PackTattoo {
                txd_name: format!("{}_tat_{:02}", resource_name, i),
                label: t.name.clone(),
                image_path: t.image_path.clone(),
                zone: t.zone.clone(),
                genders,
                kind: if t.kind == "badge" { "badge".to_string() } else { "tattoo".to_string() },
                uv_pos: t.uv_pos,
                scale: t.scale,
                rotation: t.rotation,
            })
        })
        .collect()
}

/// Lower-case, `[a-z0-9_]` only. Also stops `..` or path separators reaching the file system.
pub fn sanitize_pack_name(raw: &str) -> Result<String, String> {
    let mut out = String::new();
    for c in raw.trim().to_ascii_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('_') && !out.is_empty() {
            out.push('_');
        }
    }
    let out = out.trim_end_matches('_').to_string();
    if out.is_empty() {
        return Err("Pack name must contain at least one letter or digit".to_string());
    }
    if out.len() > 48 {
        return Err("Pack name is too long (max 48 characters)".to_string());
    }
    Ok(out)
}

fn gender_key(g: PedGender) -> &'static str {
    match g {
        PedGender::Female => "female",
        _ => "male",
    }
}

/// Turn the user's items into addons with game-valid numbering and file names.
pub fn plan_pack(items: &[ClothItem], tattoos: &[Tattoo], pack_name: &str) -> Result<PackPlan, String> {
    let resource_name = sanitize_pack_name(pack_name)?;
    let mut warnings = Vec::new();

    let conflicts = items.iter().filter(|i| i.status == HealthStatus::Conflict).count();
    if conflicts > 0 {
        return Err(format!(
            "{} items have slot collisions. Resolve them first (Tools > Auto Re-index) or edit their slot numbers.",
            conflicts
        ));
    }

    let skipped_unknown = items.iter().filter(|i| i.slot == ComponentSlot::Unknown).count();
    if skipped_unknown > 0 {
        warnings.push(format!("Skipped {} item(s) with unrecognised file names", skipped_unknown));
    }
    let no_tex: Vec<&ClothItem> = items
        .iter()
        .filter(|i| i.slot != ComponentSlot::Unknown && i.textures.is_empty())
        .collect();
    if !no_tex.is_empty() {
        warnings.push(format!("Skipped {} drawable(s) with no textures", no_tex.len()));
    }

    // Group by (gender, is_prop, type id) in a stable order.
    let mut groups: BTreeMap<(&'static str, bool, u32), Vec<&ClothItem>> = BTreeMap::new();
    for item in items
        .iter()
        .filter(|i| i.slot != ComponentSlot::Unknown && !i.textures.is_empty())
    {
        groups
            .entry((gender_key(item.gender), item.slot.is_prop(), item.slot.component_id()))
            .or_default()
            .push(item);
    }
    if groups.is_empty() && tattoos.is_empty() {
        return Err("Nothing to export: no recognised drawables with textures, and no tattoos".to_string());
    }
    let planned_tattoos = plan_tattoos(tattoos, &resource_name)?;

    let mut addon_drawables: BTreeMap<usize, Vec<PackDrawable>> = BTreeMap::new();
    let mut props_in_addon: BTreeMap<(usize, &'static str), usize> = BTreeMap::new();
    let mut prop_slot_next: BTreeMap<(usize, &'static str, u32), u32> = BTreeMap::new();
    let mut renumbered = false;

    for ((gender, is_prop, type_id), mut group) in groups {
        group.sort_by(|a, b| {
            a.drawable_index
                .cmp(&b.drawable_index)
                .then_with(|| a.drawable_file.path.cmp(&b.drawable_file.path))
        });
        for (pos, item) in group.into_iter().enumerate() {
            let (chunk, number) = if is_prop {
                let mut c = 0usize;
                loop {
                    let total = props_in_addon.get(&(c, gender)).copied().unwrap_or(0);
                    let next_num = prop_slot_next.get(&(c, gender, type_id)).copied().unwrap_or(0);
                    if total < MAX_PROPS_PER_ADDON && (next_num as usize) < MAX_DRAWABLES_PER_ADDON {
                        *props_in_addon.entry((c, gender)).or_insert(0) += 1;
                        *prop_slot_next.entry((c, gender, type_id)).or_insert(0) = next_num + 1;
                        break (c, next_num);
                    }
                    c += 1;
                }
            } else {
                (pos / MAX_DRAWABLES_PER_ADDON, (pos % MAX_DRAWABLES_PER_ADDON) as u32)
            };
            if number != item.drawable_index || chunk > 0 {
                renumbered = true;
            }

            let code = item.slot.code();
            let has_skin = !is_prop && item.has_skin();
            let name = if is_prop {
                format!("{}_{:03}", code, number)
            } else {
                format!("{}_{:03}_{}", code, number, if has_skin { "r" } else { "u" })
            };

            let mut textures: Vec<&ClothTexture> = item.textures.iter().collect();
            textures.sort_by(|a, b| a.texture_letter.cmp(&b.texture_letter));
            if textures.len() > MAX_TEXTURES_PER_DRAWABLE {
                warnings.push(format!(
                    "{}: only the first {} of {} textures were exported",
                    item.drawable_file.filename,
                    MAX_TEXTURES_PER_DRAWABLE,
                    textures.len()
                ));
                textures.truncate(MAX_TEXTURES_PER_DRAWABLE);
            }
            let tex_suffix = if has_skin { "whi" } else { "uni" };
            let textures = textures
                .iter()
                .enumerate()
                .map(|(i, t)| {
                    let letter = (b'a' + i as u8) as char;
                    PackTexture {
                        name: if is_prop {
                            format!("{}_diff_{:03}_{}", code, number, letter)
                        } else {
                            format!("{}_diff_{:03}_{}_{}", code, number, letter, tex_suffix)
                        },
                        path: t.file.path.clone(),
                    }
                })
                .collect();

            addon_drawables.entry(chunk).or_default().push(PackDrawable {
                gender: gender.to_string(),
                is_prop,
                type_id,
                type_code: code.to_string(),
                number,
                has_skin,
                name,
                ydd_path: item.drawable_file.path.clone(),
                textures,
                flags: item.flags,
                expression_mods: item.expression_mods,
                audio: if item.audio.trim().is_empty() { "none".to_string() } else { item.audio.trim().to_string() },
                render_flags: if is_prop { item.render_flags & 0b111 } else { 0 },
                first_person_path: if is_prop { None } else { item.first_person_path.clone() },
            });
        }
    }

    if renumbered {
        warnings.push(
            "Drawables were renumbered from 000 per component so the game can index them".to_string(),
        );
    }
    if addon_drawables.len() > 1 {
        warnings.push(format!(
            "More than {} drawables in one component: split into {} addons",
            MAX_DRAWABLES_PER_ADDON,
            addon_drawables.len()
        ));
    }

    let addons = addon_drawables
        .into_iter()
        .map(|(chunk, drawables)| PackAddon {
            dlc_name: if chunk == 0 {
                resource_name.clone()
            } else {
                format!("{}_{:02}", resource_name, chunk + 1)
            },
            drawables,
        })
        .collect();

    Ok(PackPlan {
        resource_name,
        addons,
        tattoos: planned_tattoos,
        warnings,
    })
}

pub struct ClothExporter;

impl ClothExporter {
    pub fn export_pack(request: &ExportRequest) -> Result<ExportResult, String> {
        let mut plan = plan_pack(&request.items, &request.tattoos, &request.pack_name)?;
        let tattoo_formats = matches!(request.format, ExportFormat::FiveMResource | ExportFormat::AltV);
        if !plan.tattoos.is_empty() && !tattoo_formats {
            plan.warnings.push(format!("Skipped {} tattoo(s): tattoos export to FiveM and alt:V only", plan.tattoos.len()));
            plan.tattoos.clear();
        }
        if plan.addons.is_empty() && plan.tattoos.is_empty() {
            return Err("Nothing to export in this format".to_string());
        }
        if request.include_inspector && request.format != ExportFormat::FiveMResource {
            plan.warnings.push("The Clothing Inspector is only added to FiveM builds".to_string());
        }

        let base_output = Path::new(&request.target_folder);
        if request.target_folder.trim().is_empty() {
            return Err("Choose an output folder".to_string());
        }
        let pack_dir = base_output.join(&plan.resource_name);
        fs::create_dir_all(&pack_dir).map_err(|e| format!("Failed to create pack folder: {}", e))?;

        let format = match request.format {
            ExportFormat::FiveMResource => "fivem",
            ExportFormat::AltV => "altv",
            ExportFormat::SingleplayerDlc => "singleplayer",
            ExportFormat::RawOrganized => return Self::export_raw(&pack_dir, plan),
        };

        let bridge_req = BuildPackRequest {
            format: format.to_string(),
            output_dir: pack_dir.to_string_lossy().to_string(),
            resource_name: plan.resource_name.clone(),
            tattoo_collection: format!("{}_overlays", plan.resource_name),
            addons: plan.addons,
            tattoos: plan.tattoos,
            include_inspector: request.include_inspector && request.format == ExportFormat::FiveMResource,
        };

        let req_path = std::env::temp_dir().join(format!(
            "opencloth_build_{}_{}.json",
            std::process::id(),
            plan.resource_name
        ));
        fs::write(
            &req_path,
            serde_json::to_vec(&bridge_req).map_err(|e| e.to_string())?,
        )
        .map_err(|e| format!("Failed to write build request: {}", e))?;

        let req_path_str = req_path.to_string_lossy().to_string();
        let result = bridge::run::<BuildPackResponse>(&["build-pack", &req_path_str]);
        let _ = fs::remove_file(&req_path);
        let resp = result?;

        if resp.status != "ok" {
            return Err(resp.error.unwrap_or_else(|| "Pack build failed".to_string()));
        }

        let mut warnings = plan.warnings;
        warnings.extend(resp.warnings);
        Ok(ExportResult {
            success: true,
            exported_files_count: resp.files_written,
            output_path: resp.output_path.clone(),
            message: format!(
                "Exported '{}' ({} files) to {}",
                plan.resource_name, resp.files_written, resp.output_path
            ),
            warnings,
        })
    }

    /// Plain copy into `<ped>/<component>/` folders with game-style names. No metadata.
    fn export_raw(pack_dir: &Path, plan: PackPlan) -> Result<ExportResult, String> {
        let mut copied = 0;
        for addon in &plan.addons {
            for d in &addon.drawables {
                let ped = if d.gender == "female" { "mp_f_freemode_01" } else { "mp_m_freemode_01" };
                let folder: PathBuf = pack_dir.join(&addon.dlc_name).join(ped).join(&d.type_code);
                fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
                fs::copy(&d.ydd_path, folder.join(format!("{}.ydd", d.name)))
                    .map_err(|e| format!("Failed to copy {}: {}", d.ydd_path, e))?;
                copied += 1;
                for t in &d.textures {
                    fs::copy(&t.path, folder.join(format!("{}.ytd", t.name)))
                        .map_err(|e| format!("Failed to copy {}: {}", t.path, e))?;
                    copied += 1;
                }
                if let Some(fp) = &d.first_person_path {
                    fs::copy(fp, folder.join(format!("{}_1.ydd", d.name)))
                        .map_err(|e| format!("Failed to copy {}: {}", fp, e))?;
                    copied += 1;
                }
            }
        }
        Ok(ExportResult {
            success: true,
            exported_files_count: copied,
            output_path: pack_dir.to_string_lossy().to_string(),
            message: format!("Copied {} files into {}", copied, pack_dir.display()),
            warnings: plan.warnings,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(path: &str, gender: PedGender, slot: ComponentSlot, index: u32, variation: &str, letters: &[&str]) -> ClothItem {
        test_item(path, gender, slot, index, variation, letters)
    }

    #[test]
    fn carries_durty_item_settings_and_plans_tattoos() {
        let mut shoe = item("heels", PedGender::Female, ComponentSlot::Feet, 0, "u", &["a"]);
        shoe.expression_mods[4] = 1.0;
        shoe.flags = 512;
        shoe.audio = "shoe_heels".to_string();
        shoe.first_person_path = Some("heels_1.ydd".to_string());
        let mut hat = item("hat", PedGender::Female, ComponentSlot::PropHead, 0, "", &["a"]);
        hat.render_flags = 1;
        hat.first_person_path = Some("ignored".to_string());
        let tattoos = vec![Tattoo {
            id: "t".into(), name: "Rose".into(), image_path: "rose.png".into(), zone: "ZONE_LEFT_ARM".into(),
            gender: "both".into(), kind: "tattoo".into(), uv_pos: [0.5, 0.5], scale: [0.3, 0.3], rotation: 0.0,
        }];
        let plan = plan_pack(&[shoe, hat], &tattoos, "Pack").unwrap();
        let d = &plan.addons[0].drawables;
        let shoe = d.iter().find(|x| !x.is_prop).unwrap();
        assert_eq!((shoe.flags, shoe.expression_mods[4], shoe.audio.as_str()), (512, 1.0, "shoe_heels"));
        assert_eq!(shoe.first_person_path.as_deref(), Some("heels_1.ydd"));
        let hat = d.iter().find(|x| x.is_prop).unwrap();
        assert_eq!((hat.render_flags, hat.first_person_path.clone()), (1, None));
        assert_eq!(plan.tattoos[0].txd_name, "pack_tat_00");
        assert_eq!(plan.tattoos[0].genders, vec!["male", "female"]);

        // Tattoos alone are a valid pack.
        assert!(plan_pack(&[], &tattoos, "ink").unwrap().addons.is_empty());
        let mut bad = tattoos.clone();
        bad[0].zone = "ZONE_TAIL".into();
        assert!(plan_pack(&[], &bad, "ink").is_err());
    }

    #[test]
    fn sanitizes_pack_names() {
        assert_eq!(sanitize_pack_name("My Pack!").unwrap(), "my_pack");
        assert_eq!(sanitize_pack_name("../../evil").unwrap(), "evil");
        assert!(sanitize_pack_name("!!!").is_err());
    }

    #[test]
    fn numbers_are_contiguous_per_component_and_gender() {
        let items = vec![
            item("m5", PedGender::Male, ComponentSlot::Tops, 5, "u", &["a"]),
            item("m9", PedGender::Male, ComponentSlot::Tops, 9, "r", &["c", "a"]),
            item("f2", PedGender::Female, ComponentSlot::Tops, 2, "u", &["a"]),
            item("hat", PedGender::Male, ComponentSlot::PropHead, 4, "", &["a"]),
        ];
        let plan = plan_pack(&items, &[], "pack").unwrap();
        assert_eq!(plan.addons.len(), 1);
        let d = &plan.addons[0].drawables;
        let names: Vec<&str> = d.iter().map(|x| x.name.as_str()).collect();
        assert!(names.contains(&"jbib_000_u"));
        assert!(names.contains(&"jbib_001_r"));
        assert!(names.contains(&"p_head_000"));

        let skin = d.iter().find(|x| x.name == "jbib_001_r").unwrap();
        assert!(skin.has_skin);
        assert_eq!(skin.textures[0].name, "jbib_diff_001_a_whi");
        assert_eq!(skin.textures[1].name, "jbib_diff_001_b_whi"); // letters compacted a, c -> a, b
        assert_eq!(skin.textures[0].path, "m9_a.ytd");

        let female = d.iter().find(|x| x.gender == "female").unwrap();
        assert_eq!(female.number, 0);

        let prop = d.iter().find(|x| x.is_prop).unwrap();
        assert_eq!(prop.textures[0].name, "p_head_diff_000_a");
        assert_eq!(prop.type_id, 0);
    }

    #[test]
    fn refuses_to_export_conflicts() {
        let mut items = vec![
            item("a", PedGender::Male, ComponentSlot::Tops, 0, "u", &["a"]),
            item("b", PedGender::Male, ComponentSlot::Tops, 0, "u", &["a"]),
        ];
        refresh_status(&mut items);
        assert!(plan_pack(&items, &[], "pack").unwrap_err().contains("collisions"));
    }

    #[test]
    fn splits_into_multiple_addons_past_256() {
        let items: Vec<ClothItem> = (0..300)
            .map(|i| item(&format!("d{}", i), PedGender::Male, ComponentSlot::Lower, i, "u", &["a"]))
            .collect();
        let plan = plan_pack(&items, &[], "big").unwrap();
        assert_eq!(plan.addons.len(), 2);
        assert_eq!(plan.addons[0].dlc_name, "big");
        assert_eq!(plan.addons[1].dlc_name, "big_02");
        assert_eq!(plan.addons[0].drawables.len(), 256);
        assert_eq!(plan.addons[1].drawables[0].number, 0);
    }

    /// End-to-end: scan the sample pack and build every format through rage_bridge.
    /// Needs the bridge built (`npm run build:bridge` or `dotnet build`). Output is
    /// left in %TEMP%/opencloth_export_test for inspection.
    #[test]
    #[ignore]
    fn export_sample_pack_all_formats() {
        let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("../test_packages/oregon_emergency_uniforms");
        let mut scan = crate::cloth::ClothScanner::scan_directory(&src).unwrap();
        // Exercise the per-item settings: heels/flags/audio/first-person on a male top,
        // hair shrink + alpha on a female hat if the sample has one.
        let top = scan.items.iter_mut().find(|i| i.gender == PedGender::Male && i.slot == ComponentSlot::Tops).unwrap();
        top.flags = 512;
        top.expression_mods = [0.0, 0.0, 0.0, 0.0, 1.0];
        top.audio = "cloth_upper_shirt_tee".to_string();
        top.first_person_path = Some(top.drawable_file.path.clone());
        if let Some(hat) = scan.items.iter_mut().find(|i| i.slot.is_prop()) {
            hat.expression_mods[0] = -0.5;
            hat.render_flags = 1;
        }
        let tattoos = vec![Tattoo {
            id: "t1".into(), name: "Shirt Logo".into(),
            image_path: src.join("../test_shirt.png").to_string_lossy().to_string(),
            zone: "ZONE_TORSO".into(), gender: "both".into(), kind: "tattoo".into(),
            uv_pos: [0.5, 0.6], scale: [0.25, 0.25], rotation: 0.0,
        }];
        let out = std::env::temp_dir().join("opencloth_export_test");
        let _ = fs::remove_dir_all(&out);

        for (format, folder) in [
            (ExportFormat::FiveMResource, "fivem"),
            (ExportFormat::AltV, "altv"),
            (ExportFormat::SingleplayerDlc, "sp"),
            (ExportFormat::RawOrganized, "raw"),
        ] {
            let req = ExportRequest {
                items: scan.items.clone(),
                target_folder: out.join(folder).to_string_lossy().to_string(),
                pack_name: "Oregon Test".to_string(),
                format,
                tattoos: tattoos.clone(),
                include_inspector: format == ExportFormat::FiveMResource,
            };
            let res = ClothExporter::export_pack(&req).unwrap_or_else(|e| panic!("{:?}: {}", format, e));
            println!("{:?}: {} | warnings: {:?}", format, res.message, res.warnings);
            assert!(res.exported_files_count > 0);
        }

        let fivem = out.join("fivem").join("oregon_test");
        assert!(fivem.join("fxmanifest.lua").is_file());
        assert!(fivem.join("mp_m_freemode_01_oregon_test.meta").is_file());
        assert!(fivem.join("stream").join("mp_f_freemode_01_oregon_test.ymt").is_file());
        assert!(fivem
            .join("stream").join("[male]").join("jbib")
            .join("mp_m_freemode_01_oregon_test^jbib_000_u.ydd")
            .is_file());
        assert!(fivem.join("first_person_alternates_oregon_test.meta").is_file());
        assert!(fivem.join("oregon_test_overlays.xml").is_file());
        assert!(fivem.join("stream").join("oregon_test_tat_00.ytd").is_file());
        assert!(fivem.join("inspector").join("client.lua").is_file());
        let manifest = fs::read_to_string(fivem.join("fxmanifest.lua")).unwrap();
        for needle in ["PED_OVERLAY_FILE", "TATTOO_SHOP_DLC_FILE", "PED_FIRST_PERSON_ALTERNATE_DATA", "inspector/client.lua"] {
            assert!(manifest.contains(needle), "fxmanifest missing {}", needle);
        }
        assert!(out.join("sp").join("oregon_test").join("dlc.rpf").is_file());
        assert!(out.join("altv").join("oregon_test").join("stream.toml").is_file());
    }

    #[test]
    fn skips_unknown_and_textureless_items() {
        let items = vec![
            item("ok", PedGender::Male, ComponentSlot::Feet, 0, "u", &["a"]),
            item("odd", PedGender::Male, ComponentSlot::Unknown, 0, "u", &["a"]),
            item("bare", PedGender::Male, ComponentSlot::Feet, 1, "u", &[]),
        ];
        let plan = plan_pack(&items, &[], "p").unwrap();
        assert_eq!(plan.addons[0].drawables.len(), 1);
        assert_eq!(plan.warnings.len(), 2);
    }

    #[test]
    fn splits_props_when_total_per_gender_exceeds_255() {
        let mut items: Vec<ClothItem> = (0..150)
            .map(|i| item(&format!("h{}", i), PedGender::Male, ComponentSlot::PropHead, i, "", &["a"]))
            .collect();
        items.extend((0..150).map(|i| item(&format!("g{}", i), PedGender::Male, ComponentSlot::PropEyes, i, "", &["a"])));
        let plan = plan_pack(&items, &[], "props").unwrap();
        assert_eq!(plan.addons.len(), 2);
        let first_props = plan.addons[0].drawables.iter().filter(|d| d.is_prop).count();
        let second_props = plan.addons[1].drawables.iter().filter(|d| d.is_prop).count();
        assert_eq!(first_props, 255);
        assert_eq!(second_props, 45);
        // Second addon's eyes start contiguously at 0
        assert_eq!(plan.addons[1].drawables[0].number, 0);
    }
}
