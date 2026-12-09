use super::types::*;
use regex::Regex;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use walkdir::WalkDir;

const STREAMING_BUDGET_LIMIT: u64 = 16 * 1024 * 1024; // 16MB threshold in FiveM

pub struct ClothScanner;

/// What we could read out of a drawable / texture file name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedName {
    /// Everything before the component code, lower-cased
    /// (e.g. `mp_m_freemode_01_mp_m_mypack^`). Used to pair textures with drawables.
    pub collection: String,
    pub slot: ComponentSlot,
    pub index: u32,
    /// Drawables: "u" / "r" / "" (props). Textures: the letter ("a", "b", ...).
    pub variant: String,
    /// Textures only: "uni" / "whi" / "".
    pub tex_type: String,
    /// Drawables only: this is a first-person alternate (`..._1.ydd`).
    pub first_person: bool,
}

fn drawable_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?:^|[_^])(p_ph_[lr]_hand|p_unk[12]|p_[a-z]+|[a-z]{4})_(\d{3})(?:_([a-z]))?(_1)?\.ydd$").unwrap()
    })
}

fn texture_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?:^|[_^])(p_ph_[lr]_hand|p_unk[12]|p_[a-z]+|[a-z]{4})_diff_(\d{3})_([a-z])(?:_([a-z]+))?\.ytd$").unwrap()
    })
}

fn simple_texture_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?:^|[_^])(p_ph_[lr]_hand|p_unk[12]|p_[a-z]+|[a-z]{4})_(\d{3})_([a-z])\.ytd$").unwrap())
}

fn collection_of(lower: &str, code_start: usize) -> String {
    lower[..code_start].to_string()
}

/// Parse a `.ydd` file name such as `mp_m_freemode_01_mypack^jbib_000_u.ydd` or `p_head_003.ydd`.
pub fn parse_drawable_name(filename: &str) -> Option<ParsedName> {
    let lower = filename.to_ascii_lowercase();
    let caps = drawable_re().captures(&lower)?;
    let code = caps.get(1)?;
    let slot = ComponentSlot::from_code(code.as_str());
    if slot == ComponentSlot::Unknown {
        return None;
    }
    let variant = if slot.is_prop() {
        String::new()
    } else {
        match caps.get(3).map(|m| m.as_str()) {
            Some("r") => "r".to_string(),
            _ => "u".to_string(),
        }
    };
    Some(ParsedName {
        collection: collection_of(&lower, code.start()),
        slot,
        index: caps.get(2)?.as_str().parse().ok()?,
        variant,
        tex_type: String::new(),
        first_person: caps.get(4).is_some(),
    })
}

/// Parse a `.ytd` file name such as `jbib_diff_000_a_uni.ytd`, `p_head_diff_001_b.ytd` or `jbib_000_a.ytd`.
pub fn parse_texture_name(filename: &str) -> Option<ParsedName> {
    let lower = filename.to_ascii_lowercase();
    let (caps, tex_type_group) = if let Some(c) = texture_re().captures(&lower) {
        (c, Some(4))
    } else {
        (simple_texture_re().captures(&lower)?, None)
    };
    let code = caps.get(1)?;
    let slot = ComponentSlot::from_code(code.as_str());
    if slot == ComponentSlot::Unknown {
        return None;
    }
    let tex_type = if slot.is_prop() {
        String::new()
    } else {
        match tex_type_group.and_then(|g| caps.get(g)).map(|m| m.as_str()) {
            Some("whi") => "whi".to_string(),
            _ => "uni".to_string(),
        }
    };
    Some(ParsedName {
        collection: collection_of(&lower, code.start()),
        slot,
        index: caps.get(2)?.as_str().parse().ok()?,
        variant: caps.get(3)?.as_str().to_string(),
        tex_type,
        first_person: false,
    })
}

