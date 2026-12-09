use super::joaat::{joaat_hash, joaat_hex};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PedGender {
    Male,
    Female,
    Unknown,
}

impl PedGender {
    pub fn dlc_prefix(&self) -> &'static str {
        match self {
            PedGender::Male => "mp_m_freemode_01",
            PedGender::Female => "mp_f_freemode_01",
            PedGender::Unknown => "unknown_ped",
        }
    }
}

/// Ped components 0-11 and prop anchors 0-12, named after the game's file prefixes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ComponentSlot {
    Head,        // 0 head
    Mask,        // 1 berd
    Hair,        // 2 hair
    Upper,       // 3 uppr
    Lower,       // 4 lowr
    Bag,         // 5 hand
    Feet,        // 6 feet
    Accessories, // 7 teef
    Undershirt,  // 8 accs
    BodyArmor,   // 9 task
    Decals,      // 10 decl
    Tops,        // 11 jbib
    PropHead,       // anchor 0 p_head
    PropEyes,       // anchor 1 p_eyes
    PropEars,       // anchor 2 p_ears
    PropMouth,      // anchor 3 p_mouth
    PropLeftHand,   // anchor 4 p_lhand
    PropRightHand,  // anchor 5 p_rhand
    PropLeftWrist,  // anchor 6 p_lwrist
    PropRightWrist, // anchor 7 p_rwrist
    PropHip,        // anchor 8 p_hip
    PropLeftFoot,   // anchor 9 p_lfoot
    PropRightFoot,  // anchor 10 p_rfoot
    PropPhLeftHand, // anchor 11 p_ph_l_hand
    PropPhRightHand, // anchor 12 p_ph_r_hand
    Unknown,
}

impl ComponentSlot {
    pub const ALL: [ComponentSlot; 25] = [
        ComponentSlot::Head,
        ComponentSlot::Mask,
        ComponentSlot::Hair,
        ComponentSlot::Upper,
        ComponentSlot::Lower,
        ComponentSlot::Bag,
        ComponentSlot::Feet,
        ComponentSlot::Accessories,
        ComponentSlot::Undershirt,
        ComponentSlot::BodyArmor,
        ComponentSlot::Decals,
        ComponentSlot::Tops,
        ComponentSlot::PropHead,
        ComponentSlot::PropEyes,
        ComponentSlot::PropEars,
        ComponentSlot::PropMouth,
        ComponentSlot::PropLeftHand,
        ComponentSlot::PropRightHand,
        ComponentSlot::PropLeftWrist,
        ComponentSlot::PropRightWrist,
        ComponentSlot::PropHip,
        ComponentSlot::PropLeftFoot,
        ComponentSlot::PropRightFoot,
        ComponentSlot::PropPhLeftHand,
        ComponentSlot::PropPhRightHand,
    ];

