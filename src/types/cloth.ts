export type PedGender = 'male' | 'female' | 'unknown';

export type ComponentSlot =
  | 'head'
  | 'mask'
  | 'hair'
  | 'upper'
  | 'lower'
  | 'bag'
  | 'feet'
  | 'accessories'
  | 'undershirt'
  | 'body_armor'
  | 'decals'
  | 'tops'
  | 'prop_head'
  | 'prop_eyes'
  | 'prop_ears'
  | 'prop_mouth'
  | 'prop_left_hand'
  | 'prop_right_hand'
  | 'prop_left_wrist'
  | 'prop_right_wrist'
  | 'prop_hip'
  | 'prop_left_foot'
  | 'prop_right_foot'
  | 'prop_ph_left_hand'
  | 'prop_ph_right_hand'
  | 'unknown';

/** Every slot with its game file prefix, in game order (components 0-11, then prop anchors 0-12). */
export const SLOT_INFO: { slot: ComponentSlot; code: string; name: string; id: number; prop: boolean }[] = [
  { slot: 'head', code: 'head', name: 'Head', id: 0, prop: false },
  { slot: 'mask', code: 'berd', name: 'Masks / Beards', id: 1, prop: false },
  { slot: 'hair', code: 'hair', name: 'Hair', id: 2, prop: false },
  { slot: 'upper', code: 'uppr', name: 'Arms / Torso', id: 3, prop: false },
  { slot: 'lower', code: 'lowr', name: 'Pants / Legs', id: 4, prop: false },
  { slot: 'bag', code: 'hand', name: 'Bags / Parachutes', id: 5, prop: false },
  { slot: 'feet', code: 'feet', name: 'Shoes', id: 6, prop: false },
  { slot: 'accessories', code: 'teef', name: 'Chains / Ties', id: 7, prop: false },
  { slot: 'undershirt', code: 'accs', name: 'Undershirts', id: 8, prop: false },
  { slot: 'body_armor', code: 'task', name: 'Body Armor', id: 9, prop: false },
  { slot: 'decals', code: 'decl', name: 'Decals', id: 10, prop: false },
  { slot: 'tops', code: 'jbib', name: 'Tops / Jackets', id: 11, prop: false },
  { slot: 'prop_head', code: 'p_head', name: 'Hats / Helmets', id: 0, prop: true },
  { slot: 'prop_eyes', code: 'p_eyes', name: 'Glasses', id: 1, prop: true },
  { slot: 'prop_ears', code: 'p_ears', name: 'Earrings', id: 2, prop: true },
  { slot: 'prop_mouth', code: 'p_mouth', name: 'Mouth', id: 3, prop: true },
  { slot: 'prop_left_hand', code: 'p_lhand', name: 'Left Hand', id: 4, prop: true },
  { slot: 'prop_right_hand', code: 'p_rhand', name: 'Right Hand', id: 5, prop: true },
  { slot: 'prop_left_wrist', code: 'p_lwrist', name: 'Watches', id: 6, prop: true },
  { slot: 'prop_right_wrist', code: 'p_rwrist', name: 'Bracelets', id: 7, prop: true },
  { slot: 'prop_hip', code: 'p_hip', name: 'Hip', id: 8, prop: true },
  { slot: 'prop_left_foot', code: 'p_lfoot', name: 'Left Foot', id: 9, prop: true },
  { slot: 'prop_right_foot', code: 'p_rfoot', name: 'Right Foot', id: 10, prop: true },
  { slot: 'prop_ph_left_hand', code: 'p_ph_l_hand', name: 'Left Hand Placeholder', id: 11, prop: true },
  { slot: 'prop_ph_right_hand', code: 'p_ph_r_hand', name: 'Right Hand Placeholder', id: 12, prop: true },
];

export const isPropSlot = (slot: ComponentSlot) => slot.startsWith('prop_');

