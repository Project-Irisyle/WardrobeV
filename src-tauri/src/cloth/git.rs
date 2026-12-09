//! Project-scoped Git version control integration (wraps the system `git` CLI).

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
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
    pub changes: Vec<GitFileChange>,
    pub commits: Vec<GitCommit>,
}

fn run_git(dir: Option<&Path>, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new("git");
    if let Some(d) = dir {
        cmd.current_dir(d);
    }
    cmd.args(args);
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

pub fn is_available() -> bool {
    run_git(None, &["--version"]).is_ok()
}

pub fn status(project_dir: &Path) -> GitStatus {
    if !is_available() {
        return GitStatus {
            git_available: false,
            is_repo: false,
            branch: String::new(),
            changes: Vec::new(),
            commits: Vec::new(),
        };
    }
    if !project_dir.join(".git").exists() {
        return GitStatus {
            git_available: true,
            is_repo: false,
            branch: String::new(),
            changes: Vec::new(),
            commits: Vec::new(),
        };
    }

    let branch = run_git(Some(project_dir), &["rev-parse", "--abbrev-ref", "HEAD"])
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "main".to_string());

    let changes = run_git(Some(project_dir), &["status", "--porcelain"])
        .unwrap_or_default()
        .lines()
        .filter(|l| l.len() >= 4)
        .map(|l| GitFileChange {
            status: l[..2].trim().to_string(),
            path: l[3..].trim().to_string(),
        })
        .collect();

    let commits = run_git(Some(project_dir), &["log", "-n", "25", "--pretty=format:%h\t%s\t%an\t%ar"])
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
        changes,
        commits,
    }
}

pub fn init_repo(project_dir: &Path, track_cache_binaries: bool) -> Result<GitStatus, String> {
    if !is_available() {
        return Err("Git is not installed or not on PATH.".to_string());
    }
    fs::create_dir_all(project_dir).map_err(|e| e.to_string())?;
    run_git(Some(project_dir), &["init", "-b", "main"])?;

    let gitignore_path = project_dir.join(".gitignore");
    if !gitignore_path.exists() {
        let mut ignore = String::from("# WardrobeV project ignores\nExports/\n*.tmp\n");
        if !track_cache_binaries {
            ignore.push_str("Cache/\n");
        }
        fs::write(&gitignore_path, ignore).map_err(|e| e.to_string())?;
    }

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

pub fn restore_file_at(project_dir: &Path, commit_hash: &str, rel_file: &str) -> Result<GitStatus, String> {
    if commit_hash.trim().is_empty() || rel_file.trim().is_empty() {
        return Err("Invalid commit or file path.".to_string());
    }
    run_git(Some(project_dir), &["checkout", commit_hash.trim(), "--", rel_file.trim()])?;
    Ok(status(project_dir))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn init_commit_and_log_round_trip() {
        if !is_available() {
            return;
        }
        let tmp = std::env::temp_dir().join(format!("wv_git_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let st = init_repo(&tmp, false).unwrap();
        assert!(st.is_repo);
        assert!(tmp.join(".gitignore").is_file());

        // Set local identity in case CI runner has no global git user configured.
        let _ = run_git(Some(&tmp), &["config", "user.name", "WardrobeV Test"]);
        let _ = run_git(Some(&tmp), &["config", "user.email", "test@irisyle.live"]);

        fs::write(tmp.join("pack.wvproj"), r#"{"version":1,"items":[]}"#).unwrap();
        let st2 = commit_all(&tmp, "feat(project): initial project").unwrap();
        assert_eq!(st2.commits.len(), 1);
        assert_eq!(st2.commits[0].message, "feat(project): initial project");
        assert!(st2.changes.is_empty());

        let _ = fs::remove_dir_all(&tmp);
    }
}
