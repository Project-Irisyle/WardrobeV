pub mod cloth;

use cloth::settings::{self, AppSettings};
use cloth::textures::{self, GeneratedTexture};
use cloth::{
    bridge, name_hash, refresh_status, ClothExporter, ClothFile, ClothItem,
    ClothReindexer, ClothScanner, ClothTexture, ExportRequest, ExportResult, GameDetectionResult,
    GameExtractor, PedGender, Project, ScanResponse, TextureBudgetReport, TextureOptimizer,
    PROJECT_VERSION,
};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;

const BUDGET_BYTES: u64 = 16 * 1024 * 1024;

#[tauri::command]
fn reveal_in_explorer(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    #[cfg(windows)]
    {
        if p.is_file() {
            std::process::Command::new("explorer")
                .args(["/select,", &path])
                .spawn()
                .map_err(|e| format!("Failed to open Explorer: {}", e))?;
            return Ok(());
        }
        let dir = if p.is_dir() {
            p
        } else {
            p.parent().filter(|d| d.is_dir()).ok_or_else(|| format!("Path not found: {}", path))?
        };
        std::process::Command::new("explorer")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {}", e))?;
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        let dir = if p.is_dir() { p } else { p.parent().unwrap_or(p) };
        std::process::Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("Failed to open folder: {}", e))?;
        Ok(())
    }
}

#[tauri::command]
fn select_folder() -> Option<String> {
    rfd::FileDialog::new()
        .set_title("Select GTA V Clothing Folder")
        .pick_folder()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn select_gta_directory() -> Option<String> {
    rfd::FileDialog::new()
        .set_title("Select Grand Theft Auto V Installation Folder")
        .pick_folder()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn check_game_installation() -> GameDetectionResult {
    let keys_cached = GameExtractor::get_cache_dir().join("keys").join("gtav_aes_key.dat").exists();
    let base_ped_extracted = GameExtractor::is_base_ped_cached();
    let saved_gta = settings::load()
        .gta_path
        .map(PathBuf::from)
        .filter(|p| GameExtractor::is_game_dir(p));

    match saved_gta.or_else(GameExtractor::detect_game_directory) {
        Some(game_dir) => GameDetectionResult {
            found: true,
            game_path: Some(game_dir.to_string_lossy().to_string()),
            exe_path: Some(game_dir.join("GTA5.exe").to_string_lossy().to_string()),
            keys_extracted: keys_cached,
            base_ped_extracted,
            message: format!("GTA V detected at: {}", game_dir.display()),
        },
        None => GameDetectionResult {
            found: false,
            game_path: None,
            exe_path: None,
            keys_extracted: keys_cached,
            base_ped_extracted,
            message: "GTA V installation was not automatically detected. Please locate your GTA V folder.".to_string(),
        },
    }
}

#[tauri::command]
async fn extract_base_game_assets(custom_path: Option<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let game_dir = match custom_path {
            Some(p) => PathBuf::from(p),
            None => GameExtractor::detect_game_directory()
                .ok_or("No GTA V folder found. Please select your GTA V directory.")?,
        };
        if !GameExtractor::is_game_dir(&game_dir) {
            return Err(format!(
                "{} is not a complete GTA V (Legacy) install: GTA5.exe or a valid x64v.rpf is missing",
                game_dir.display()
            ));
        }
        let out = GameExtractor::extract_base_peds(&game_dir)?;
        let mut s = settings::load();
        s.gta_path = Some(game_dir.to_string_lossy().to_string());
        let _ = settings::save(&s);
        Ok(format!("Extracted base ped assets successfully to: {}", out.display()))
    })
    .await
    .map_err(|e| format!("Failed to run extraction task: {}", e))?
}

#[tauri::command]
fn pick_fivem_manifest() -> Option<String> {
    rfd::FileDialog::new()
        .set_title("Select FiveM Resource Manifest (fxmanifest.lua / __resource.lua)")
        .add_filter("FiveM Resource Manifest", &["lua"])
        .pick_file()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
async fn import_fivem_resource(
    resource_dir: String,
    project_dir: Option<String>,
    copy_into_cache: bool,
) -> Result<cloth::resource_importer::ResourceImportResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = Path::new(&resource_dir);
        let dir = if p.is_file() {
            let fname = p.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_ascii_lowercase();
            if fname != "fxmanifest.lua" && fname != "__resource.lua" {
                return Err(format!(
                    "Please select fxmanifest.lua or __resource.lua (got '{}').",
                    p.file_name().and_then(|n| n.to_str()).unwrap_or_default()
                ));
            }
            p.parent().ok_or("Could not determine resource folder from manifest path")?
        } else {
            p
        };
        cloth::resource_importer::import_fivem_resource(
            dir,
            project_dir.as_deref().map(Path::new),
            copy_into_cache,
        )
    })
    .await
    .map_err(|e| format!("Resource import task failed: {}", e))?
}