/** ePedCompFlags. Props use the same bits for propFlags. */
export const DRAWABLE_FLAGS: { bit: number; name: string; hint: string }[] = [
  { bit: 1, name: 'BULKY', hint: 'Bulky clothing' },
  { bit: 2, name: 'JOB', hint: 'Job / uniform item' },
  { bit: 4, name: 'SUNNY', hint: 'Sunny weather' },
  { bit: 8, name: 'WET', hint: 'Wet weather' },
  { bit: 16, name: 'COLD', hint: 'Cold weather' },
  { bit: 32, name: 'NOT_IN_CAR', hint: 'Hidden in vehicles' },
  { bit: 64, name: 'BIKE_ONLY', hint: 'Only on bikes' },
  { bit: 128, name: 'NOT_INDOORS', hint: 'Hidden indoors' },
  { bit: 256, name: 'FIRE_RETARDENT', hint: 'Fire retardant' },
  { bit: 512, name: 'ARMOURED', hint: 'Armoured' },
  { bit: 1024, name: 'LIGHTLY_ARMOURED', hint: 'Lightly armoured' },
  { bit: 2048, name: 'HIGH_DETAIL', hint: 'High detail' },
  { bit: 4096, name: 'DEFAULT_HELMET', hint: 'Default helmet' },
  { bit: 8192, name: 'RANDOM_HELMET', hint: 'Random helmet' },
  { bit: 16384, name: 'SCRIPT_HELMET', hint: 'Script helmet' },
  { bit: 32768, name: 'FLIGHT_HELMET', hint: 'Flight helmet' },
  { bit: 65536, name: 'HIDE_IN_FIRST_PERSON', hint: 'Hidden in first person' },
  { bit: 131072, name: 'USE_PHYSICS_HAT_2', hint: 'Physics hat' },
  { bit: 262144, name: 'PILOT_HELMET', hint: 'Pilot helmet' },
  { bit: 524288, name: 'WET_MORE_WET', hint: 'Gets wetter' },
  { bit: 1048576, name: 'WET_LESS_WET', hint: 'Gets less wet' },
];

/** ePropRenderFlags (bitmask). */
export const RENDER_FLAGS: { bit: number; name: string }[] = [
  { bit: 1, name: 'PRF_ALPHA' },
  { bit: 2, name: 'PRF_DECAL' },
  { bit: 4, name: 'PRF_CUTOUT' },
];

/** Cloth / footstep sound names used by the base game. Any name can be typed. */
/** Every clothing audio preset the game knows (from CodeWalker's name table). */
export const AUDIO_OPTIONS = [
  'none',
  'cloth_upper_alien',
  'cloth_upper_ballistic_armour',
  'cloth_upper_bare',
  'cloth_upper_bikini_top',
  'cloth_upper_coat_scientist',
  'cloth_upper_cop',
  'cloth_upper_cop_vest',
  'cloth_upper_cop_vest_helmet',
  'cloth_upper_cotton',
  'cloth_upper_fireman',
  'cloth_upper_jacket_cotton',
  'cloth_upper_jacket_leather',
  'cloth_upper_jacket_puffy',
  'cloth_upper_jacket_suit',
  'cloth_upper_kifflom',
  'cloth_upper_leather',
  'cloth_upper_shirt_cotton_heavy',
  'cloth_upper_shirt_cotton_lite',
  'cloth_upper_shirt_leather',
  'cloth_upper_shirt_tee',
  'cloth_upper_spacesuit',
  'cloth_upper_swat',
  'cloth_upper_sweater',
  'cloth_upper_waterproof',
  'cloth_lower_ballistic_armour',
  'cloth_lower_bare',
  'cloth_lower_cop',
  'cloth_lower_cotton',
  'cloth_lower_extreme',
  'cloth_lower_fireman',
  'cloth_lower_fireman_lower',
  'cloth_lower_leather',
  'cloth_lower_pants_denim',
  'cloth_lower_pants_leather',
  'cloth_lower_pants_suit',
  'cloth_lower_pants_tight',
  'cloth_lower_shorts',
  'cloth_lower_skirt_long',
  'cloth_lower_skirt_short',
  'cloth_lower_swat',
  'cloth_lower_waterproof',
  'shoe_barefoot',
  'shoe_clown_shoes',
  'shoe_cowboy_boots',
  'shoe_dress_shoes',
  'shoe_flip_flops',
  'shoe_gold_shoes',
  'shoe_golf_shoes',
  'shoe_heavy_boots',
  'shoe_heels',
  'shoe_high_heels',
  'shoe_normal_heels',
  'shoe_rubber',
  'shoe_rubber_boots',
  'shoe_scuba_flippers',
  'shoe_silent',
  'shoe_trainers',
  'footsteps_generic',
  'cloth_backpack',
  'cloth_ballistic',
  'cloth_cop_belt',
  'cloth_default',
  'cloth_gas_mask',
  'cloth_heavy_bag',
  'cloth_rappel_parachute',
  'cloth_scuba',
  'cloth_tool_belt',
];

