//! A temp git repository, independent of the user's git config.
// Each test file uses its own subset of these helpers.
#![allow(dead_code)]

use mosaic_broker::grants::Grants;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use tempfile::TempDir;

pub struct Repo {
    pub tmp: TempDir,
    pub dir: PathBuf,
}

impl Repo {
    /// `main` branch, one commit, `.gitignore` with `.env`.
    pub fn new() -> Repo {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().canonicalize().unwrap().join("repo");
        fs::create_dir(&dir).unwrap();
        let r = Repo { tmp, dir };
        r.git(&r.dir, &["init", "-q", "-b", "main"]);
        r.write(".gitignore", ".env\n");
        r.write("a.txt", "hi");
        r.git(&r.dir, &["add", "."]);
        r.git(&r.dir, &["commit", "-q", "-m", "init"]);
        r
    }

    pub fn git(&self, at: &Path, args: &[&str]) {
        let o = Command::new("git")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .arg("-C")
            .arg(at)
            .args(["-c", "user.name=t", "-c", "user.email=t@t"])
            .args(["-c", "protocol.file.allow=always"])
            .args(args)
            .output()
            .unwrap();
        assert!(
            o.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&o.stderr)
        );
    }

    /// Read grant on the whole temp directory.
    pub fn grants(&self) -> Grants {
        self.grants_on(self.tmp.path())
    }

    pub fn grants_on(&self, root: &Path) -> Grants {
        let file = self.tmp.path().join("grants.toml");
        let root = root.to_str().unwrap();
        fs::write(&file, format!("[grants]\nread = [{root:?}]\n")).unwrap();
        Grants::load(&file).unwrap()
    }

    /// A linked worktree at `dir/name` (`../x` for beside the repo) on a new branch.
    pub fn add_worktree(&self, name: &str, branch: &str) -> PathBuf {
        let path = self.dir.join(name);
        let p = path.to_str().unwrap();
        self.git(&self.dir, &["worktree", "add", "-q", "-b", branch, p]);
        path.canonicalize().unwrap()
    }

    pub fn write(&self, rel: &str, text: &str) {
        fs::write(self.dir.join(rel), text).unwrap();
    }
}
