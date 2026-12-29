use mosaic_broker::grants::Grants;
use mosaic_planner::scope::{Refusal, Scope};
use mosaic_planner::setup::{detect, known, SetupPlan};
use std::fs;
use std::os::unix::fs::{symlink, PermissionsExt};
use tempfile::TempDir;

fn scope(files: &[(&str, &str)]) -> (TempDir, Scope) {
    let tmp = tempfile::tempdir().unwrap();
    let base = tmp.path().canonicalize().unwrap();
    fs::create_dir(base.join("repo")).unwrap();
    for (name, body) in files {
        let path = base.join("repo").join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, body).unwrap();
    }
    let grants = base.join("grants.toml");
    fs::write(&grants, format!("[grants]\nread = [{base:?}]\n")).unwrap();
    let grants = Grants::load(&grants).unwrap();
    let scope = Scope::new(grants, &base.join("repo"), &base.join("l.db")).unwrap();
    (tmp, scope)
}

fn plan(files: &[(&str, &str)]) -> SetupPlan {
    detect(&scope(files).1)
}

fn tools(p: &SetupPlan) -> Vec<(&str, Option<&str>, &str)> {
    p.tools
        .iter()
        .map(|t| (&*t.name, t.wanted.as_deref(), t.source.as_str()))
        .collect()
}

fn steps(p: &SetupPlan) -> Vec<(String, bool)> {
    p.steps
        .iter()
        .map(|s| (s.argv.join(" "), s.network))
        .collect()
}

fn starts(p: &SetupPlan) -> Vec<String> {
    p.start.iter().map(|s| s.argv.join(" ")).collect()
}

fn noted(p: &SetupPlan, what: &str) -> bool {
    p.undetermined.iter().any(|n| n.contains(what))
}

#[test]
fn node_with_lock() {
    let p = plan(&[
        (
            "package.json",
            r#"{"scripts":{"build":"x","dev":"rm -rf /"}}"#,
        ),
        ("package-lock.json", "{}"),
        (".nvmrc", "v20\n"),
    ]);
    assert_eq!(
        tools(&p),
        [
            ("node", Some("20"), ".nvmrc"),
            ("npm", None, "package-lock.json")
        ]
    );
    assert_eq!(
        steps(&p),
        [("npm ci".into(), true), ("npm run build".into(), false)]
    );
    assert_eq!(starts(&p), ["npm run dev"]);
    assert!(p.settings.is_empty() && p.undetermined.is_empty(), "{p:?}");
}

type Row = (
    &'static [&'static str],
    &'static [&'static str],
    &'static [(&'static str, bool)],
    &'static [&'static str],
);

