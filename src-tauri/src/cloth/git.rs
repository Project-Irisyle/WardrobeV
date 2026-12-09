//! Project-scoped Git version control & collaboration integration (wraps the system `git` CLI).
//!
//! Tracks the entire project workspace — `.wvproj`, `Cache/`, and `Exports/` — with full
//! support for remotes (`origin`), branches, fetch/pull/push, merge-conflict handling,
//! optional Git LFS for large GTA V binaries, and cloning teammate repositories.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitFileChange {
    pub status: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitCommit {
    pub hash: String,
    pub message: String,
    pub author: String,
    pub when: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitStatus {
    pub git_available: bool,
    pub is_repo: bool,
    pub branch: String,
    pub branches: Vec<String>,
    pub remote_url: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub has_conflicts: bool,
    pub conflicts: Vec<String>,
    pub lfs_available: bool,
    pub lfs_enabled: bool,
    pub user_name: Option<String>,
    pub user_email: Option<String>,
    pub changes: Vec<GitFileChange>,
    pub commits: Vec<GitCommit>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloneResult {
    pub cloned_dir: String,
    pub project_file: Option<String>,
}

fn run_git(dir: Option<&Path>, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new("git");
    if let Some(d) = dir {
        cmd.current_dir(d);
    }
    cmd.args(args);
    // Avoid hanging on interactive terminal prompts when credentials are missing.
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let out = cmd.output().map_err(|e| format!("Failed to run git: {}", e))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).to_string())
    } else {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        Err(if !stderr.is_empty() { stderr } else { stdout })
    }
}

/// Refuse user-supplied values that git would read as an option (e.g. a clone "URL" of
/// `--upload-pack=<command>` runs that command).
fn not_an_option<'a>(what: &str, value: &'a str) -> Result<&'a str, String> {
    if value.starts_with('-') {
        Err(format!("Invalid {}: '{}' must not start with '-'.", what, value))
    } else {
        Ok(value)
    }
}

pub fn is_available() -> bool {
    run_git(None, &["--version"]).is_ok()
}

pub fn is_lfs_available() -> bool {
    run_git(None, &["lfs", "version"]).is_ok()
}

fn empty_status(git_available: bool) -> GitStatus {
    GitStatus {
        git_available,
        is_repo: false,
        branch: String::new(),
        branches: Vec::new(),
        remote_url: None,
        upstream: None,
        ahead: 0,
        behind: 0,
        has_conflicts: false,
        conflicts: Vec::new(),
        lfs_available: git_available && is_lfs_available(),
        lfs_enabled: false,
        user_name: None,
        user_email: None,
        changes: Vec::new(),
        commits: Vec::new(),
    }
}

