use mosaic_broker::grants::Grants;
use mosaic_planner::scope::{excluded, Refusal, Scope, ScopeError};
use std::fs;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::process::Command;
use tempfile::TempDir;

/// A canonical temp folder: `dir` inside it is what gets scoped.
struct Fx {
    _tmp: TempDir,
    base: PathBuf,
}

impl Fx {
    fn new() -> Fx {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path().canonicalize().unwrap();
        Fx { _tmp: tmp, base }
    }
    fn write(&self, name: &str) -> PathBuf {
        let p = self.base.join(name);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, "x").unwrap();
        p
    }
    fn grants(&self, roots: &[&Path]) -> Grants {
        let list: Vec<String> = roots.iter().map(|r| format!("{r:?}")).collect();
        let file = self.base.join("grants.toml");
        fs::write(&file, format!("[grants]\nread = [{}]\n", list.join(","))).unwrap();
        Grants::load(&file).unwrap()
    }
    fn scope(&self, dir: &str) -> Result<Scope, ScopeError> {
        let dir = self.base.join(dir);
        Scope::new(self.grants(&[&self.base]), &dir, &self.base.join("l.db"))
    }
}

fn git(dir: &Path, args: &[&str]) {
    let ok = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["-c", "user.name=t", "-c", "user.email=t@t"])
        .args(args)
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .output()
        .unwrap();
    assert!(ok.status.success(), "{ok:?}");
}

fn repo(fx: &Fx, name: &str) -> PathBuf {
    let dir = fx.base.join(name);
    fx.write(&format!("{name}/notes.txt"));
    git(&dir, &["init", "-q"]);
    git(&dir, &["add", "."]);
    git(&dir, &["commit", "-qm", "one"]);
    dir
}

#[test]
fn excluded_and_outside_files_are_refused() {
    let fx = Fx::new();
    let names = [
        ".env",
        ".ENV",
        ".env.local",
        "id_rsa",
        "a.pem",
        "a.key",
        ".ssh/config",
        ".gnupg/x",
        ".aws/credentials",
        "v.kdbx",
        ".netrc",
        ".envrc",
        "node_modules/a.js",
        ".git/config",
        ".venv/a",
        "venv/a",
        "envx/pyvenv.cfg",
        "sub/.env",
    ];
    for name in names {
        fx.write(&format!("dir/{name}"));
    }
    fx.write("dir/envx/lib/a.py");
    fx.write("dir/notes.txt");
    fx.write("dir/ledger.db");
    fx.write("outside.txt");
    let dir = fx.base.join("dir");
    symlink(".env", dir.join("link-to-env")).unwrap();
    fs::hard_link(dir.join(".env"), dir.join("hardlink-to-env")).unwrap();
    symlink("../outside.txt", dir.join("link-out")).unwrap();
    symlink("notes.txt", dir.join(".env.link")).unwrap();

    let mut grants = fx.grants(&[&dir]);
    grants.protect_absent_ok(dir.join("ledger.db"));
    let scope = Scope::new(grants, &dir, &dir.join("ledger.db")).unwrap();

    for name in names.into_iter().chain([
        "envx/lib/a.py",
        "envx",
        // Other names for the same file.
        "link-to-env",
        "hardlink-to-env",
        "sub/../.env",
        ".env.link",
        "ledger.db",
    ]) {
        let got = scope.resolve(name);
        assert!(matches!(got, Err(Refusal::Excluded)), "{name}: {got:?}");
        let abs = dir.join(name);
        // A link's own name is only judged when the path is relative.
        if name != ".env.link" {
            let got = scope.resolve(abs.to_str().unwrap());
            assert!(matches!(got, Err(Refusal::Excluded)), "{abs:?}: {got:?}");
        }
    }
    for name in ["../outside.txt", "/etc/passwd", "link-out", "..", "/"] {
        let got = scope.resolve(name);
        assert!(matches!(got, Err(Refusal::Outside)), "{name}: {got:?}");
    }
    for name in ["nope", "notes.txt/x", "no\0tes.txt", "\0"] {
        let got = scope.resolve(name);
        assert!(matches!(got, Err(Refusal::Missing(_))), "{name:?}: {got:?}");
    }
    assert_eq!(scope.resolve("notes.txt").unwrap(), dir.join("notes.txt"));
    assert_eq!(scope.resolve(".").unwrap(), dir);
    let abs = dir.join("notes.txt");
    assert_eq!(scope.resolve(abs.to_str().unwrap()).unwrap(), abs);
}