/// Scan a folder, then (best effort) check every texture's mipmaps and resolution.
#[tauri::command]
async fn scan_cloth_folder(path: String) -> Result<ScanResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut res = ClothScanner::scan_directory(&path)?;
        cloth::reserved::mark(&mut res.items);
        let _ = textures::annotate(&mut res.items);
        res.summary = ClothScanner::summarise(&res.items);
        Ok(res)
    })
    .await
    .map_err(|e| format!("Scan task failed: {}", e))?
}

/// `.ytd` plus every importable image extension, for file picker filters.
fn textures_and_images() -> Vec<&'static str> {
    let mut exts = vec!["ytd"];
    exts.extend_from_slice(textures::IMAGE_EXTENSIONS);
    exts
}

/// Native file picker. `kind`: "ydd", "ytd", "source" (one .psd / .pdn / image), "replace" (one
/// .ytd or image) or "image".
#[tauri::command]
fn pick_files(kind: String) -> Vec<String> {
    let dialog = rfd::FileDialog::new();
    if kind == "source" {
        let mut all = vec!["psd", "psb", "pdn"];
        all.extend_from_slice(textures::IMAGE_EXTENSIONS);
        return dialog
            .set_title("Choose a source file")
            .add_filter("Source files", &all)
            .add_filter("Layered images", &["psd", "psb", "pdn"])
            .add_filter("Images", textures::IMAGE_EXTENSIONS)
            .pick_file()
            .map(|p| vec![p.to_string_lossy().to_string()])
            .unwrap_or_default();
    }
    if kind == "replace" {
        return dialog
            .set_title("Replace texture")
            .add_filter("Textures", &textures_and_images())
            .add_filter("Texture dictionaries", &["ytd"])
            .add_filter("Images", textures::IMAGE_EXTENSIONS)
            .pick_file()
            .map(|p| vec![p.to_string_lossy().to_string()])
            .unwrap_or_default();
    }
    let dialog = match kind.as_str() {
        "ydd" => dialog.set_title("Add drawables").add_filter("Drawables", &["ydd"]),
        "ytd" => dialog
            .set_title("Add textures")
            .add_filter("Textures", &textures_and_images())
            .add_filter("Texture dictionaries", &["ytd"])
            .add_filter("Images", textures::IMAGE_EXTENSIONS),
        _ => dialog
            .set_title("Choose image")
            .add_filter("Images", &["png", "jpg", "jpeg", "bmp", "tga", "ytd"]),
    };
    dialog
        .pick_files()
        .unwrap_or_default()
        .into_iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect()
}

#[tauri::command]
fn pick_project_file(save: bool, default_name: Option<String>) -> Option<String> {
    let picked = if save {
        rfd::FileDialog::new()
            .add_filter("WardrobeV project", &["wvproj"])
            .set_title("Save project")
            .set_file_name(default_name.unwrap_or_else(|| "project.wvproj".to_string()))
            .save_file()
    } else {
        rfd::FileDialog::new()
            .add_filter("WardrobeV project", &["wvproj"])
            .set_title("Open project")
            .pick_file()
    };
    picked.map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn pick_grzy_project_file() -> Option<String> {
    rfd::FileDialog::new()
        .set_title("Select grzyClothTool Project File (autosave.json)")
        .add_filter("grzyClothTool project", &["json"])
        .pick_file()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
async fn convert_grzy_project(
    grzy_json_path: String,
    new_root_dir: String,
) -> Result<cloth::grzy_converter::GrzyConversionResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let res = cloth::grzy_converter::convert_grzy_project(Path::new(&grzy_json_path), Path::new(&new_root_dir))?;
        write_project(res.path.clone(), res.project.clone())?;
        Ok(res)
    })
    .await
    .map_err(|e| format!("Conversion task failed: {}", e))?
}

/// If WardrobeV was launched by double-clicking a `.wvproj` file, return its path.
#[tauri::command]
fn get_launch_file() -> Option<String> {
    std::env::args().skip(1).find(|arg| {
        arg.to_ascii_lowercase().ends_with(".wvproj") && Path::new(arg).is_file()
    })
}