/// Work out the ped gender from the file's collection prefix and its folders.
/// Returns `None` when nothing in the name or path says which ped it is for.
pub fn detect_gender(collection: &str, folders_nearest_first: &[String]) -> Option<PedGender> {
    let explicit = |text: &str| -> Option<PedGender> {
        if text.contains("mp_f_freemode_01") {
            Some(PedGender::Female)
        } else if text.contains("mp_m_freemode_01") {
            Some(PedGender::Male)
        } else {
            None
        }
    };
    // Match whole words only, so "female" is never read as "male".
    let by_word = |text: &str| -> Option<PedGender> {
        let mut found = None;
        for word in text.split(|c: char| !c.is_ascii_alphanumeric()) {
            match word {
                "female" | "females" | "women" | "woman" | "f" => return Some(PedGender::Female),
                "male" | "males" | "men" | "man" | "m" => found = found.or(Some(PedGender::Male)),
                _ => {}
            }
        }
        found
    };

    if let Some(g) = explicit(collection) {
        return Some(g);
    }
    for folder in folders_nearest_first {
        if let Some(g) = explicit(folder) {
            return Some(g);
        }
    }
    for folder in folders_nearest_first {
        if let Some(g) = by_word(folder) {
            return Some(g);
        }
    }
    None
}

/// Folder names between the scan root (inclusive) and the file, nearest first, lower-cased.
fn folders_between(root: &Path, file: &Path) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = file.parent();
    while let Some(dir) = cur {
        if let Some(name) = dir.file_name().and_then(|n| n.to_str()) {
            out.push(name.to_ascii_lowercase());
        }
        if dir == root {
            break;
        }
        cur = dir.parent();
    }
    out
}

pub fn make_file(path: &Path, filename: &str, size: u64) -> ClothFile {
    let (hash, hex) = name_hash(filename);
    ClothFile {
        path: path.to_string_lossy().to_string(),
        filename: filename.to_string(),
        size_bytes: size,
        joaat_hash: hash,
        joaat_hex: hex,
        is_oversized: size > STREAMING_BUDGET_LIMIT,
    }
}

/// Key used to pair textures with their drawable: same folder, same collection prefix,
/// same component and number.
type PairKey = (PathBuf, String, ComponentSlot, u32);

struct RawTexture {
    key: PairKey,
    gender: PedGender,
    texture: ClothTexture,
}