    pub fn code(&self) -> &'static str {
        match self {
            ComponentSlot::Head => "head",
            ComponentSlot::Mask => "berd",
            ComponentSlot::Hair => "hair",
            ComponentSlot::Upper => "uppr",
            ComponentSlot::Lower => "lowr",
            ComponentSlot::Bag => "hand",
            ComponentSlot::Feet => "feet",
            ComponentSlot::Accessories => "teef",
            ComponentSlot::Undershirt => "accs",
            ComponentSlot::BodyArmor => "task",
            ComponentSlot::Decals => "decl",
            ComponentSlot::Tops => "jbib",
            ComponentSlot::PropHead => "p_head",
            ComponentSlot::PropEyes => "p_eyes",
            ComponentSlot::PropEars => "p_ears",
            ComponentSlot::PropMouth => "p_mouth",
            ComponentSlot::PropLeftHand => "p_lhand",
            ComponentSlot::PropRightHand => "p_rhand",
            ComponentSlot::PropLeftWrist => "p_lwrist",
            ComponentSlot::PropRightWrist => "p_rwrist",
            ComponentSlot::PropHip => "p_hip",
            ComponentSlot::PropLeftFoot => "p_lfoot",
            ComponentSlot::PropRightFoot => "p_rfoot",
            ComponentSlot::PropPhLeftHand => "p_ph_l_hand",
            ComponentSlot::PropPhRightHand => "p_ph_r_hand",
            ComponentSlot::Unknown => "misc",
        }
    }

    /// Component id (0-11) for components, anchor id (0-12) for props.
    pub fn component_id(&self) -> u32 {
        match self {
            ComponentSlot::Head | ComponentSlot::PropHead => 0,
            ComponentSlot::Mask | ComponentSlot::PropEyes => 1,
            ComponentSlot::Hair | ComponentSlot::PropEars => 2,
            ComponentSlot::Upper | ComponentSlot::PropMouth => 3,
            ComponentSlot::Lower | ComponentSlot::PropLeftHand => 4,
            ComponentSlot::Bag | ComponentSlot::PropRightHand => 5,
            ComponentSlot::Feet | ComponentSlot::PropLeftWrist => 6,
            ComponentSlot::Accessories | ComponentSlot::PropRightWrist => 7,
            ComponentSlot::Undershirt | ComponentSlot::PropHip => 8,
            ComponentSlot::BodyArmor | ComponentSlot::PropLeftFoot => 9,
            ComponentSlot::Decals | ComponentSlot::PropRightFoot => 10,
            ComponentSlot::Tops | ComponentSlot::PropPhLeftHand => 11,
            ComponentSlot::PropPhRightHand => 12,
            ComponentSlot::Unknown => 99,
        }
    }

    pub fn is_prop(&self) -> bool {
        self.code().starts_with("p_")
    }

    pub fn display_name(&self) -> &'static str {
        match self {
            ComponentSlot::Head => "Head (0)",
            ComponentSlot::Mask => "Masks / Beards (1)",
            ComponentSlot::Hair => "Hair (2)",
            ComponentSlot::Upper => "Arms / Torso (3)",
            ComponentSlot::Lower => "Pants / Legs (4)",
            ComponentSlot::Bag => "Bags / Parachutes (5)",
            ComponentSlot::Feet => "Shoes / Feet (6)",
            ComponentSlot::Accessories => "Chains / Ties (7)",
            ComponentSlot::Undershirt => "Undershirts (8)",
            ComponentSlot::BodyArmor => "Body Armor (9)",
            ComponentSlot::Decals => "Decals / Emblems (10)",
            ComponentSlot::Tops => "Tops / Jackets (11)",
            ComponentSlot::PropHead => "Hats / Helmets (Prop 0)",
            ComponentSlot::PropEyes => "Glasses (Prop 1)",
            ComponentSlot::PropEars => "Earrings (Prop 2)",
            ComponentSlot::PropMouth => "Mouth (Prop 3)",
            ComponentSlot::PropLeftHand => "Left Hand (Prop 4)",
            ComponentSlot::PropRightHand => "Right Hand (Prop 5)",
            ComponentSlot::PropLeftWrist => "Watches (Prop 6)",
            ComponentSlot::PropRightWrist => "Bracelets (Prop 7)",
            ComponentSlot::PropHip => "Hip (Prop 8)",
            ComponentSlot::PropLeftFoot => "Left Foot (Prop 9)",
            ComponentSlot::PropRightFoot => "Right Foot (Prop 10)",
            ComponentSlot::PropPhLeftHand => "Left Hand Placeholder (Prop 11)",
            ComponentSlot::PropPhRightHand => "Right Hand Placeholder (Prop 12)",
            ComponentSlot::Unknown => "Unknown Asset",
        }
    }

    pub fn from_code(code: &str) -> Self {
        let code = code.to_ascii_lowercase();
        match code.as_str() {
            // The 2021 Durty Cloth Tool called anchors 11/12 p_unk1 / p_unk2.
            "p_unk1" => return ComponentSlot::PropPhLeftHand,
            "p_unk2" => return ComponentSlot::PropPhRightHand,
            _ => {}
        }
        Self::ALL
            .iter()
            .copied()
            .find(|s| s.code() == code)
            .unwrap_or(ComponentSlot::Unknown)
    }
}

/// What a finding is about, so the UI can offer the matching Fix action.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FindingCode {
    SlotCollision,
    NoTextures,
    TooManyTextures,
    GenderGuessed,
    UnrecognisedName,
    OversizedDrawable,
    OversizedTexture,
    TextureNoMipmaps,
    TextureTooLarge,
    TextureUnreadable,
    MissingFile,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Finding {
    pub code: FindingCode,
    pub message: String,
    /// For texture-level findings: the texture's current path.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
}