/// Durty-style Add Male / Add Female: append chosen drawables (with their textures
/// and first-person models) to the project, skipping ones already in it.
#[tauri::command]
async fn add_drawables(paths: Vec<String>, gender: PedGender, items: Vec<ClothItem>) -> Result<Vec<ClothItem>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut items = items;
        let existing: std::collections::HashSet<String> = items.iter().map(|i| i.id.clone()).collect();
        let mut added: Vec<ClothItem> = ClothScanner::items_from_files(&paths, gender)
            .into_iter()
            .filter(|i| !existing.contains(&i.id))
            .collect();
        cloth::reserved::mark(&mut added);
        let _ = textures::annotate(&mut added);
        items.extend(added);
        refresh_status(&mut items);
        cloth::reindexer::sort_items(&mut items);
        Ok(items)
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

/// Attach extra .ytd files to one item (they get the next texture letters).
#[tauri::command]
async fn attach_textures(items: Vec<ClothItem>, item_id: String, paths: Vec<String>) -> Result<Vec<ClothItem>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut items = items;
        let item = items.iter_mut().find(|i| i.id == item_id).ok_or("Item not found")?;
        for p in paths {
            if item.textures.iter().any(|t| t.file.path == p) {
                continue;
            }
            let path = Path::new(&p);
            let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("texture.ytd").to_string();
            let size = fs::metadata(path).map_err(|e| format!("{}: {}", p, e))?.len();
            item.textures.push(ClothTexture {
                file: cloth::scanner::make_file(path, &name, size),
                texture_letter: String::new(),
                texture_type: String::new(),
                source_path: None,
                label: None,
                live_source: None,
                live_baked_stamp: None,
                reserved: cloth::reserved::is_reserved_texture(path),
                shared_id: None,
            });
        }
        item.rebuild_names();
        let mut one = vec![item.clone()];
        let _ = textures::annotate(&mut one);
        *item = one.remove(0);
        refresh_status(&mut items);
        Ok(items)
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

/// New dummy drawables (invisible placeholders that hold a slot number) at `indices`, each
/// with one dummy texture, written into the project's Cache/drawables.
#[tauri::command]
fn create_dummy_drawables(
    gender: PedGender,
    slot: cloth::ComponentSlot,
    indices: Vec<u32>,
    project_dir: Option<String>,
) -> Result<Vec<ClothItem>, String> {
    let cache = project_dir.map(|d| PathBuf::from(d).join("Cache").join("drawables"));
    indices
        .into_iter()
        .map(|i| cloth::reserved::new_drawable(gender, slot, i, cache.as_deref()))
        .collect()
}

/// New dummy textures (placeholders that hold a texture letter).
#[tauri::command]
fn create_dummy_textures(count: u32, project_dir: Option<String>) -> Result<Vec<ClothTexture>, String> {
    let cache = project_dir.map(|d| PathBuf::from(d).join("Cache").join("drawables"));
    (0..count.max(1)).map(|_| cloth::reserved::new_texture(cache.as_deref())).collect()
}

/// Re-check texture mipmaps / resolution for the given items.
#[tauri::command]
async fn annotate_items(items: Vec<ClothItem>) -> Result<Vec<ClothItem>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut items = items;
        textures::annotate(&mut items)?;
        Ok(items)
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

/// Fix action: downscale to `max_dim`, convert to `format` (defaults to BC7), and regenerate mipmaps into a new file.
#[tauri::command]
async fn optimise_texture(
    path: String,
    max_dim: Option<u32>,
    format: Option<String>,
    project_dir: Option<String>,
) -> Result<GeneratedTexture, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let cache = project_dir.map(|d| PathBuf::from(d).join("Cache").join("drawables"));
        let fmt = format.unwrap_or_else(|| "bc7".to_string());
        textures::optimise(&path, max_dim.unwrap_or(textures::MAX_RECOMMENDED_DIM), &fmt, cache.as_deref())
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

/// Convert a PNG / JPG / DDS / TGA / BMP into a new single-texture .ytd.
#[tauri::command]
async fn import_image_texture(
    path: String,
    max_dim: Option<u32>,
    format: Option<String>,
    project_dir: Option<String>,
) -> Result<GeneratedTexture, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let cache = project_dir.map(|d| PathBuf::from(d).join("Cache").join("drawables"));
        let fmt = format.unwrap_or_else(|| "bc7".to_string());
        textures::import_image(&path, max_dim.unwrap_or(textures::MAX_RECOMMENDED_DIM), &fmt, cache.as_deref())
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