pub fn status(project_dir: &Path) -> GitStatus {
    if !is_available() {
        return empty_status(false);
    }
    if !project_dir.join(".git").exists() {
        return empty_status(true);
    }

    let branch = run_git(Some(project_dir), &["rev-parse", "--abbrev-ref", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s != "HEAD")
        .unwrap_or_else(|| {
            run_git(Some(project_dir), &["symbolic-ref", "--short", "HEAD"])
                .map(|s| s.trim().to_string())
                .unwrap_or_else(|_| "main".to_string())
        });

    let mut branches: Vec<String> = run_git(
        Some(project_dir),
        &["for-each-ref", "--format=%(refname:short)", "refs/heads"],
    )
    .unwrap_or_default()
    .lines()
    .map(|l| l.trim().to_string())
    .filter(|l| !l.is_empty())
    .collect();
    if branches.is_empty() && !branch.is_empty() {
        branches.push(branch.clone());
    }

    let remote_url = run_git(Some(project_dir), &["remote", "get-url", "origin"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let upstream = run_git(
        Some(project_dir),
        &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
    )
    .ok()
    .map(|s| s.trim().to_string())
    .filter(|s| !s.is_empty());

    let (ahead, behind) = if upstream.is_some() {
        run_git(
            Some(project_dir),
            &["rev-list", "--left-right", "--count", "HEAD...@{u}"],
        )
        .ok()
        .and_then(|s| {
            let mut it = s.split_whitespace();
            let a = it.next()?.parse::<u32>().ok()?;
            let b = it.next()?.parse::<u32>().ok()?;
            Some((a, b))
        })
        .unwrap_or((0, 0))
    } else {
        (0, 0)
    };

    let conflicts: Vec<String> = run_git(
        Some(project_dir),
        &["diff", "--name-only", "--diff-filter=U"],
    )
    .unwrap_or_default()
    .lines()
    .map(|l| l.trim().to_string())
    .filter(|l| !l.is_empty())
    .collect();

    let lfs_available = is_lfs_available();
    let lfs_enabled = fs::read_to_string(project_dir.join(".gitattributes"))
        .map(|s| s.contains("filter=lfs"))
        .unwrap_or(false);

    let user_name = run_git(Some(project_dir), &["config", "user.name"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let user_email = run_git(Some(project_dir), &["config", "user.email"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let changes = run_git(Some(project_dir), &["status", "--porcelain"])
        .unwrap_or_default()
        .lines()
        .filter(|l| l.len() >= 4)
        .map(|l| GitFileChange {
            status: l[..2].trim().to_string(),
            path: l[3..].trim().to_string(),
        })
        .collect();

    let commits = run_git(
        Some(project_dir),
        &["log", "-n", "30", "--pretty=format:%h\t%s\t%an\t%ar"],
    )
    .unwrap_or_default()
    .lines()
    .filter_map(|l| {
        let mut parts = l.splitn(4, '\t');
        Some(GitCommit {
            hash: parts.next()?.to_string(),
            message: parts.next()?.to_string(),
            author: parts.next()?.to_string(),
            when: parts.next()?.to_string(),
        })
    })
    .collect();

    GitStatus {
        git_available: true,
        is_repo: true,
        branch,
        branches,
        remote_url,
        upstream,
        ahead,
        behind,
        has_conflicts: !conflicts.is_empty(),
        conflicts,
        lfs_available,
        lfs_enabled,
        user_name,
        user_email,
        changes,
        commits,
    }
}

/// Initialize a project Git repo that tracks `.wvproj`, `Cache/`, and `Exports/`
/// for full team collaboration. Only OS/temp files are ignored.
pub fn init_repo(project_dir: &Path, _track_cache_binaries: bool) -> Result<GitStatus, String> {
    if !is_available() {
        return Err("Git is not installed or not on PATH.".to_string());
    }
    fs::create_dir_all(project_dir).map_err(|e| e.to_string())?;
    run_git(Some(project_dir), &["init", "-b", "main"])?;

    let gitignore_path = project_dir.join(".gitignore");
    if !gitignore_path.exists() {
        let ignore = "# WardrobeV project ignores (Cache/ and Exports/ are tracked for collaboration)\n*.tmp\n.DS_Store\nThumbs.db\n";
        fs::write(&gitignore_path, ignore).map_err(|e| e.to_string())?;
    }

    Ok(status(project_dir))
}

/// Enable Git LFS in the project repo for large GTA V binary assets.
pub fn enable_lfs(project_dir: &Path) -> Result<GitStatus, String> {
    if !is_lfs_available() {
        return Err("Git LFS is not installed. Install git-lfs and restart WardrobeV.".to_string());
    }
    run_git(Some(project_dir), &["lfs", "install", "--local"])?;
    let attrs_path = project_dir.join(".gitattributes");
    let mut existing = fs::read_to_string(&attrs_path).unwrap_or_default();
    for pattern in ["*.ydd", "*.ytd", "*.ymt", "*.rpf"] {
        let line = format!("{} filter=lfs diff=lfs merge=lfs -text", pattern);
        if !existing.contains(&line) {
            if !existing.is_empty() && !existing.ends_with('\n') {
                existing.push('\n');
            }
            existing.push_str(&line);
            existing.push('\n');
        }
    }
    fs::write(&attrs_path, existing).map_err(|e| format!("Failed to write .gitattributes: {}", e))?;
    Ok(status(project_dir))
}

/// Set or update the `origin` remote URL (or remove it if `url` is empty).
pub fn set_remote(project_dir: &Path, url: &str) -> Result<GitStatus, String> {
    let trimmed = not_an_option("remote URL", url.trim())?;
    let has_origin = run_git(Some(project_dir), &["remote", "get-url", "origin"]).is_ok();
    if trimmed.is_empty() {
        if has_origin {
            run_git(Some(project_dir), &["remote", "remove", "origin"])?;
        }
    } else if has_origin {
        run_git(Some(project_dir), &["remote", "set-url", "origin", trimmed])?;
    } else {
        run_git(Some(project_dir), &["remote", "add", "origin", trimmed])?;
    }
    Ok(status(project_dir))
}

/// Set repo-local Git author identity (`user.name` and `user.email`).
pub fn set_identity(project_dir: &Path, name: &str, email: &str) -> Result<GitStatus, String> {
    let n = name.trim();
    let e = email.trim();
    if n.is_empty() || e.is_empty() {
        return Err("Both author name and email are required.".to_string());
    }
    run_git(Some(project_dir), &["config", "user.name", n])?;
    run_git(Some(project_dir), &["config", "user.email", e])?;
    Ok(status(project_dir))
}

pub fn commit_all(project_dir: &Path, message: &str) -> Result<GitStatus, String> {
    let msg = message.trim();
    if msg.is_empty() {
        return Err("Commit message cannot be empty.".to_string());
    }
    run_git(Some(project_dir), &["add", "-A"])?;
    run_git(Some(project_dir), &["commit", "-m", msg])?;
    Ok(status(project_dir))
}

pub fn fetch_all(project_dir: &Path) -> Result<GitStatus, String> {
    run_git(Some(project_dir), &["fetch", "--all", "--prune"])?;
    Ok(status(project_dir))
}

pub fn pull(project_dir: &Path) -> Result<GitStatus, String> {
    let st = status(project_dir);
    let args: Vec<&str> = if st.upstream.is_some() {
        vec!["pull", "--no-edit"]
    } else {
        vec!["pull", "--no-edit", "origin", &st.branch]
    };
    match run_git(Some(project_dir), &args) {
        Ok(_) => Ok(status(project_dir)),
        Err(err) => {
            let after = status(project_dir);
            if after.has_conflicts {
                Ok(after)
            } else {
                Err(err)
            }
        }
    }
}

pub fn push(project_dir: &Path) -> Result<GitStatus, String> {
    let st = status(project_dir);
    if st.remote_url.is_none() {
        return Err("No 'origin' remote configured. Add a remote URL first.".to_string());
    }
    run_git(Some(project_dir), &["push", "-u", "origin", &st.branch])?;
    Ok(status(project_dir))
}

pub fn checkout_branch(project_dir: &Path, branch: &str, create: bool) -> Result<GitStatus, String> {
    let b = not_an_option("branch name", branch.trim())?;
    if b.is_empty() {
        return Err("Branch name cannot be empty.".to_string());
    }
    if create {
        run_git(Some(project_dir), &["checkout", "-b", b])?;
    } else {
        run_git(Some(project_dir), &["checkout", b])?;
    }
    Ok(status(project_dir))
}

pub fn abort_merge(project_dir: &Path) -> Result<GitStatus, String> {
    run_git(Some(project_dir), &["merge", "--abort"])?;
    Ok(status(project_dir))
}

pub fn restore_file_at(project_dir: &Path, commit_hash: &str, rel_file: &str) -> Result<GitStatus, String> {
    if commit_hash.trim().is_empty() || rel_file.trim().is_empty() {
        return Err("Invalid commit or file path.".to_string());
    }
    let hash = not_an_option("commit", commit_hash.trim())?;
    run_git(Some(project_dir), &["checkout", hash, "--", rel_file.trim()])?;
    Ok(status(project_dir))
}

/// Clone a remote WardrobeV project repo into `target_dir` and locate its `.wvproj` file.
pub fn clone_project(url: &str, target_dir: &Path) -> Result<CloneResult, String> {
    if !is_available() {
        return Err("Git is not installed or not on PATH.".to_string());
    }
    let trimmed = not_an_option("repository URL", url.trim())?;
    if trimmed.is_empty() {
        return Err("Repository URL cannot be empty.".to_string());
    }
    if let Some(parent) = target_dir.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let target_str = target_dir.to_string_lossy().to_string();
    run_git(None, &["clone", "--", trimmed, &target_str])?;

    let project_file = find_wvproj(target_dir).map(|p| p.to_string_lossy().to_string());
    Ok(CloneResult {
        cloned_dir: target_str,
        project_file,
    })
}

fn find_wvproj(dir: &Path) -> Option<PathBuf> {
    let entries = fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file()
            && p.extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("wvproj"))
                .unwrap_or(false)
        {
            return Some(p);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_option_like_arguments() {
        assert!(not_an_option("repository URL", "--upload-pack=calc").is_err());
        assert!(clone_project("--upload-pack=calc", Path::new("unused")).is_err());
        assert_eq!(not_an_option("branch name", "feature/x").unwrap(), "feature/x");
    }

    #[test]
    fn init_commit_and_log_round_trip() {
        if !is_available() {
            return;
        }
        let tmp = std::env::temp_dir().join(format!("wv_git_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(tmp.join("Cache")).unwrap();
        fs::create_dir_all(tmp.join("Exports").join("my_pack")).unwrap();

        let st = init_repo(&tmp, true).unwrap();
        assert!(st.is_repo);
        assert!(tmp.join(".gitignore").is_file());

        set_identity(&tmp, "WardrobeV Test", "test@irisyle.live").unwrap();

        fs::write(tmp.join("pack.wvproj"), r#"{"version":1,"items":[]}"#).unwrap();
        fs::write(tmp.join("Cache").join("item.ydd"), b"dummy-ydd").unwrap();
        fs::write(tmp.join("Exports").join("my_pack").join("fxmanifest.lua"), "fx_version 'cerulean'").unwrap();

        let st2 = commit_all(&tmp, "feat(project): initial project with cache and exports").unwrap();
        assert_eq!(st2.commits.len(), 1);
        assert!(st2.changes.is_empty());

        // Verify both Cache/ and Exports/ files were tracked and committed.
        let tracked = run_git(Some(&tmp), &["ls-files"]).unwrap();
        assert!(tracked.contains("Cache/item.ydd"));
        assert!(tracked.contains("Exports/my_pack/fxmanifest.lua"));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn remote_push_clone_fetch_pull_and_branch_round_trip() {
        if !is_available() {
            return;
        }
        let base = std::env::temp_dir().join(format!("wv_git_collab_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let bare = base.join("remote.git");
        let alice = base.join("alice");
        let bob = base.join("bob");
        fs::create_dir_all(&bare).unwrap();
        fs::create_dir_all(alice.join("Cache")).unwrap();
        fs::create_dir_all(alice.join("Exports")).unwrap();

        run_git(Some(&bare), &["init", "--bare", "-b", "main"]).unwrap();

        // Alice initializes, adds origin, commits, and pushes.
        init_repo(&alice, true).unwrap();
        set_identity(&alice, "Alice", "alice@irisyle.live").unwrap();
        set_remote(&alice, &bare.to_string_lossy()).unwrap();
        fs::write(alice.join("uniforms.wvproj"), r#"{"version":1,"items":[]}"#).unwrap();
        fs::write(alice.join("Cache").join("shirt.ydd"), b"v1").unwrap();
        fs::write(alice.join("Exports").join("out.txt"), "v1").unwrap();
        commit_all(&alice, "feat(pack): initial uniform pack").unwrap();
        let st_push = push(&alice).unwrap();
        assert_eq!(st_push.ahead, 0);
        assert_eq!(st_push.behind, 0);

        // Bob clones the project repo and locates uniforms.wvproj.
        let cloned = clone_project(&bare.to_string_lossy(), &bob).unwrap();
        assert!(cloned.project_file.as_deref().unwrap().ends_with("uniforms.wvproj"));
        set_identity(&bob, "Bob", "bob@irisyle.live").unwrap();
        fs::write(bob.join("Exports").join("out.txt"), "v2 from bob").unwrap();
        commit_all(&bob, "feat(pack): update export").unwrap();
        push(&bob).unwrap();

        // Alice fetches, sees 1 commit behind, then pulls Bob's changes.
        let st_fetch = fetch_all(&alice).unwrap();
        assert_eq!(st_fetch.behind, 1);
        let st_pull = pull(&alice).unwrap();
        assert_eq!(st_pull.behind, 0);
        assert!(!st_pull.has_conflicts);
        assert_eq!(fs::read_to_string(alice.join("Exports").join("out.txt")).unwrap(), "v2 from bob");

        // Branch creation and switching.
        let st_br = checkout_branch(&alice, "feature/winter-uniforms", true).unwrap();
        assert_eq!(st_br.branch, "feature/winter-uniforms");
        assert!(st_br.branches.contains(&"main".to_string()));
        assert!(st_br.branches.contains(&"feature/winter-uniforms".to_string()));

        let _ = fs::remove_dir_all(&base);
    }
}