#[test]
fn every_row() {
    const PKG: &str = "package.json";
    const VENV: (&str, bool) = ("python3 -m venv .venv", false);
    // Marker files, tools, steps with network, start.
    let rows: &[Row] = &[
        (
            &[PKG],
            &["node", "npm"],
            &[("npm install", true), ("npm run build", false)],
            &["npm start"],
        ),
        (
            &[PKG, "package-lock.json"],
            &["node", "npm"],
            &[("npm ci", true), ("npm run build", false)],
            &["npm start"],
        ),
        (
            &[PKG, "pnpm-lock.yaml", "package-lock.json"],
            &["node", "pnpm"],
            &[
                ("pnpm install --frozen-lockfile", true),
                ("pnpm run build", false),
            ],
            &["pnpm run dev"],
        ),
        (
            &[PKG, "yarn.lock"],
            &["node", "yarn"],
            &[
                ("yarn install --frozen-lockfile", true),
                ("yarn run build", false),
            ],
            &["yarn run dev"],
        ),
        (
            &[PKG, "bun.lock"],
            &["bun"],
            &[
                ("bun install --frozen-lockfile", true),
                ("bun run build", false),
            ],
            &["bun run dev"],
        ),
        (
            &[PKG, "bun.lockb"],
            &["bun"],
            &[
                ("bun install --frozen-lockfile", true),
                ("bun run build", false),
            ],
            &["bun run dev"],
        ),
        (&["deno.json"], &["deno"], &[("deno install", true)], &[]),
        (
            &["Cargo.toml"],
            &["cargo"],
            &[("cargo fetch", true), ("cargo build", false)],
            &[],
        ),
        (
            &["go.mod"],
            &["go"],
            &[("go mod download", true), ("go build ./...", false)],
            &[],
        ),
        (
            &["go.mod", "main.go"],
            &["go"],
            &[("go mod download", true), ("go build ./...", false)],
            &["go run ."],
        ),
        (
            &["requirements.txt", "pyproject.toml"],
            &["python3"],
            &[VENV, (".venv/bin/pip install -r requirements.txt", true)],
            &[],
        ),
        (&["pyproject.toml"], &["python3"], &[VENV], &[]),
        (
            &["pom.xml"],
            &["java", "mvn"],
            &[("mvn package -DskipTests", true)],
            &[],
        ),
        (
            &["build.gradle"],
            &["java", "gradle"],
            &[("gradle assemble", true)],
            &[],
        ),
        (
            &["build.gradle.kts"],
            &["java", "gradle"],
            &[("gradle assemble", true)],
            &[],
        ),
        (
            &["build.sbt"],
            &["java", "sbt"],
            &[("sbt compile", true)],
            &["sbt run"],
        ),
        (
            &["Gemfile"],
            &["ruby", "bundle"],
            &[
                ("bundle config set --local path vendor/bundle", false),
                ("bundle install", true),
            ],
            &[],
        ),
        (
            &["composer.json"],
            &["php", "composer"],
            &[("composer install", true)],
            &[],
        ),
        (
            &["a.sln"],
            &["dotnet"],
            &[
                ("dotnet restore", true),
                ("dotnet build --no-restore", false),
            ],
            &[],
        ),
        (
            &["a.csproj"],
            &["dotnet"],
            &[
                ("dotnet restore", true),
                ("dotnet build --no-restore", false),
            ],
            &["dotnet run"],
        ),
        (
            &["a.fsproj"],
            &["dotnet"],
            &[
                ("dotnet restore", true),
                ("dotnet build --no-restore", false),
            ],
            &["dotnet run"],
        ),
        (&["pubspec.yaml"], &["dart"], &[("dart pub get", true)], &[]),
        (
            &["mix.exs"],
            &["mix"],
            &[("mix deps.get", true), ("mix compile", false)],
            &[],
        ),
        (
            &["Package.swift"],
            &["swift"],
            &[("swift package resolve", true), ("swift build", false)],
            &["swift run"],
        ),
        (
            &["stack.yaml", "a.cabal"],
            &["stack"],
            &[("stack build", true)],
            &[],
        ),
        (
            &["a.cabal"],
            &["cabal"],
            &[("cabal update", true), ("cabal build", true)],
            &["cabal run"],
        ),
        (&["build.zig"], &["zig"], &[("zig build", false)], &[]),
        (
            &["CMakeLists.txt", "Makefile"],
            &["cmake"],
            &[
                ("cmake -S . -B build", false),
                ("cmake --build build", false),
            ],
            &[],
        ),
        (
            &["meson.build"],
            &["meson"],
            &[
                ("meson setup build", false),
                ("meson compile -C build", false),
            ],
            &[],
        ),
        (&["Makefile"], &["make"], &[("make", false)], &[]),
    ];
    for (markers, want_tools, want_steps, want_start) in rows {
        let files: Vec<(&str, &str)> = markers
            .iter()
            .map(|m| match *m {
                PKG => (*m, r#"{"scripts":{"build":"","start":"","dev":""}}"#),
                // pnpm, yarn and bun prefer dev; npm prefers start.
                _ => (*m, ""),
            })
            .collect();
        let p = plan(&files);
        let names: Vec<&str> = p.tools.iter().map(|t| &*t.name).collect();
        assert_eq!(&names, want_tools, "{markers:?}");
        assert!(names.iter().all(|n| known(n)), "{markers:?}");
        let want: Vec<(String, bool)> = want_steps
            .iter()
            .map(|(a, n)| (a.to_string(), *n))
            .collect();
        assert_eq!(steps(&p), want, "{markers:?}");
        assert_eq!(&starts(&p), want_start, "{markers:?}");
    }
}

#[test]
fn versions_come_from_project_files() {
    for (files, want) in [
        (
            [
                ("package.json", r#"{"engines":{"node":">=18 || 20"}}"#),
                ("x", ""),
            ],
            ">=18 || 20",
        ),
        (
            [
                ("Cargo.toml", ""),
                ("rust-toolchain.toml", "[toolchain]\nchannel = \"1.80\""),
            ],
            "1.80",
        ),
        ([("go.mod", "module a\n\ngo 1.22\n"), ("x", "")], ">=1.22"),
        (
            [
                ("pyproject.toml", "[project]\nrequires-python = \">=3.9\""),
                ("x", ""),
            ],
            ">=3.9",
        ),
        ([("Gemfile", ""), (".ruby-version", "3.3.0\n")], "3.3.0"),
        (
            [("go.mod", "go 1.22\n"), (".tool-versions", "go 1.23\n")],
            "1.23",
        ),
    ] {
        let p = plan(&files);
        assert_eq!(p.tools[0].wanted.as_deref(), Some(want), "{files:?}");
    }
}

#[test]
fn unknown_language_is_named() {
    let p = plan(&[("main.ml", ""), ("lib/a.mli", "")]);
    assert!(p.steps.is_empty() && p.tools.is_empty());
    assert!(noted(&p, "`.ml`") && noted(&p, "`.mli`"), "{p:?}");
}

#[test]
fn unknown_tool_is_listed() {
    let p = plan(&[(".tool-versions", "# c\nerlang 27\n../x 1\n")]);
    assert_eq!(tools(&p), [("erl", Some("27"), ".tool-versions")]);
    assert!(!known("erl"));
}

#[test]
fn bad_package_json_keeps_other_rules() {
    let p = plan(&[("package.json", "{"), ("Cargo.toml", "")]);
    assert_eq!(steps(&p)[0].0, "cargo fetch");
    assert_eq!(p.steps.len(), 2);
    assert!(noted(&p, "package.json"), "{p:?}");
}

#[test]
fn huge_package_json() {
    let body = format!("{{\"a\":\"{}\"}}", "x".repeat(300 * 1024));
    let p = plan(&[("package.json", &body)]);
    assert!(p.steps.is_empty() && p.tools.is_empty());
    assert!(noted(&p, "package.json"), "{p:?}");
}

#[test]
fn link_out_is_not_read() {
    let (tmp, scope) = scope(&[]);
    fs::write(tmp.path().join("out.json"), "{}").unwrap();
    symlink("../out.json", scope.dir().join("package.json")).unwrap();
    let p = detect(&scope);
    assert!(p.tools.is_empty() && p.steps.is_empty());
    assert!(noted(&p, "package.json"), "{p:?}");
}

#[test]
fn hostile_version_is_dropped() {
    let p = plan(&[("package.json", "{}"), (".nvmrc", "20; rm -rf /")]);
    assert_eq!(p.tools[0].wanted, None);
    assert!(noted(&p, ".nvmrc"), "{p:?}");
}

#[test]
fn subfolder_project_is_named() {
    let p = plan(&[("api/go.mod", ""), ("node_modules/package.json", "{}")]);
    assert!(p.steps.is_empty());
    assert!(noted(&p, "`api/`"), "{p:?}");
    assert!(!noted(&p, "node_modules"), "{p:?}");
}

#[test]
fn asdf_names_reach_the_tool() {
    let p = plan(&[
        ("package.json", "{}"),
        (
            ".tool-versions",
            "nodejs 20\ngolang 1.22\npython 3.12\nrust 1.80\n",
        ),
    ]);
    assert_eq!(
        tools(&p),
        [
            ("node", Some("20"), ".tool-versions"),
            ("npm", None, "package.json"),
            ("go", Some("1.22"), ".tool-versions"),
            ("python3", Some("3.12"), ".tool-versions"),
            ("cargo", Some("1.80"), ".tool-versions"),
        ]
    );
}

#[test]
fn a_matched_marker_is_not_called_unknown() {
    let p = plan(&[("package.json", "{")]);
    assert!(!noted(&p, "no rule"), "{p:?}");
    let (tmp, scope) = scope(&[]);
    fs::write(tmp.path().join("out"), "").unwrap();
    symlink("../out", scope.dir().join("Cargo.toml")).unwrap();
    let p = detect(&scope);
    assert!(!noted(&p, "no rule"), "{p:?}");
}

#[test]
fn unreadable_folder_is_noted() {
    let (_tmp, scope) = scope(&[("api/go.mod", ""), (".git/x", "")]);
    let api = scope.dir().join("api");
    fs::set_permissions(&api, fs::Permissions::from_mode(0o000)).unwrap();
    let p = detect(&scope);
    fs::set_permissions(&api, fs::Permissions::from_mode(0o700)).unwrap();
    assert!(noted(&p, "`api/` was not read"), "{p:?}");
    assert!(!noted(&p, ".git"), "{p:?}");
}

#[test]
fn long_tool_versions_is_cut() {
    let body: String = (0..70).map(|i| format!("t{i} 1\n")).collect();
    let p = plan(&[(".tool-versions", &body)]);
    assert_eq!(p.tools.len(), 64);
    assert!(noted(&p, ".tool-versions"), "{p:?}");
}

#[test]
fn go_line_comment_is_dropped() {
    let p = plan(&[("go.mod", "go 1.22 // toolchain\n")]);
    assert_eq!(p.tools[0].wanted.as_deref(), Some(">=1.22"));
}

fn settings(p: &SetupPlan) -> Vec<(&str, bool)> {
    p.settings
        .iter()
        .map(|s| (s.key.as_str(), s.present))
        .collect()
}

#[test]
fn keys_only() {
    let p = plan(&[
        (".env.example", "A=\nexport B=x\n# C=1\n"),
        (".env.sample", "A=\nD = 2\n"),
        (".env", "A=MARKER\n"),
    ]);
    assert_eq!(settings(&p), [("A", true), ("B", false), ("D", false)]);
    assert_eq!(p.settings[0].source, ".env.example");
    assert_eq!(p.settings[2].source, ".env.sample");
    assert!(!format!("{p:?}").contains("MARKER"));
}

#[test]
fn multiline_value_yields_no_keys() {
    let text = "K=\"-----BEGIN\nMIIEMARKER=\n-----END\"\nZ=1\n";
    let p = plan(&[(".env", text), (".env.example", "K=\nZ=\n")]);
    assert_eq!(settings(&p), [("K", true), ("Z", true)]);
    assert!(!format!("{p:?}").contains("MARKER"));
    let p = plan(&[(".env.example", text)]);
    assert_eq!(settings(&p), [("K", false), ("Z", false)]);
}

/// No line that any dotenv dialect could hold inside a value becomes a key.
#[test]
fn doubtful_lines_yield_no_keys() {
    for body in [
        "K=\x27\nMARKER=\n\x27\n",
        "K=`\nMARKER=\n`\n",
        "K = \"a\nMARKER=\n\"\n",
        "export K=\"a \\\"\nMARKER=\n\"\n",
        "K=\"{\\\"a\\\": 1,\nMARKER=\n}\"\n",
        "K=\x27a\\\x27\nB=\x27\nMARKER=\n\x27\n",
        "K=\"a\\\"\nB=\"\nMARKER=\n\"\n",
        "K=\"a\" B=\"\nMARKER=\n\"\n",
        "K=\"\"\"\nMARKER=\n\"\"\"\n",
        "a.b-c=\"\nMARKER=\n\"\n",
        "K: \"\nMARKER=\n\"\n",
        "K=\n\"a\nMARKER=\n\"\n",
        "K=-----BEGIN KEY-----\nMARKER=\n-----END KEY-----\n",
        "K=a\\\nMARKER=\n",
        "MARKER==\n",
        "K=\"never closed\nMARKER=\n",
        "A=\x27\\\x27\nB=\"\\\"\n#\x27\nMARKER=\n\"\n",
        "K=a\"\nMARKER=\n\"\n",
        "K=$\x27a\nMARKER=\n\x27\n",
        "K=\"a\"#\"\nMARKER=\n\"\n",
        "K=a\\\n\"\nMARKER=\n\"\n",
        "K=$(cat <<E\nMARKER=\nE\n)\n",
        "# K=\"-----BEGIN\nMARKER=\n-----END\"\n",
        "# c\rK=\"\nMARKER=\n\"\n",
        "K=(\nMARKER=\n)\n",
        "K=${V:-\nMARKER=\n}\n",
        "K={\nMARKER=\n}\n",
        "A=1 cat <<E\nMARKER=\nE\n",
        "K=\"$(echo \"\nMARKER=\n\")\"\n",
    ] {
        let p = plan(&[(".env.example", body)]);
        assert!(!format!("{p:?}").contains("MARKER"), "{body:?} {p:?}");
    }
}

#[test]
fn keys_after_a_closed_value_are_kept() {
    let body = "\u{feff}A=\"say \\\"hi\\\"\" # c\nB=\x27x\x27\nC=ab\"cd\n# D=\"\nE=1\n";
    let p = plan(&[(".env.example", body)]);
    let keys: Vec<&str> = p.settings.iter().map(|s| s.key.as_str()).collect();
    assert_eq!(keys, ["A", "B"], "{p:?}");
    assert!(noted(&p, ".env.example"), "{p:?}");
}

#[test]
fn env_limits_are_noted() {
    let many: String = (0..101).map(|i| format!("K{i}=\n")).collect();
    let p = plan(&[(".env.example", &many)]);
    assert_eq!(p.settings.len(), 100);
    assert!(noted(&p, ".env.example"), "{p:?}");
    let big = format!("A=\n#{}\n", "x".repeat(70 * 1024));
    let p = plan(&[(".env.sample", &big)]);
    assert_eq!(p.settings.len(), 1);
    assert!(noted(&p, ".env.sample"), "{p:?}");
    let long = format!("{}=\n{}=\n", "a".repeat(128), "b".repeat(129));
    assert_eq!(plan(&[(".env.template", &long)]).settings.len(), 1);
}

#[test]
fn env_stays_excluded_for_reads() {
    let (_tmp, scope) = scope(&[(".env.example", "A=\n"), (".env", "")]);
    for name in [".env", ".env.example"] {
        assert!(matches!(scope.resolve(name), Err(Refusal::Excluded)));
    }
}

#[test]
fn linked_or_user_excluded_env_is_skipped() {
    let (_tmp, mut sc) = scope(&[("real", "A=\n"), (".env.example", "B=\n")]);
    symlink("real", sc.dir().join(".env.sample")).unwrap();
    fs::hard_link(sc.dir().join("real"), sc.dir().join(".env.template")).unwrap();
    let example = sc.dir().join(".env.example");
    sc.exclude(vec![example]);
    assert!(detect(&sc).settings.is_empty());
}

#[test]
fn refused_env_is_noted() {
    let files = [("real", "A=\n"), (".env.example", "A=\n")];
    for hard in [false, true] {
        let (_tmp, sc) = scope(&files);
        let env = sc.dir().join(".env");
        if hard {
            fs::hard_link(sc.dir().join("real"), env).unwrap();
        } else {
            symlink("real", env).unwrap();
        }
        let p = detect(&sc);
        assert_eq!(settings(&p), [("A", false)]);
        assert!(noted(&p, "`.env` was not read"), "{p:?}");
    }
    // A protected file is one the grants do not let be read.
    let (tmp, sc) = scope(&[(".env", "A=\n"), (".env.example", "A=\n")]);
    let base = sc.dir().parent().unwrap();
    let mut grants = Grants::load(&base.join("grants.toml")).unwrap();
    grants.protect(sc.dir().join(".env"));
    let sc = Scope::new(grants, sc.dir(), &tmp.path().join("l.db")).unwrap();
    let p = detect(&sc);
    assert_eq!(settings(&p), [("A", false)]);
    assert!(noted(&p, "`.env` was not read"), "{p:?}");
}

#[test]
fn lockfile_without_package_json_is_noted() {
    for lock in ["yarn.lock", "package-lock.json"] {
        let p = plan(&[(lock, "")]);
        assert!(p.steps.is_empty() && p.tools.is_empty());
        assert!(noted(&p, &format!("`{lock}`")), "{p:?}");
    }
}

#[test]
fn other_project_types_are_not_missed() {
    for (file, tool) in [
        ("Pipfile", "pipenv"),
        ("setup.py", "python3"),
        ("environment.yml", "conda"),
    ] {
        let p = plan(&[(file, ""), ("Cargo.toml", "")]);
        assert!(p.tools.iter().any(|t| t.name == tool), "{file} {p:?}");
        assert!(
            noted(&p, &format!("`{file}`: steps not determined")),
            "{p:?}"
        );
    }
    for (file, step) in [
        ("deno.jsonc", "deno install"),
        ("a.slnx", "dotnet restore"),
        ("a.vbproj", "dotnet restore"),
        ("GNUmakefile", "make"),
        ("settings.gradle", "gradle assemble"),
        ("settings.gradle.kts", "gradle assemble"),
    ] {
        let p = plan(&[(file, "")]);
        assert_eq!(steps(&p)[0].0, step, "{file}");
    }
    for file in ["global.json", "mise.toml"] {
        let p = plan(&[(file, "")]);
        assert!(noted(&p, &format!("`{file}` seen, not read")), "{p:?}");
    }
}

#[test]
fn more_version_files_are_read() {
    for (files, want) in [
        (
            [
                ("requirements.txt", ""),
                (".python-version", "# c\n3.12.1\n3.11\n"),
            ],
            "3.12.1",
        ),
        ([("package.json", "{}"), (".node-version", "v22\n")], "22"),
        (
            [("Cargo.toml", ""), ("rust-toolchain", "nightly\n")],
            "nightly",
        ),
        (
            [
                ("Cargo.toml", ""),
                ("rust-toolchain", "[toolchain]\nchannel = \"1.79\""),
            ],
            "1.79",
        ),
    ] {
        let p = plan(&files);
        assert_eq!(p.tools[0].wanted.as_deref(), Some(want), "{files:?}");
    }
}

#[test]
fn wrappers_replace_the_build_tool() {
    for (files, want) in [
        (["build.gradle", "gradlew"], "./gradlew assemble"),
        (["pom.xml", "mvnw"], "./mvnw package -DskipTests"),
    ] {
        let p = plan(&[(files[0], ""), (files[1], "")]);
        assert_eq!(tools(&p), [("java", None, files[0])]);
        assert_eq!(steps(&p), [(want.into(), true)]);
    }
}

#[test]
fn steps_follow_the_files_beside_them() {
    let p = plan(&[(
        "pubspec.yaml",
        "dependencies:\n  flutter:\n    sdk: flutter # c\n",
    )]);
    assert_eq!(tools(&p), [("flutter", None, "pubspec.yaml")]);
    assert_eq!(steps(&p), [("flutter pub get".into(), true)]);
    let p = plan(&[("pyproject.toml", "[tool.ruff]\n")]);
    assert!(noted(&p, "[build-system]"), "{p:?}");
    assert_eq!(p.steps.len(), 1);
    for table in ["[project]\n", "[build-system]\n"] {
        let p = plan(&[("pyproject.toml", table)]);
        assert_eq!(steps(&p)[1].0, ".venv/bin/pip install -e .");
    }
    let p = plan(&[
        ("package.json", "{}"),
        ("yarn.lock", ""),
        (".yarnrc.yml", ""),
    ]);
    assert_eq!(steps(&p)[0].0, "yarn install --immutable");
    let p = plan(&[("build.zig", ""), ("build.zig.zon", "")]);
    assert_eq!(steps(&p), [("zig build".into(), true)]);
}

#[test]
fn start_only_when_it_can_work() {
    for files in [
        &[("Cargo.toml", ""), ("src/main.rs", "")][..],
        &[("Cargo.toml", "[[bin]]\nname = \"a\"\n")],
    ] {
        assert_eq!(starts(&plan(files)), ["cargo run"], "{files:?}");
    }
    for project in ["a.csproj", "a.fsproj", "a.vbproj"] {
        assert_eq!(
            starts(&plan(&[(project, ""), ("a.sln", "")])),
            ["dotnet run"]
        );
    }
    assert!(starts(&plan(&[("a.slnx", "")])).is_empty());
}

#[test]
fn script_lines_name_package_json() {
    let p = plan(&[
        ("package.json", r#"{"scripts":{"build":"","dev":""}}"#),
        ("package-lock.json", "{}"),
    ]);
    assert_eq!(p.steps[0].source, "package-lock.json");
    assert_eq!(p.steps[1].source, "package.json");
    assert_eq!(p.start[0].source, "package.json");
}

#[test]
fn a_partly_read_env_is_marked() {
    let example = (".env.example", "A=\nB=\n");
    assert!(!plan(&[example]).env_partial);
    assert!(!plan(&[example, (".env", "A=1\n")]).env_partial);
    let many: String = (0..101).map(|i| format!("K{i}=\n")).collect();
    let big = format!("A=\n#{}\n", "x".repeat(70 * 1024));
    for body in ["junk\nA=1\n", &many, &big, "A=\0"] {
        assert!(plan(&[example, (".env", body)]).env_partial, "{body:.20}");
    }
    let (_tmp, sc) = scope(&[("real", ""), example]);
    symlink("real", sc.dir().join(".env")).unwrap();
    assert!(detect(&sc).env_partial);
}

#[test]
fn substitutions_in_double_quotes_end_the_scan() {
    for body in [
        "K=\"`echo \"\nMARKER=\n\"`\"\n",
        "K=\"a\n`\"\nMARKER=\n",
        "K=\"${V:-\"\nMARKER=\n\"}\"\n",
        "K=\"${V:-\n\"\nMARKER=\n\"}\"\n",
        "K=\"${V:-\\}\"\nMARKER=\n\"}\"\n",
        "K=\"a} ${V:-\"\nMARKER=\n\"}\"\n",
    ] {
        let p = plan(&[(".env.example", body)]);
        assert!(!format!("{p:?}").contains("MARKER"), "{body:?} {p:?}");
    }
    let p = plan(&[(".env.example", "A=\"${HOME}/x\"\nB=\"${C}-${D}\"\nE=\n")]);
    assert_eq!(p.settings.len(), 3, "{p:?}");
}