/// Change stamp of a source file (changes whenever it is saved).
#[tauri::command]
fn source_file_stamp(path: String) -> Result<u64, String> {
    cloth::layered_image::stamp(Path::new(&path))
}

/// Change stamps of several source files; null for one that can't be read.
#[tauri::command]
fn source_file_stamps(paths: Vec<String>) -> Vec<Option<u64>> {
    paths.iter().map(|p| cloth::layered_image::stamp(Path::new(p)).ok()).collect()
}

/// A flattened PSD / PDN or an image as a PNG data URL, at most `max_dim` pixels on its longer side.
#[tauri::command]
async fn source_file_preview(path: String, max_dim: Option<u32>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use base64::Engine;
        let img = textures::decode_source(&path)?;
        let img = cloth::layered_image::downscale(img, max_dim.unwrap_or(2048));
        let png = cloth::layered_image::encode_png(&img)?;
        Ok(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png)))
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

/// Bake a source file into a new .ytd (keeping `original_path`'s other maps when it is a .ytd).
#[tauri::command]
async fn bake_source_file(
    source: String,
    original_path: Option<String>,
    max_dim: Option<u32>,
    format: Option<String>,
    project_dir: Option<String>,
) -> Result<(GeneratedTexture, u64), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let stamp = cloth::layered_image::stamp(Path::new(&source))?;
        let cache = project_dir.map(|d| PathBuf::from(d).join("Cache").join("drawables"));
        let fmt = format.unwrap_or_else(|| "bc7".to_string());
        let max = max_dim.unwrap_or(textures::MAX_RECOMMENDED_DIM);
        let baked = textures::bake_source(&source, original_path.as_deref(), max, &fmt, cache.as_deref())?;
        Ok((baked, stamp))
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

/// Convert all textures in a `.ytd` to a target GTA V pixel format (bc7, bc3, bc2, bc1, bc4, bc5, rgba, bgra).
#[tauri::command]
async fn convert_texture_format(
    path: String,
    format: String,
    project_dir: Option<String>,
) -> Result<GeneratedTexture, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let cache = project_dir.map(|d| PathBuf::from(d).join("Cache").join("drawables"));
        textures::convert_format(&path, &format, cache.as_deref())
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

/// Image or .ytd as a PNG data URL (texture thumbnails, tattoo previews).
#[tauri::command]
async fn image_data_url(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || textures::to_data_url(&path))
        .await
        .map_err(|e| format!("Task failed: {}", e))?
}

fn relativize(base: &Path, raw: &str) -> String {
    let p = Path::new(raw);
    if let Ok(rel) = p.strip_prefix(base) {
        return rel.to_string_lossy().replace('\\', "/");
    }
    raw.to_string()
}

fn absolutize(base: &Path, raw: &str) -> String {
    let p = Path::new(raw);
    if p.is_relative() && !raw.is_empty() {
        return base.join(p).to_string_lossy().to_string();
    }
    raw.to_string()
}

fn rewrite_project_paths(project: &mut Project, base: &Path, to_relative: bool) {
    let conv = |s: &str| if to_relative { relativize(base, s) } else { absolutize(base, s) };
    for item in &mut project.items {
        item.drawable_file.path = conv(&item.drawable_file.path);
        if let Some(fp) = &mut item.first_person_path {
            *fp = conv(fp);
        }
        for t in &mut item.textures {
            t.file.path = conv(&t.file.path);
            if let Some(src) = &mut t.source_path {
                *src = conv(src);
            }
            if let Some(live) = &mut t.live_source {
                *live = conv(live);
            }
        }
        if let Some(preview) = &mut item.preview_source {
            *preview = conv(preview);
        }
    }
    for tat in &mut project.tattoos {
        tat.image_path = conv(&tat.image_path);
    }
}

#[derive(serde::Serialize)]
struct CreatedProject {
    path: String,
    project: Project,
}