export interface ClothFile {
  path: string;
  filename: string;
  size_bytes: number;
  joaat_hash: number;
  joaat_hex: string;
  is_oversized: boolean;
}

export interface ClothTexture {
  file: ClothFile;
  texture_letter: string;
  texture_type: string;
  /** Original file when `file.path` is an optimised or converted copy. */
  source_path?: string | null;
  /** The user's name for this variant (editor only, not exported). */
  label?: string | null;
  /**
   * Linked source file (.psd / .pdn, or the image the texture was imported from). Baked into
   * `file` on request, when it is saved (see `source_updates`) and before export.
   */
  live_source?: string | null;
  /** Change stamp of `live_source` when it was last baked or imported. */
  live_baked_stamp?: number | null;
  /** A dummy texture: a placeholder that only holds its letter. */
  reserved?: boolean;
  /**
   * Textures with the same id (on different drawables) are linked copies: a change to one is
   * applied to all of them. Each drawable still exports its own file.
   */
  shared_id?: string | null;
}

export type HealthStatus = 'ready' | 'conflict' | 'warning' | 'missing_textures';

export type FindingCode =
  | 'slot_collision'
  | 'no_textures'
  | 'too_many_textures'
  | 'gender_guessed'
  | 'unrecognised_name'
  | 'oversized_drawable'
  | 'oversized_texture'
  | 'texture_no_mipmaps'
  | 'texture_too_large'
  | 'texture_unreadable'
  | 'missing_file';

export interface Finding {
  code: FindingCode;
  message: string;
  target?: string | null;
}

export interface ClothItem {
  id: string;
  name: string;
  label: string;
  gender: PedGender;
  slot: ComponentSlot;
  drawable_index: number;
  model_variation: string;
  drawable_file: ClothFile;
  textures: ClothTexture[];
  first_person_path: string | null;
  flags: number;
  /** Component [4] high heels, [2] hair shrink. Prop [0] hair scale (negative). */
  expression_mods: [number, number, number, number, number];
  audio: string;
  render_flags: number;
  status: HealthStatus;
  findings: Finding[];
  /** A .psd / .pdn / image shown on this drawable in the 3D viewport (preview only, never exported). */
  preview_source?: string | null;
  /** A dummy drawable: an invisible placeholder that only holds its slot number. */
  reserved?: boolean;
}

export interface ScanSummary {
  total_drawables: number;
  total_textures: number;
  total_items: number;
  total_size_bytes: number;
  male_count: number;
  female_count: number;
  conflicts_count: number;
  oversized_count: number;
}

export interface ScanResponse {
  items: ClothItem[];
  orphaned_textures: ClothFile[];
  summary: ScanSummary;
}

export type TattooZone =
  | 'ZONE_TORSO'
  | 'ZONE_HEAD'
  | 'ZONE_LEFT_ARM'
  | 'ZONE_RIGHT_ARM'
  | 'ZONE_LEFT_LEG'
  | 'ZONE_RIGHT_LEG';