#[test]
fn names_are_matched_ignoring_case() {
    for name in ["ID_ED25519", "A.PEM", ".Ssh/x", "Node_Modules", "a/.GIT"] {
        assert!(excluded(Path::new(name)), "{name}");
    }
    for name in ["env", "envrc", "identity", "key", "a/b.txt", "../a", "."] {
        assert!(!excluded(Path::new(name)), "{name}");
    }
}

#[test]
fn dir_must_be_granted_and_not_excluded() {
    let fx = Fx::new();
    for name in [".ssh/a", ".git/a", "venv/a", "real/pyvenv.cfg", "file"] {
        fx.write(name);
    }
    fx.write("real/lib/a");
    for dir in [".ssh", ".git", "venv", "real", "real/lib", "file", "nope"] {
        assert!(fx.scope(dir).is_err(), "{dir}");
    }
    let grants = fx.grants(&[&fx.base.join(".ssh")]);
    assert!(Scope::new(grants, &fx.base, &fx.base.join("l.db")).is_err());

    // A project that only happens to sit under a folder named venv works.
    fx.write("work/venv/proj/notes.txt");
    let scope = fx.scope("work/venv/proj").unwrap();
    let abs = fx.base.join("work/venv/proj/notes.txt");
    assert!(scope.resolve("notes.txt").is_ok());
    assert!(scope.resolve(abs.to_str().unwrap()).is_ok());
}

#[test]
fn only_a_plain_repository_is_a_repository() {
    let fx = Fx::new();
    let main = repo(&fx, "main");
    fx.write("plain/a");
    fx.write("main/sub/a");
    fx.write("linked-git/a");
    symlink(main.join(".git"), fx.base.join("linked-git/.git")).unwrap();
    fx.write("file-git/a");
    let pointer = format!("gitdir: {}\n", main.join(".git").display());
    fs::write(fx.base.join("file-git/.git"), pointer).unwrap();

    assert!(fx.scope("main").unwrap().is_repo());
    for dir in ["plain", "main/sub", "linked-git", "file-git"] {
        assert!(!fx.scope(dir).unwrap().is_repo(), "{dir}");
    }
}

#[test]
fn linked_worktrees_need_their_own_grant() {
    let fx = Fx::new();
    let main = repo(&fx, "main");
    for name in ["wt", "other", ".ssh/wt"] {
        fs::create_dir_all(fx.base.join(name).parent().unwrap()).unwrap();
        let path = fx.base.join(name);
        git(
            &main,
            &["worktree", "add", "-q", "--detach", path.to_str().unwrap()],
        );
    }
    fx.write("wt/.env");
    let grants = fx.grants(&[&main, &fx.base.join("wt"), &fx.base.join(".ssh")]);
    let scope = Scope::new(grants, &main, &fx.base.join("l.db")).unwrap();
    let at = |name: &str| scope.resolve(fx.base.join(name).to_str().unwrap());

    assert!(at("wt/notes.txt").is_ok());
    assert!(scope.resolve("../wt/notes.txt").is_ok());
    assert!(matches!(at("wt/.env"), Err(Refusal::Excluded)));
    assert!(matches!(at("wt/.git"), Err(Refusal::Excluded)));
    assert!(matches!(at("other/notes.txt"), Err(Refusal::Outside)));
    assert!(matches!(at(".ssh/wt/notes.txt"), Err(Refusal::Outside)));
}