#[tauri::command]
fn create_project_workspace(
    root_dir: String,
    name: String,
    author: String,
    description: String,
    pack_name: String,
    format: cloth::ExportFormat,
    export_versioning: bool,
) -> Result<CreatedProject, String> {
    let safe = cloth::exporter::sanitize_pack_name(&pack_name).or_else(|_| cloth::exporter::sanitize_pack_name(&name))?;
    let root = PathBuf::from(&root_dir);
    fs::create_dir_all(root.join("Cache").join("drawables")).map_err(|e| e.to_string())?;
    fs::create_dir_all(root.join("Cache").join("tattoos")).map_err(|e| e.to_string())?;
    fs::create_dir_all(root.join("Exports")).map_err(|e| e.to_string())?;

    let project_file = root.join(format!("{}.wvproj", safe));
    let project_path = project_file.to_string_lossy().to_string();
    let project = Project {
        version: PROJECT_VERSION,
        name: if name.trim().is_empty() { safe.clone() } else { name.trim().to_string() },
        author: author.trim().to_string(),
        description: description.trim().to_string(),
        recovery_mode: false,
        items: Vec::new(),
        tattoos: Vec::new(),
        settings: serde_json::json!({
            "pack_name": safe,
            "target_folder": root.join("Exports").to_string_lossy().to_string(),
            "format": format,
            "export_versioning": export_versioning,
            "export_destination": safe,
        }),
    };
    write_project(project_path.clone(), project.clone())?;
    Ok(CreatedProject { path: project_path, project })
}

/// Save the project. Files it uses from outside its folder are first copied into the
/// project's Cache/; the returned `(old, new)` path pairs tell the editor to use the copies.
#[tauri::command]
async fn save_project(path: String, project: Project) -> Result<Vec<(String, String)>, String> {
    // Copying files into Cache/ can take a while: keep it off the main thread.
    tauri::async_runtime::spawn_blocking(move || write_project(path, project))
        .await
        .map_err(|e| format!("Save task failed: {}", e))?
}

fn write_project(path: String, project: Project) -> Result<Vec<(String, String)>, String> {
    let mut project = project;
    project.version = PROJECT_VERSION;
    let mut moved = Vec::new();
    if let Some(parent) = Path::new(&path).parent() {
        let _ = fs::create_dir_all(parent);
        if !project.recovery_mode {
            moved = cloth::project_cache::adopt_external_files(&mut project, parent)?;
        }
        rewrite_project_paths(&mut project, parent, true);
    }
    let json = serde_json::to_string_pretty(&project).map_err(|e| e.to_string())?;
    // Write to a temp file first so a failed save never truncates the existing project.
    let tmp = format!("{}.tmp", path);
    fs::write(&tmp, json).map_err(|e| format!("Failed to write {}: {}", tmp, e))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Failed to save {}: {}", path, e))?;
    if !project.recovery_mode {
        let label = if project.name.is_empty() {
            Path::new(&path).file_stem().and_then(|s| s.to_str()).unwrap_or("Project").to_string()
        } else {
            project.name.clone()
        };
        settings::record_recent(&label, &path);
    }
    Ok(moved)
}

#[tauri::command]
fn load_project(path: String) -> Result<Project, String> {
    let text = fs::read_to_string(&path).map_err(|e| format!("{}: {}", path, e))?;
    let mut project: Project = serde_json::from_str(&text).map_err(|e| format!("Not a valid project file: {}", e))?;
    if project.version > PROJECT_VERSION {
        return Err(format!(
            "This project was saved by a newer version (format {}). Update WardrobeV to open it.",
            project.version
        ));
    }
    if let Some(parent) = Path::new(&path).parent() {
        rewrite_project_paths(&mut project, parent, false);
    }
    textures::check_missing_files(&mut project.items);
    if !project.recovery_mode {
        let label = if project.name.is_empty() {
            Path::new(&path).file_stem().and_then(|s| s.to_str()).unwrap_or("Project").to_string()
        } else {
            project.name.clone()
        };
        settings::record_recent(&label, &path);
    }
    Ok(project)
}

