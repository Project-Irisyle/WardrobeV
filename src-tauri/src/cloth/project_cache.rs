//! Keep a project self-contained: files it uses from outside its folder are copied into
//! `<project>/Cache/` so the project still works after it is moved or shared.

use super::types::Project;
use std::fs;
use std::path::{Path, PathBuf};

/// Copy `src` into `dir` (unless it is already there) and return the copy's path. A file of
/// the same name and identical content is reused instead of making a second copy.
pub fn copy_into(src: &Path, dir: &Path) -> Result<PathBuf, String> {
    if src.starts_with(dir) {
        return Ok(src.to_path_buf());
    }
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let stem = src.file_stem().and_then(|s| s.to_str()).unwrap_or("asset");
    let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("");
    for n in 1..10000 {
        let name = match (n, ext.is_empty()) {
            (1, true) => stem.to_string(),
            (1, false) => format!("{}.{}", stem, ext),
            (_, true) => format!("{}_{}", stem, n),
            (_, false) => format!("{}_{}.{}", stem, n, ext),
        };
        let target = dir.join(name);
        if !target.exists() {
            fs::copy(src, &target).map_err(|e| format!("Failed to copy {} into the project: {}", src.display(), e))?;
            return Ok(target);
        }
        if same_contents(src, &target) {
            return Ok(target);
        }
    }
    Err(format!("No free file name for {} in {}", src.display(), dir.display()))
}

fn same_contents(a: &Path, b: &Path) -> bool {
    match (fs::metadata(a), fs::metadata(b)) {
        (Ok(ma), Ok(mb)) if ma.len() == mb.len() => matches!((fs::read(a), fs::read(b)), (Ok(x), Ok(y)) if x == y),
        _ => false,
    }
}

/// Copy every existing file the project uses from outside `root` into `root/Cache/drawables`
/// or `root/Cache/tattoos`, point the project at the copies, and return `(old, new)` pairs.
/// Missing files are left alone so the missing-file check still reports them.
pub fn adopt_external_files(project: &mut Project, root: &Path) -> Result<Vec<(String, String)>, String> {
    let drawables = root.join("Cache").join("drawables");
    let tattoos = root.join("Cache").join("tattoos");
    let mut moved: Vec<(String, String)> = Vec::new();
    let mut adopt = |path: &mut String, dir: &Path| -> Result<(), String> {
        let p = Path::new(path.as_str());
        if path.is_empty() || p.is_relative() || p.starts_with(root) || !p.is_file() {
            return Ok(());
        }
        let new = copy_into(p, dir)?.to_string_lossy().to_string();
        moved.push((path.clone(), new.clone()));
        *path = new;
        Ok(())
    };
    for item in &mut project.items {
        adopt(&mut item.drawable_file.path, &drawables)?;
        if let Some(fp) = &mut item.first_person_path {
            adopt(fp, &drawables)?;
        }
        for t in &mut item.textures {
            adopt(&mut t.file.path, &drawables)?;
            if let Some(src) = &mut t.source_path {
                adopt(src, &drawables)?;
            }
        }
    }
    for tat in &mut project.tattoos {
        adopt(&mut tat.image_path, &tattoos)?;
    }
    moved.sort();
    moved.dedup();
    Ok(moved)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copies_outside_files_once_and_keeps_inside_ones() {
        let base = std::env::temp_dir().join(format!("wv_cache_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let outside = base.join("outside");
        let root = base.join("project");
        fs::create_dir_all(&outside).unwrap();
        fs::create_dir_all(root.join("Cache").join("drawables")).unwrap();
        let ext = outside.join("shirt.ydd");
        fs::write(&ext, b"ydd").unwrap();
        let inside = root.join("Cache").join("drawables").join("pants.ydd");
        fs::write(&inside, b"pants").unwrap();

        let dir = root.join("Cache").join("drawables");
        let first = copy_into(&ext, &dir).unwrap();
        assert_eq!(first, dir.join("shirt.ydd"));
        // Same content again: reused, not copied twice.
        assert_eq!(copy_into(&ext, &dir).unwrap(), first);
        // Same name, different content: a new name.
        let other = base.join("other");
        fs::create_dir_all(&other).unwrap();
        fs::write(other.join("shirt.ydd"), b"different").unwrap();
        assert_eq!(copy_into(&other.join("shirt.ydd"), &dir).unwrap(), dir.join("shirt_2.ydd"));
        // Already inside: untouched.
        assert_eq!(copy_into(&inside, &dir).unwrap(), inside);
        let _ = fs::remove_dir_all(&base);
    }
}