impl Finding {
    pub fn new(code: FindingCode, message: impl Into<String>) -> Self {
        Self { code, message: message.into(), target: None }
    }
    pub fn on(code: FindingCode, target: &str, message: impl Into<String>) -> Self {
        Self { code, message: message.into(), target: Some(target.to_string()) }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClothFile {
    /// Where the file is read from on export. May point at an optimised / edited copy.
    pub path: String,
    /// The file's target name in the pack (game naming), shown in the UI.
    pub filename: String,
    pub size_bytes: u64,
    /// JOAAT hash of the file name *without* extension (what the game hashes).
    pub joaat_hash: u32,
    pub joaat_hex: String,
    pub is_oversized: bool, // Exceeds 16MB streaming budget
}

impl ClothFile {
    pub fn rename(&mut self, new_filename: String) {
        let (hash, hex) = name_hash(&new_filename);
        self.filename = new_filename;
        self.joaat_hash = hash;
        self.joaat_hex = hex;
    }
}

/// JOAAT of a file name with its extension stripped.
pub fn name_hash(filename: &str) -> (u32, String) {
    let stem = match filename.rfind('.') {
        Some(i) => &filename[..i],
        None => filename,
    };
    (joaat_hash(stem), joaat_hex(stem))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClothTexture {
    pub file: ClothFile,
    pub texture_letter: String, // "a", "b", ...
    pub texture_type: String,   // "uni" (normal) or "whi" (skin); empty for props
    /// The original file when `file.path` points at an optimised or converted copy.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_path: Option<String>,
    /// The user's name for this texture variant (shown in the editor only, not exported).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// The linked source file (.psd / .pdn, or the image the texture was imported from). It
    /// is baked into `file` on request, when it is saved (per the app settings) and on export.
    /// The field keeps its old name so existing projects still load.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub live_source: Option<String>,
    /// `layered_image::stamp` of `live_source` when it was last baked or imported.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub live_baked_stamp: Option<u64>,
    /// A dummy texture: a placeholder that only holds its letter (see `reserved`).
    #[serde(default, skip_serializing_if = "is_false")]
    pub reserved: bool,
    /// Textures with the same id (on different drawables) are linked copies: the editor applies
    /// a change to one to all of them. Each drawable still exports its own file.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shared_id: Option<String>,
}

fn is_false(b: &bool) -> bool {
    !*b
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HealthStatus {
    Ready,
    Conflict,
    Warning,
    MissingTextures,
}

fn default_audio() -> String {
    "none".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClothItem {
    /// Stable unique id: the source drawable path. Never changes on re-index.
    pub id: String,
    pub name: String,
    /// Optional user label (Durty's "Name" field). Display only.
    #[serde(default)]
    pub label: String,
    pub gender: PedGender,
    pub slot: ComponentSlot,
    pub drawable_index: u32,
    pub model_variation: String, // "u" (normal) or "r" (skin); empty for props
    pub drawable_file: ClothFile,
    pub textures: Vec<ClothTexture>,
    /// First-person alternate model (`<name>_1.ydd`), components only.
    #[serde(default)]
    pub first_person_path: Option<String>,
    /// Component: ePedCompFlags. Prop: propFlags. Same bit meanings (BULKY = 1, ...).
    #[serde(default)]
    pub flags: u32,
    /// Component [4] = high-heel height (shoes), [2] = hair shrink (hair).
    /// Prop [0] = hair scale under the prop (negative, e.g. -0.5 for hats).
    #[serde(default)]
    pub expression_mods: [f32; 5],
    #[serde(default = "default_audio")]
    pub audio: String,
    /// Props only. Bit 0 = PRF_ALPHA, bit 1 = PRF_DECAL, bit 2 = PRF_CUTOUT.
    #[serde(default)]
    pub render_flags: u32,
    pub status: HealthStatus,
    #[serde(default)]
    pub findings: Vec<Finding>,
    /// A .psd / .pdn / image painted on this drawable in the 3D viewport, whatever texture is
    /// selected. Preview only: never baked or exported.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview_source: Option<String>,
    /// A dummy drawable: an invisible placeholder that only holds its slot number.
    #[serde(default, skip_serializing_if = "is_false")]
    pub reserved: bool,
}

pub const MAX_TEXTURES_PER_DRAWABLE: usize = 26;

impl ClothItem {
    pub fn has_skin(&self) -> bool {
        self.model_variation == "r"
    }

    pub fn has_finding(&self, code: FindingCode) -> bool {
        self.findings.iter().any(|f| f.code == code)
    }

    /// Rebuild display name and target file names from slot + drawable_index.
    /// Texture letters follow the current texture order (a, b, c, ...).
    pub fn rebuild_names(&mut self) {
        let code = self.slot.code();
        let idx = self.drawable_index;
        let is_prop = self.slot.is_prop();
        if is_prop {
            self.model_variation.clear();
            self.first_person_path = None;
        } else if self.model_variation != "r" {
            self.model_variation = "u".to_string();
        }

        let known = self.slot != ComponentSlot::Unknown;
        if known {
            let drawable_name = if is_prop {
                format!("{}_{:03}.ydd", code, idx)
            } else {
                format!("{}_{:03}_{}.ydd", code, idx, self.model_variation)
            };
            self.drawable_file.rename(drawable_name);
        }

        let tex_type = if self.has_skin() { "whi" } else { "uni" };
        for (i, tex) in self.textures.iter_mut().enumerate() {
            tex.texture_letter = ((b'a' + (i as u8).min(25)) as char).to_string();
            tex.texture_type = if is_prop { String::new() } else { tex_type.to_string() };
            if known {
                let name = if is_prop {
                    format!("{}_diff_{:03}_{}.ytd", code, idx, tex.texture_letter)
                } else {
                    format!("{}_diff_{:03}_{}_{}.ytd", code, idx, tex.texture_letter, tex.texture_type)
                };
                tex.file.rename(name);
            }
        }

        self.name = format!("{} #{:03} ({})", self.slot.display_name(), idx, self.gender.dlc_prefix());
    }
}

/// Recompute collisions, the texture-count finding and health status for every item.
/// Items with an unrecognised slot never collide (their index is meaningless).
pub fn refresh_status(items: &mut [ClothItem]) {
    let mut counts: HashMap<(PedGender, ComponentSlot, u32), usize> = HashMap::new();
    for item in items.iter() {
        if item.slot != ComponentSlot::Unknown {
            *counts.entry((item.gender, item.slot, item.drawable_index)).or_insert(0) += 1;
        }
    }

    for item in items.iter_mut() {
        item.findings.retain(|f| {
            !matches!(f.code, FindingCode::SlotCollision | FindingCode::NoTextures | FindingCode::TooManyTextures)
        });
        if item.slot != ComponentSlot::Unknown {
            item.findings.retain(|f| f.code != FindingCode::UnrecognisedName);
        }

        let count = if item.slot == ComponentSlot::Unknown {
            0
        } else {
            counts.get(&(item.gender, item.slot, item.drawable_index)).copied().unwrap_or(0)
        };
        if count > 1 {
            item.findings.insert(
                0,
                Finding::new(
                    FindingCode::SlotCollision,
                    format!("{} items share {} #{:03}", count, item.slot.display_name(), item.drawable_index),
                ),
            );
        }
        if item.textures.is_empty() {
            item.findings.push(Finding::new(FindingCode::NoTextures, "No texture (.ytd) for this drawable"));
        } else if item.textures.len() > MAX_TEXTURES_PER_DRAWABLE {
            item.findings.push(Finding::new(
                FindingCode::TooManyTextures,
                format!(
                    "{} textures; the game supports at most {} (a-z)",
                    item.textures.len(),
                    MAX_TEXTURES_PER_DRAWABLE
                ),
            ));
        }
        // Drop texture findings that point at textures no longer attached (keep MissingFile targets for drawables/1P).
        let paths: Vec<&str> = item.textures.iter().map(|t| t.file.path.as_str()).collect();
        item.findings.retain(|f| {
            if f.code == FindingCode::MissingFile {
                return true;
            }
            match &f.target {
                Some(t) => paths.contains(&t.as_str()),
                None => true,
            }
        });

        item.status = if count > 1 {
            HealthStatus::Conflict
        } else if item.textures.is_empty() {
            HealthStatus::MissingTextures
        } else if !item.findings.is_empty() {
            HealthStatus::Warning
        } else {
            HealthStatus::Ready
        };
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanSummary {
    pub total_drawables: usize,
    pub total_textures: usize,
    pub total_items: usize,
    pub total_size_bytes: u64,
    pub male_count: usize,
    pub female_count: usize,
    pub conflicts_count: usize,
    pub oversized_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanResponse {
    pub items: Vec<ClothItem>,
    pub orphaned_textures: Vec<ClothFile>,
    pub summary: ScanSummary,
}

/// A tattoo / badge overlay (FiveM `PedDecorationCollection` preset).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Tattoo {
    pub id: String,
    pub name: String,
    /// PNG / JPG / BMP / TGA or an existing .ytd.
    pub image_path: String,
    /// ZONE_TORSO, ZONE_HEAD, ZONE_LEFT_ARM, ZONE_RIGHT_ARM, ZONE_LEFT_LEG, ZONE_RIGHT_LEG
    pub zone: String,
    /// "male", "female" or "both"
    pub gender: String,
    /// "tattoo" or "badge"
    #[serde(default = "default_tattoo_kind")]
    pub kind: String,
    pub uv_pos: [f32; 2],
    pub scale: [f32; 2],
    #[serde(default)]
    pub rotation: f32,
}

fn default_tattoo_kind() -> String {
    "tattoo".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportRequest {
    pub items: Vec<ClothItem>,
    #[serde(default)]
    pub tattoos: Vec<Tattoo>,
    pub target_folder: String,
    pub pack_name: String,
    pub format: ExportFormat,
    /// When true, export into v1/, v2/, ... subfolders inside the destination (auto-migrating an existing direct export to v1/).
    #[serde(default)]
    pub versioning: bool,
    /// Subfolder name inside `target_folder` (defaults to sanitized `pack_name`).
    #[serde(default)]
    pub export_destination: Option<String>,
    #[serde(default)]
    pub project_name: Option<String>,
    #[serde(default)]
    pub project_author: Option<String>,
    #[serde(default)]
    pub project_description: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ExportFormat {
    #[serde(rename = "five_m_resource")]
    FiveMResource,
    #[serde(rename = "alt_v")]
    AltV,
    #[serde(rename = "singleplayer_dlc")]
    SingleplayerDlc,
    #[serde(rename = "raw_organized")]
    RawOrganized,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportResult {
    pub success: bool,
    pub exported_files_count: usize,
    pub output_path: String,
    pub message: String,
    pub warnings: Vec<String>,
}

/// Saved WardrobeV project file (`.wvproj`).
/// `settings` holds UI-owned options (pack name, format, versioning, ...).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Project {
    pub version: u32,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub description: String,
    /// True on the FiveM-adjusted recovery copy written inside an export folder.
    #[serde(default)]
    pub recovery_mode: bool,
    pub items: Vec<ClothItem>,
    #[serde(default)]
    pub tattoos: Vec<Tattoo>,
    #[serde(default)]
    pub settings: serde_json::Value,
}

pub const PROJECT_VERSION: u32 = 1;

/// Test helper: an item at `path` with one texture per letter.
#[cfg(test)]
pub fn test_item(path: &str, gender: PedGender, slot: ComponentSlot, index: u32, variation: &str, letters: &[&str]) -> ClothItem {
    let file = |p: &str| ClothFile {
        path: p.to_string(),
        filename: p.rsplit('/').next().unwrap().to_string(),
        size_bytes: 1,
        joaat_hash: 0,
        joaat_hex: String::new(),
        is_oversized: false,
    };
    ClothItem {
        id: path.to_string(),
        name: String::new(),
        label: String::new(),
        gender,
        slot,
        drawable_index: index,
        model_variation: variation.to_string(),
        drawable_file: file(path),
        textures: letters
            .iter()
            .map(|l| ClothTexture {
                file: file(&format!("{}_{}.ytd", path, l)),
                texture_letter: l.to_string(),
                texture_type: "uni".to_string(),
                source_path: None,
                label: None,
                live_source: None,
                live_baked_stamp: None,
                reserved: false,
                shared_id: None,
            })
            .collect(),
        first_person_path: None,
        flags: 0,
        expression_mods: [0.0; 5],
        audio: "none".to_string(),
        render_flags: 0,
        status: HealthStatus::Ready,
        findings: vec![],
        preview_source: None,
        reserved: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn export_format_wire_names_match_frontend() {
        for (fmt, wire) in [
            (ExportFormat::FiveMResource, "five_m_resource"),
            (ExportFormat::AltV, "alt_v"),
            (ExportFormat::SingleplayerDlc, "singleplayer_dlc"),
            (ExportFormat::RawOrganized, "raw_organized"),
        ] {
            assert_eq!(serde_json::to_string(&fmt).unwrap(), format!("\"{}\"", wire));
            let back: ExportFormat = serde_json::from_str(&format!("\"{}\"", wire)).unwrap();
            assert_eq!(back, fmt);
        }
    }

    #[test]
    fn name_hash_ignores_extension() {
        assert_eq!(name_hash("jbib_000_u.ydd").0, joaat_hash("jbib_000_u"));
    }

    #[test]
    fn all_thirteen_prop_anchors_round_trip() {
        let props: Vec<_> = ComponentSlot::ALL.iter().filter(|s| s.is_prop()).collect();
        assert_eq!(props.len(), 13);
        for (anchor, slot) in props.iter().enumerate() {
            assert_eq!(slot.component_id(), anchor as u32);
            assert_eq!(ComponentSlot::from_code(slot.code()), **slot);
        }
        assert_eq!(ComponentSlot::from_code("p_unk1"), ComponentSlot::PropPhLeftHand);
    }
}