#[tauri::command]
fn recover_project(recovery_file: String, new_root_dir: String) -> Result<CreatedProject, String> {
    let mut project = load_project(recovery_file.clone())?;
    let root = PathBuf::from(&new_root_dir);
    let drawables_cache = root.join("Cache").join("drawables");
    let tattoos_cache = root.join("Cache").join("tattoos");
    let exports_dir = root.join("Exports");
    fs::create_dir_all(&drawables_cache).map_err(|e| e.to_string())?;
    fs::create_dir_all(&tattoos_cache).map_err(|e| e.to_string())?;
    fs::create_dir_all(&exports_dir).map_err(|e| e.to_string())?;

    let copy_unique = |src: &str, dest_dir: &Path| -> Result<String, String> {
        let src_p = Path::new(src);
        if !src_p.is_file() {
            return Ok(src.to_string());
        }
        let fname = src_p.file_name().and_then(|n| n.to_str()).unwrap_or("asset.bin");
        let mut target = dest_dir.join(fname);
        if target.exists() {
            let stem = src_p.file_stem().and_then(|s| s.to_str()).unwrap_or("asset");
            let ext = src_p.extension().and_then(|e| e.to_str()).unwrap_or("");
            for n in 2..1000 {
                let cand = dest_dir.join(if ext.is_empty() { format!("{}_{}", stem, n) } else { format!("{}_{}.{}", stem, n, ext) });
                if !cand.exists() {
                    target = cand;
                    break;
                }
            }
        }
        fs::copy(src_p, &target).map_err(|e| format!("Failed to copy {} to cache: {}", src, e))?;
        Ok(target.to_string_lossy().to_string())
    };

    for item in &mut project.items {
        let new_ydd = copy_unique(&item.drawable_file.path, &drawables_cache)?;
        item.id = new_ydd.clone();
        item.drawable_file.path = new_ydd;
        if let Some(fp) = &mut item.first_person_path {
            *fp = copy_unique(fp, &drawables_cache)?;
        }
        for t in &mut item.textures {
            t.file.path = copy_unique(&t.file.path, &drawables_cache)?;
            t.source_path = None;
        }
    }
    for tat in &mut project.tattoos {
        tat.image_path = copy_unique(&tat.image_path, &tattoos_cache)?;
    }

    let pack_name = project
        .settings
        .get("pack_name")
        .and_then(|v| v.as_str())
        .and_then(|s| cloth::exporter::sanitize_pack_name(s).ok())
        .or_else(|| cloth::exporter::sanitize_pack_name(&project.name).ok())
        .unwrap_or_else(|| "recovered_pack".to_string());

    if let Some(obj) = project.settings.as_object_mut() {
        obj.insert("target_folder".to_string(), serde_json::json!(exports_dir.to_string_lossy().to_string()));
        obj.insert("pack_name".to_string(), serde_json::json!(pack_name));
    }
    project.recovery_mode = false;
    textures::check_missing_files(&mut project.items);

    let new_proj_path = root.join(format!("{}.wvproj", pack_name)).to_string_lossy().to_string();
    write_project(new_proj_path.clone(), project.clone())?;
    Ok(CreatedProject { path: new_proj_path, project })
}

#[tauri::command]
fn auto_resolve_conflicts(items: Vec<ClothItem>, base_index: u32) -> Vec<ClothItem> {
    ClothReindexer::auto_reindex_sequential(items, base_index)
}

/// Re-derive file names and conflict status after the user edits indices or removes items.
#[tauri::command]
fn refresh_items(items: Vec<ClothItem>) -> Vec<ClothItem> {
    ClothReindexer::refresh(items)
}

#[tauri::command]
async fn export_pack(request: ExportRequest) -> Result<ExportResult, String> {
    tauri::async_runtime::spawn_blocking(move || ClothExporter::export_pack(&request))
        .await
        .map_err(|e| format!("Export task failed: {}", e))?
}

/// Budget reports for several texture files, with one bridge process for all the `.ytd`s.
#[tauri::command]
async fn analyze_texture_budgets(paths: Vec<String>) -> Result<Vec<TextureBudgetReport>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let ytds: Vec<String> = paths
            .iter()
            .filter(|p| p.to_ascii_lowercase().ends_with(".ytd"))
            .cloned()
            .collect();
        let inspected = textures::inspect_many(&ytds)?;
        let mut by_path: std::collections::HashMap<String, Result<Vec<cloth::optimizer::TextureInfo>, String>> =
            ytds.into_iter().zip(inspected).collect();
        paths
            .iter()
            .map(|p| TextureOptimizer::budget_report(Path::new(p), by_path.remove(p)))
            .collect()
    })
    .await
    .map_err(|e| format!("Analysis task failed: {}", e))?
}