export const TATTOO_ZONES: { zone: TattooZone; name: string }[] = [
  { zone: 'ZONE_TORSO', name: 'Torso' },
  { zone: 'ZONE_HEAD', name: 'Head' },
  { zone: 'ZONE_LEFT_ARM', name: 'Left arm' },
  { zone: 'ZONE_RIGHT_ARM', name: 'Right arm' },
  { zone: 'ZONE_LEFT_LEG', name: 'Left leg' },
  { zone: 'ZONE_RIGHT_LEG', name: 'Right leg' },
];

export interface Tattoo {
  id: string;
  name: string;
  image_path: string;
  zone: TattooZone;
  gender: 'male' | 'female' | 'both';
  kind: 'tattoo' | 'badge';
  uv_pos: [number, number];
  scale: [number, number];
  rotation: number;
}

export type ExportFormat = 'five_m_resource' | 'alt_v' | 'singleplayer_dlc' | 'raw_organized';

export interface ExportRequest {
  items: ClothItem[];
  tattoos: Tattoo[];
  target_folder: string;
  pack_name: string;
  format: ExportFormat;
  versioning?: boolean;
  export_destination?: string;
  project_name?: string;
  project_author?: string;
  project_description?: string;
}

export interface ExportResult {
  success: boolean;
  exported_files_count: number;
  output_path: string;
  message: string;
  warnings: string[];
}

export interface TextureInfo {
  name: string;
  width: number;
  height: number;
  mip_levels: number;
  format: string;
}

export interface TextureBudgetReport {
  file_path: string;
  filename: string;
  current_size_bytes: number;
  current_size_mb: number;
  exceeds_budget: boolean;
  textures: TextureInfo[];
  recommended_action: string;
}

export interface GeneratedTexture {
  path: string;
  size_bytes: number;
  textures: TextureInfo[];
}

export interface RecentProject {
  name: string;
  path: string;
  last_opened: number;
}

export const GTA_TEXTURE_FORMATS: { id: string; label: string }[] = [
  { id: 'bc7', label: 'BC7 (Best quality, recommended)' },
  { id: 'bc3', label: 'DXT5 / BC3 (Alpha)' },
  { id: 'bc1', label: 'DXT1 / BC1 (Opaque, smallest)' },
  { id: 'bc2', label: 'DXT3 / BC2 (Sharp alpha)' },
  { id: 'bc4', label: 'ATI1 / BC4 (Single channel)' },
  { id: 'bc5', label: 'ATI2 / BC5 (Normal maps)' },
  { id: 'rgba', label: 'A8B8G8R8 (Uncompressed RGBA)' },
  { id: 'bgra', label: 'A8R8G8B8 (Uncompressed BGRA)' },
];

export interface AppSettings {
  gta_path: string | null;
  default_max_dim: number;
  default_texture_format: string;
  default_export_format: ExportFormat;
  git_track_cache_binaries: boolean;
  auto_check_updates: boolean;
  /** What to do when a linked source file is saved. */
  source_updates: SourceUpdateMode;
  recent_projects: RecentProject[];
}

export type SourceUpdateMode = 'off' | 'ask' | 'on';

export interface UpdateCheckResult {
  current_version: string;
  latest_version: string;
  tag_name: string;
  update_available: boolean;
  release_name: string;
  release_notes: string;
  release_url: string;
  published_at: string | null;
  asset_name: string | null;
  asset_url: string | null;
  asset_size: number | null;
}

export interface ProjectSettings {
  pack_name: string;
  target_folder: string;
  format: ExportFormat;
  export_versioning?: boolean;
  export_destination?: string;
}

export interface Project {
  version: number;
  name?: string;
  author?: string;
  description?: string;
  recovery_mode?: boolean;
  items: ClothItem[];
  tattoos: Tattoo[];
  settings: Partial<ProjectSettings>;
}