#[test]
fn excluded_names_are_refused_at_every_hop() {
    let fx = Fx::new();
    fx.write("dir/config/secrets.txt");
    fx.write("dir/keys/credentials");
    let dir = fx.base.join("dir");
    symlink("config/secrets.txt", dir.join(".env")).unwrap();
    symlink("keys", dir.join(".aws")).unwrap();
    symlink(".env", dir.join("chain")).unwrap();
    symlink(".aws", dir.join("awslink")).unwrap();
    symlink(dir.join(".env"), dir.join("abs-chain")).unwrap();
    symlink(&dir, fx.base.join("alias")).unwrap();
    let scope = fx.scope("dir").unwrap();

    let through_proc = format!("/proc/self/root{}/.env", dir.display());
    let through_alias = fx.base.join("alias/.env");
    let mut paths = vec![through_proc, through_alias.display().to_string()];
    for name in [
        ".env",
        ".aws/credentials",
        "chain",
        "abs-chain",
        "awslink/credentials",
    ] {
        paths.push(name.into());
        paths.push(dir.join(name).display().to_string());
    }
    for path in paths {
        let got = scope.resolve(&path);
        assert!(matches!(got, Err(Refusal::Excluded)), "{path}: {got:?}");
    }
    // Asked under its own innocent name: accepted.
    assert!(scope.resolve("config/secrets.txt").is_ok());
}

#[test]
fn what_exists_outside_is_not_told_apart() {
    let fx = Fx::new();
    fx.write("dir/sub/a");
    fx.write("secret/a");
    let dir = fx.base.join("dir");
    symlink("../secret", dir.join("link-dir")).unwrap();
    symlink("../nothing", dir.join("dangling-out")).unwrap();
    symlink("/no/such/file", dir.join("dangling-abs")).unwrap();
    symlink("nothing", dir.join("dangling-in")).unwrap();
    symlink("loop", dir.join("loop")).unwrap();
    let scope = fx.scope("dir").unwrap();

    for name in [
        "/no/such/file",
        "../nothing",
        "../secret/nothing",
        "sub/../nothing",
        "link-dir/a",
        "link-dir/nothing",
        "dangling-out",
        "dangling-abs",
    ] {
        let got = scope.resolve(name);
        assert!(matches!(got, Err(Refusal::Outside)), "{name}: {got:?}");
    }
    for name in ["nothing", "sub/nothing", "dangling-in", "loop"] {
        let got = scope.resolve(name);
        assert!(matches!(got, Err(Refusal::Missing(_))), "{name}: {got:?}");
    }
}

#[test]
fn a_repository_that_borrows_objects_is_not_one() {
    let fx = Fx::new();
    let linked = repo(&fx, "linked");
    let objects = fx.base.join("objects");
    fs::rename(linked.join(".git/objects"), &objects).unwrap();
    symlink(&objects, linked.join(".git/objects")).unwrap();
    let borrows = repo(&fx, "borrows");
    fs::write(
        borrows.join(".git/objects/info/alternates"),
        format!("{}\n", objects.display()),
    )
    .unwrap();
    for dir in ["linked", "borrows"] {
        assert!(!fx.scope(dir).unwrap().is_repo(), "{dir}");
    }
}

#[test]
fn user_exclusions_hide_a_path_and_everything_below() {
    let fx = Fx::new();
    for name in ["secret.txt", "private/a", "privately", "notes.txt"] {
        fx.write(&format!("dir/{name}"));
    }
    let dir = fx.base.join("dir");
    symlink("secret.txt", dir.join("to-secret")).unwrap();
    symlink("private", dir.join("to-private")).unwrap();
    let mut scope = fx.scope("dir").unwrap();
    scope.exclude(vec![dir.join("secret.txt"), dir.join("private")]);

    for name in [
        "secret.txt",
        "private",
        "private/a",
        "private/not-there",
        "to-secret",
        "to-private/a",
    ] {
        for path in [PathBuf::from(name), dir.join(name)] {
            let got = scope.resolve(&path);
            assert!(matches!(got, Err(Refusal::Excluded)), "{path:?}: {got:?}");
        }
    }
    for name in ["notes.txt", "privately", "."] {
        assert!(scope.resolve(name).is_ok(), "{name}");
    }
}