#[tauri::command]
fn inspect_asset_file(path: String) -> Result<ClothFile, String> {
    let p = Path::new(&path);
    let metadata = fs::metadata(p).map_err(|e| format!("{}: {}", path, e))?;
    let filename = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default()
        .to_string();
    let (hash, hex) = name_hash(&filename);
    Ok(ClothFile {
        path,
        filename,
        size_bytes: metadata.len(),
        joaat_hash: hash,
        joaat_hex: hex,
        is_oversized: metadata.len() > BUDGET_BYTES,
    })
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct MeshPart {
    pub name: String,
    #[serde(rename = "partType")]
    pub part_type: String,
    pub positions: Vec<f32>,
    pub normals: Vec<f32>,
    pub uvs: Vec<f32>,
    pub indices: Vec<u32>,
    #[serde(rename = "texturePath")]
    pub texture_path: Option<String>,
    #[serde(rename = "textureDataUrl")]
    pub texture_data_url: Option<String>,
    #[serde(rename = "normalDataUrl")]
    pub normal_data_url: Option<String>,
    #[serde(rename = "specularDataUrl")]
    pub specular_data_url: Option<String>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct PedMeshResponse {
    pub status: String,
    pub error: Option<String>,
    pub parts: Vec<MeshPart>,
}

fn mesh_result(resp: PedMeshResponse) -> Result<PedMeshResponse, String> {
    if resp.status == "ok" {
        Ok(resp)
    } else {
        Err(resp.error.unwrap_or_else(|| "rage_bridge failed".to_string()))
    }
}

/// Base ped body meshes. The bridge caches these and invalidates the cache
/// when the extracted base ped files change.
#[tauri::command]
async fn get_base_ped_mesh(gender: Option<String>) -> Result<PedMeshResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let g = gender.unwrap_or_default().to_ascii_lowercase();
        let ped = if g == "female" || g.starts_with("mp_f") {
            "mp_f_freemode_01"
        } else {
            "mp_m_freemode_01"
        };
        mesh_result(bridge::run(&["export-base-ped", ped])?)
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
async fn get_drawable_mesh(ydd_path: String, ytd_path: Option<String>) -> Result<PedMeshResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let ytd = ytd_path.unwrap_or_else(|| "none".to_string());
        mesh_result(bridge::run(&["export-drawable", &ydd_path, &ytd])?)
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
fn git_status(project_dir: String) -> cloth::git::GitStatus {
    cloth::git::status(Path::new(&project_dir))
}

#[tauri::command]
fn git_init(project_dir: String, track_cache_binaries: bool) -> Result<cloth::git::GitStatus, String> {
    cloth::git::init_repo(Path::new(&project_dir), track_cache_binaries)
}

#[tauri::command]
fn git_commit(project_dir: String, message: String) -> Result<cloth::git::GitStatus, String> {
    cloth::git::commit_all(Path::new(&project_dir), &message)
}

#[tauri::command]
fn git_restore_file(project_dir: String, commit_hash: String, rel_file: String) -> Result<cloth::git::GitStatus, String> {
    cloth::git::restore_file_at(Path::new(&project_dir), &commit_hash, &rel_file)
}

#[tauri::command]
fn get_app_settings() -> AppSettings {
    settings::load()
}

#[tauri::command]
fn save_app_settings(app_settings: AppSettings) -> Result<(), String> {
    settings::save(&app_settings)
}

#[tauri::command]
fn clear_app_cache(keep: Vec<String>) -> Result<u64, String> {
    settings::clear_preview_cache(&keep)
}

#[tauri::command]
fn check_missing_tattoos(tattoos: Vec<cloth::Tattoo>) -> Vec<String> {
    textures::missing_tattoo_files(&tattoos)
}

#[tauri::command]
async fn open_popout_viewport(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("ped-viewport") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        return Ok(());
    }

    let mut builder = tauri::WebviewWindowBuilder::new(
        &app,
        "ped-viewport",
        tauri::WebviewUrl::App("index.html?mode=viewport".into()),
    );
    // A tool window of the main window: no taskbar button of its own, and it stays above
    // and minimises with the main window.
    if let Some(main) = app.get_webview_window("main") {
        builder = builder.parent(&main).map_err(|e| e.to_string())?;
    }
    builder
        .skip_taskbar(true)
        .title("WardrobeV - 3D Ped Viewport")
        .inner_size(680.0, 840.0)
        .min_inner_size(420.0, 560.0)
        .decorations(true)
        .resizable(true)
        .build()
        .map_err(|e| e.to_string())?;

    Ok(())
}

#[tauri::command]
async fn git_set_remote(project_dir: String, url: String) -> Result<cloth::git::GitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || cloth::git::set_remote(Path::new(&project_dir), &url))
        .await
        .map_err(|e| format!("Git remote task failed: {}", e))?
}

#[tauri::command]
async fn git_set_identity(
    project_dir: String,
    name: String,
    email: String,
) -> Result<cloth::git::GitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        cloth::git::set_identity(Path::new(&project_dir), &name, &email)
    })
    .await
    .map_err(|e| format!("Git identity task failed: {}", e))?
}

#[tauri::command]
async fn git_fetch(project_dir: String) -> Result<cloth::git::GitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || cloth::git::fetch_all(Path::new(&project_dir)))
        .await
        .map_err(|e| format!("Git fetch task failed: {}", e))?
}