impl ClothScanner {
    pub fn scan_directory<P: AsRef<Path>>(dir_path: P) -> Result<ScanResponse, String> {
        let root = dir_path.as_ref();
        if !root.is_dir() {
            return Err(format!("Directory does not exist: {}", root.display()));
        }
        let files: Vec<PathBuf> = WalkDir::new(root)
            .into_iter()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_type().is_file())
            .map(|e| e.path().to_path_buf())
            .collect();
        let (items, orphaned_textures) = Self::build_items(root, &files, &files, None);
        let summary = Self::summarise(&items);
        Ok(ScanResponse { items, orphaned_textures, summary })
    }

    /// Durty-style "Add Male / Add Female": turn specific `.ydd` files into items, picking up
    /// matching textures and first-person models from each file's folder.
    pub fn items_from_files(paths: &[String], gender: PedGender) -> Vec<ClothItem> {
        let drawables: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
        let mut neighbours: Vec<PathBuf> = Vec::new();
        let mut seen_dirs = std::collections::HashSet::new();
        for d in &drawables {
            if let Some(dir) = d.parent() {
                if seen_dirs.insert(dir.to_path_buf()) {
                    if let Ok(rd) = fs::read_dir(dir) {
                        neighbours.extend(rd.filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.is_file()));
                    }
                }
            }
        }
        // Only the chosen drawables (plus their first-person partners) become items.
        let chosen: std::collections::HashSet<PathBuf> = drawables.iter().cloned().collect();
        let drawable_pool: Vec<PathBuf> = neighbours
            .iter()
            .filter(|p| {
                chosen.contains(*p)
                    || p.file_name()
                        .and_then(|n| n.to_str())
                        .and_then(parse_drawable_name)
                        .map(|n| n.first_person)
                        .unwrap_or(false)
            })
            .cloned()
            .chain(drawables.iter().filter(|d| !neighbours.contains(d)).cloned())
            .collect();
        let root = drawables.first().and_then(|d| d.parent()).unwrap_or(Path::new("")).to_path_buf();
        let (mut items, _) = Self::build_items(&root, &drawable_pool, &neighbours, Some(gender));
        items.retain(|i| chosen.contains(Path::new(&i.drawable_file.path)));
        items
    }

    /// Build items from candidate drawable and texture files.
    /// `forced_gender` overrides detection (used when the user picks Male / Female).
    pub fn build_items(
        root: &Path,
        drawable_files: &[PathBuf],
        texture_files: &[PathBuf],
        forced_gender: Option<PedGender>,
    ) -> (Vec<ClothItem>, Vec<ClothFile>) {
        let file_info = |path: &Path| -> Option<(String, u64)> {
            let name = path.file_name()?.to_str()?.to_string();
            let size = fs::metadata(path).ok()?.len();
            Some((name, size))
        };

        // ---- Textures
        let mut textures: Vec<Option<RawTexture>> = Vec::new();
        let mut orphaned_textures: Vec<ClothFile> = Vec::new();
        for path in texture_files {
            if !path.to_string_lossy().to_ascii_lowercase().ends_with(".ytd") {
                continue;
            }
            let Some((filename, size)) = file_info(path) else { continue };
            let Some(parsed) = parse_texture_name(&filename) else {
                orphaned_textures.push(make_file(path, &filename, size));
                continue;
            };
            let folders = folders_between(root, path);
            let gender = forced_gender
                .or_else(|| detect_gender(&parsed.collection, &folders))
                .unwrap_or(PedGender::Male);
            let dir = path.parent().map(Path::to_path_buf).unwrap_or_default();
            textures.push(Some(RawTexture {
                key: (dir, parsed.collection.clone(), parsed.slot, parsed.index),
                gender,
                texture: ClothTexture {
                    file: make_file(path, &filename, size),
                    texture_letter: parsed.variant,
                    texture_type: parsed.tex_type,
                    source_path: None,
                    label: None,
                    live_source: None,
                    live_baked_stamp: None,
                    reserved: false,
                    shared_id: None,
                },
            }));
        }
        let mut by_key: HashMap<PairKey, Vec<usize>> = HashMap::new();
        for (i, t) in textures.iter().enumerate() {
            if let Some(t) = t {
                by_key.entry(t.key.clone()).or_default().push(i);
            }
        }

        // ---- First-person alternates, keyed like their base drawable (+ variation)
        let mut first_person: HashMap<(PairKey, String), String> = HashMap::new();
        for path in drawable_files {
            let Some((filename, _)) = file_info(path) else { continue };
            if let Some(p) = parse_drawable_name(&filename).filter(|p| p.first_person) {
                let dir = path.parent().map(Path::to_path_buf).unwrap_or_default();
                first_person.insert(
                    ((dir, p.collection, p.slot, p.index), p.variant),
                    path.to_string_lossy().to_string(),
                );
            }
        }

        // ---- Drawables (first pass: exact folder + collection match)
        let mut items: Vec<ClothItem> = Vec::new();
        for path in drawable_files {
            if !path.to_string_lossy().to_ascii_lowercase().ends_with(".ydd") {
                continue;
            }
            let Some((filename, size)) = file_info(path) else { continue };
            let parsed = parse_drawable_name(&filename);
            if parsed.as_ref().map(|p| p.first_person).unwrap_or(false) {
                continue; // attached to its base drawable below
            }
            let path_str = path.to_string_lossy().to_string();
            let folders = folders_between(root, path);
            let collection = parsed.as_ref().map(|p| p.collection.clone()).unwrap_or_default();
            let detected = forced_gender.or_else(|| detect_gender(&collection, &folders));
            let gender = detected.unwrap_or(PedGender::Male);

            let mut findings = Vec::new();
            if detected.is_none() {
                findings.push(Finding::new(
                    FindingCode::GenderGuessed,
                    "Ped gender guessed as male: no mp_m/mp_f prefix or male/female folder found",
                ));
            }
            let (slot, index, variation) = match &parsed {
                Some(p) => (p.slot, p.index, p.variant.clone()),
                None => {
                    findings.push(Finding::new(
                        FindingCode::UnrecognisedName,
                        "Unrecognised file name (expected e.g. jbib_000_u.ydd or p_head_000.ydd). Choose its component to export it.",
                    ));
                    (ComponentSlot::Unknown, 0, "u".to_string())
                }
            };

            let dir = path.parent().map(Path::to_path_buf).unwrap_or_default();
            let key: PairKey = (dir, collection, slot, index);
            let mut item_textures = Vec::new();
            if slot != ComponentSlot::Unknown {
                if let Some(idxs) = by_key.remove(&key) {
                    for i in idxs {
                        if let Some(t) = textures[i].take() {
                            item_textures.push(t.texture);
                        }
                    }
                }
            }
            let fp = if slot.is_prop() { None } else { first_person.get(&(key, variation.clone())).cloned() };

            items.push(ClothItem {
                id: path_str,
                name: String::new(),
                label: String::new(),
                gender,
                slot,
                drawable_index: index,
                model_variation: variation,
                drawable_file: make_file(path, &filename, size),
                textures: item_textures,
                first_person_path: fp,
                flags: 0,
                expression_mods: [0.0; 5],
                audio: "none".to_string(),
                render_flags: 0,
                status: HealthStatus::Ready,
                findings,
                preview_source: None,
                reserved: false,
            });
        }

        // ---- Second pass: drawables still without textures may take loose textures with the
        // same gender/slot/number from another folder, but only when exactly one drawable asks.
        let mut demand: HashMap<(PedGender, ComponentSlot, u32), usize> = HashMap::new();
        for item in items.iter().filter(|i| i.textures.is_empty() && i.slot != ComponentSlot::Unknown) {
            *demand.entry((item.gender, item.slot, item.drawable_index)).or_insert(0) += 1;
        }
        for item in items.iter_mut() {
            if !item.textures.is_empty() || item.slot == ComponentSlot::Unknown {
                continue;
            }
            let key = (item.gender, item.slot, item.drawable_index);
            if demand.get(&key) != Some(&1) {
                continue;
            }
            for slot_t in textures.iter_mut() {
                let matches = slot_t
                    .as_ref()
                    .map(|t| t.gender == key.0 && t.key.2 == key.1 && t.key.3 == key.2)
                    .unwrap_or(false);
                if matches {
                    item.textures.push(slot_t.take().unwrap().texture);
                }
            }
        }
        orphaned_textures.extend(textures.into_iter().flatten().map(|t| t.texture.file));

        // ---- Per-item findings and names
        for item in items.iter_mut() {
            item.textures.sort_by(|a, b| a.texture_letter.cmp(&b.texture_letter));
            if item.drawable_file.is_oversized {
                item.findings.push(Finding::new(
                    FindingCode::OversizedDrawable,
                    format!(
                        "Drawable is {:.2} MB, over FiveM's 16 MB streaming warning",
                        item.drawable_file.size_bytes as f64 / 1_048_576.0
                    ),
                ));
            }
            for tex in &item.textures {
                if tex.file.is_oversized {
                    item.findings.push(Finding::on(
                        FindingCode::OversizedTexture,
                        &tex.file.path,
                        format!(
                            "Texture '{}' is {:.2} MB, over FiveM's 16 MB streaming warning",
                            tex.file.filename,
                            tex.file.size_bytes as f64 / 1_048_576.0
                        ),
                    ));
                }
            }
            item.name = format!(
                "{} #{:03} ({})",
                item.slot.display_name(),
                item.drawable_index,
                item.gender.dlc_prefix()
            );
        }

        refresh_status(&mut items);
        crate::cloth::reindexer::sort_items(&mut items);
        (items, orphaned_textures)
    }

    pub fn summarise(items: &[ClothItem]) -> ScanSummary {
        let mut s = ScanSummary {
            total_drawables: items.len(),
            total_textures: 0,
            total_items: items.len(),
            total_size_bytes: 0,
            male_count: 0,
            female_count: 0,
            conflicts_count: 0,
            oversized_count: 0,
        };
        for item in items {
            s.total_textures += item.textures.len();
            s.total_size_bytes += item.drawable_file.size_bytes
                + item.textures.iter().map(|t| t.file.size_bytes).sum::<u64>();
            match item.gender {
                PedGender::Male => s.male_count += 1,
                PedGender::Female => s.female_count += 1,
                PedGender::Unknown => {}
            }
            if item.status == HealthStatus::Conflict {
                s.conflicts_count += 1;
            }
            if item.drawable_file.is_oversized || item.textures.iter().any(|t| t.file.is_oversized) {
                s.oversized_count += 1;
            }
        }
        s
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folders(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn female_folder_is_not_read_as_male() {
        assert_eq!(detect_gender("", &folders(&["female"])), Some(PedGender::Female));
        assert_eq!(detect_gender("", &folders(&["[female]", "pack"])), Some(PedGender::Female));
        assert_eq!(detect_gender("", &folders(&["male"])), Some(PedGender::Male));
        assert_eq!(detect_gender("", &folders(&["tops", "female_clothes"])), Some(PedGender::Female));
        assert_eq!(detect_gender("", &folders(&["stream"])), None);
    }

    #[test]
    fn ped_prefix_wins_over_folders() {
        assert_eq!(
            detect_gender("mp_f_freemode_01_mp_f_pack^", &folders(&["male"])),
            Some(PedGender::Female)
        );
    }

    #[test]
    fn parses_fivem_style_names() {
        let p = parse_drawable_name("mp_m_freemode_01_mp_m_oregon_uniforms^jbib_012_r.ydd").unwrap();
        assert_eq!(p.slot, ComponentSlot::Tops);
        assert_eq!(p.index, 12);
        assert_eq!(p.variant, "r");
        assert_eq!(p.collection, "mp_m_freemode_01_mp_m_oregon_uniforms^");

        let t = parse_texture_name("mp_m_freemode_01_mp_m_oregon_uniforms^jbib_diff_012_b_whi.ytd").unwrap();
        assert_eq!((t.slot, t.index, t.variant.as_str(), t.tex_type.as_str()), (ComponentSlot::Tops, 12, "b", "whi"));
        assert_eq!(t.collection, p.collection);
    }

    #[test]
    fn parses_props_without_variation() {
        let p = parse_drawable_name("p_head_003.ydd").unwrap();
        assert_eq!((p.slot, p.index, p.variant.as_str()), (ComponentSlot::PropHead, 3, ""));
        let t = parse_texture_name("p_head_diff_003_c.ytd").unwrap();
        assert_eq!((t.slot, t.index, t.variant.as_str(), t.tex_type.as_str()), (ComponentSlot::PropHead, 3, "c", ""));
    }

    #[test]
    fn parses_all_prop_anchors_and_first_person() {
        let p = parse_drawable_name("mp_f_freemode_01_p_pack^p_ph_l_hand_002.ydd").unwrap();
        assert_eq!((p.slot, p.index), (ComponentSlot::PropPhLeftHand, 2));
        assert_eq!(parse_drawable_name("p_lfoot_001.ydd").unwrap().slot, ComponentSlot::PropLeftFoot);
        assert_eq!(parse_drawable_name("p_unk2_000.ydd").unwrap().slot, ComponentSlot::PropPhRightHand);
        let fp = parse_drawable_name("jbib_004_u_1.ydd").unwrap();
        assert!(fp.first_person);
        assert_eq!((fp.slot, fp.index, fp.variant.as_str()), (ComponentSlot::Tops, 4, "u"));
        assert!(!parse_drawable_name("jbib_004_u.ydd").unwrap().first_person);
    }

    #[test]
    fn first_person_model_attaches_to_its_drawable() {
        let tmp = std::env::temp_dir().join(format!("ocs_fp_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let d = tmp.join("female");
        fs::create_dir_all(&d).unwrap();
        for f in ["jbib_000_u.ydd", "jbib_000_u_1.ydd", "jbib_diff_000_a_uni.ytd"] {
            fs::write(d.join(f), b"x").unwrap();
        }
        let res = ClothScanner::scan_directory(&tmp).unwrap();
        assert_eq!(res.items.len(), 1, "the _1 model is not a separate item");
        let item = &res.items[0];
        assert_eq!(item.gender, PedGender::Female);
        assert!(item.first_person_path.as_deref().unwrap().ends_with("jbib_000_u_1.ydd"));

        // "Add Male" on the same file forces the gender and still finds texture + _1.
        let added = ClothScanner::items_from_files(&[d.join("jbib_000_u.ydd").to_string_lossy().to_string()], PedGender::Male);
        assert_eq!(added.len(), 1);
        assert_eq!(added[0].gender, PedGender::Male);
        assert_eq!(added[0].textures.len(), 1);
        assert!(added[0].first_person_path.is_some());
        assert!(!added[0].has_finding(FindingCode::GenderGuessed));
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn rejects_unknown_codes() {
        assert!(parse_drawable_name("random_mesh.ydd").is_none());
        assert!(parse_drawable_name("abcd_000_u.ydd").is_none());
    }

    #[test]
    fn conflicting_drawables_keep_their_own_textures() {
        let tmp = std::env::temp_dir().join(format!("ocs_scan_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        for (dir, files) in [
            ("mod_a", ["jbib_000_u.ydd", "jbib_diff_000_a_uni.ytd"]),
            ("mod_b", ["jbib_000_u.ydd", "jbib_diff_000_a_uni.ytd"]),
        ] {
            let d = tmp.join("male").join(dir);
            fs::create_dir_all(&d).unwrap();
            for f in files {
                fs::write(d.join(f), b"x").unwrap();
            }
        }

        let res = ClothScanner::scan_directory(&tmp).unwrap();
        assert_eq!(res.items.len(), 2);
        for item in &res.items {
            assert_eq!(item.textures.len(), 1, "each mod keeps its own texture");
            let item_dir = Path::new(&item.drawable_file.path).parent().unwrap();
            let tex_dir = Path::new(&item.textures[0].file.path).parent().unwrap();
            assert_eq!(item_dir, tex_dir);
            assert_eq!(item.status, HealthStatus::Conflict);
            assert_eq!(item.gender, PedGender::Male);
        }
        assert_ne!(res.items[0].id, res.items[1].id, "ids must be unique");
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    #[ignore]
    fn scan_real_package() {
        let test_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../test_packages/oregon_emergency_uniforms");
        let res = ClothScanner::scan_directory(&test_dir).unwrap();
        println!("items={} textures={} male={} female={} orphaned={}",
            res.items.len(), res.summary.total_textures, res.summary.male_count,
            res.summary.female_count, res.orphaned_textures.len());
        assert!(!res.items.is_empty());

        // Texture checks through rage_bridge (mipmaps / resolution / readability).
        let mut items = res.items.clone();
        crate::cloth::textures::annotate(&mut items).unwrap();
        let mut counts = std::collections::BTreeMap::new();
        for f in items.iter().flat_map(|i| &i.findings) {
            *counts.entry(format!("{:?}", f.code)).or_insert(0) += 1;
        }
        println!("findings after texture check: {:?}", counts);
        assert!(!counts.contains_key("TextureUnreadable"), "every sample texture should decode");
    }
}