#[tauri::command]
async fn git_pull(project_dir: String) -> Result<cloth::git::GitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || cloth::git::pull(Path::new(&project_dir)))
        .await
        .map_err(|e| format!("Git pull task failed: {}", e))?
}

#[tauri::command]
async fn git_push(project_dir: String) -> Result<cloth::git::GitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || cloth::git::push(Path::new(&project_dir)))
        .await
        .map_err(|e| format!("Git push task failed: {}", e))?
}

#[tauri::command]
async fn git_checkout_branch(
    project_dir: String,
    branch: String,
    create: bool,
) -> Result<cloth::git::GitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        cloth::git::checkout_branch(Path::new(&project_dir), &branch, create)
    })
    .await
    .map_err(|e| format!("Git checkout task failed: {}", e))?
}

#[tauri::command]
async fn git_abort_merge(project_dir: String) -> Result<cloth::git::GitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || cloth::git::abort_merge(Path::new(&project_dir)))
        .await
        .map_err(|e| format!("Git abort merge task failed: {}", e))?
}

#[tauri::command]
async fn git_enable_lfs(project_dir: String) -> Result<cloth::git::GitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || cloth::git::enable_lfs(Path::new(&project_dir)))
        .await
        .map_err(|e| format!("Git LFS task failed: {}", e))?
}

#[tauri::command]
async fn git_clone_project(url: String, target_dir: String) -> Result<cloth::git::CloneResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        cloth::git::clone_project(&url, Path::new(&target_dir))
    })
    .await
    .map_err(|e| format!("Git clone task failed: {}", e))?
}

#[tauri::command]
fn get_app_version() -> String {
    cloth::updater::CURRENT_VERSION.to_string()
}

#[tauri::command]
async fn check_for_updates() -> Result<cloth::updater::UpdateCheckResult, String> {
    tauri::async_runtime::spawn_blocking(cloth::updater::check_for_updates)
        .await
        .map_err(|e| format!("Update check task failed: {}", e))?
}

#[tauri::command]
async fn install_update(
    app: tauri::AppHandle,
    asset_url: String,
    asset_name: String,
) -> Result<String, String> {
    let (dest, should_exit) = tauri::async_runtime::spawn_blocking(move || {
        cloth::updater::download_and_launch_installer(&asset_url, &asset_name)
    })
    .await
    .map_err(|e| format!("Update download task failed: {}", e))??;

    let path_str = dest.to_string_lossy().to_string();
    if should_exit {
        // Exit shortly after returning so the frontend gets the OK response and
        // the Windows installer can overwrite the app binary without file locks.
        tauri::async_runtime::spawn(async move {
            std::thread::sleep(std::time::Duration::from_millis(600));
            app.exit(0);
        });
    }
    Ok(path_str)
}

#[tauri::command]
async fn close_popout_viewport(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("ped-viewport") {
        let _ = win.close();
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        // Closing the main window also closes the 3D pop-out, so the app does not keep running.
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                if let Some(popout) = window.app_handle().get_webview_window("ped-viewport") {
                    let _ = popout.destroy();
                }
            }
        })
        .setup(|app| {
            if let Ok(dir) = app.path().resource_dir() {
                bridge::set_resource_dir(dir);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            reveal_in_explorer,
            select_folder,
            select_gta_directory,
            check_game_installation,
            extract_base_game_assets,
            scan_cloth_folder,
            pick_fivem_manifest,
            import_fivem_resource,
            auto_resolve_conflicts,
            refresh_items,
            pick_files,
            pick_project_file,
            pick_grzy_project_file,
            convert_grzy_project,
            get_launch_file,
            create_project_workspace,
            add_drawables,
            attach_textures,
            create_dummy_drawables,
            create_dummy_textures,
            annotate_items,
            optimise_texture,
            convert_texture_format,
            image_data_url,
            save_project,
            load_project,
            recover_project,
            export_pack,
            analyze_texture_budgets,
            import_image_texture,
            source_file_stamp,
            source_file_stamps,
            source_file_preview,
            bake_source_file,
            inspect_asset_file,
            get_base_ped_mesh,
            get_drawable_mesh,
            open_popout_viewport,
            close_popout_viewport,
            get_app_settings,
            save_app_settings,
            clear_app_cache,
            check_missing_tattoos,
            git_status,
            git_init,
            git_commit,
            git_restore_file,
            git_set_remote,
            git_set_identity,
            git_fetch,
            git_pull,
            git_push,
            git_checkout_branch,
            git_abort_merge,
            git_enable_lfs,
            git_clone_project,
            get_app_version,
            check_for_updates,
            install_update
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
