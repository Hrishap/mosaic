# Core 5a: setup plan from rules, Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `mosaic setup [DIR]` reads a project and prints what it needs and the steps to set it up, changing nothing.

**Architecture:** A `setup` module in `mosaic-planner` turns known files at the top of `DIR` into a `SetupPlan`, reading only through `Scope`. The CLI checks installed tool versions and prints the four groups. No model, no sandbox, no running of project code (5b adds the model, 5c runs steps).

**Tech Stack:** Rust, `serde_json`, `toml` (already in the workspace via `mosaic-broker`; added to `mosaic-planner`). No new external crate.

**Spec:** `docs/superpowers/specs/2026-12-27-core-5-bootstrap-design.md`

## Global Constraints

- Linux only. Build and test in the WSL clone (`~/mosaic`), never under `/mnt/c`.
- `mosaic setup` changes nothing: no file written in `DIR`, no ledger created, no network.
- `DIR` needs a `read` grant; existing exclusions and user exclusions apply. The one exception: key names (never values) of `.env`, `.env.example`, `.env.sample`, `.env.template`.
- Only files at the top of `DIR`. Projects in subfolders are named under "Not determined".
- Every line names its source file. All plan lines come from rules in this part.
- No command is taken from a file's text; steps come from the fixed table below.
- Everything from a file is escaped with `mosaic_broker::escape` before printing.
- Gate: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, all from `core/`.

## Review Focus

1. A multi-line quoted value in `.env` (a private key): no line of it may show up as a key name. Task 2.
2. A project that pins another toolchain (`rust-toolchain.toml`, `go.mod`): the version check must not download or switch anything. Task 3.
3. A malformed or huge `package.json`: listed under "Not determined", other rules still run. Task 1.
4. A `package.json` that is a link leading outside `DIR`: not read, and said so. Task 1.
5. A folder with no known files: says it could not tell, not an empty plan. Task 3.

---

### Task 1: Detection rules

**Files:**
- Create: `core/crates/planner/src/setup.rs`, `core/crates/planner/tests/setup.rs`
- Modify: `core/crates/planner/src/lib.rs` (`pub mod setup;`), `core/crates/planner/src/files.rs` (nothing but visibility, if needed), `core/crates/planner/Cargo.toml` (`toml = "1.2.3"`)

**Interfaces:**
- Consumes: `Scope::resolve`, `Scope::dir`, `files::text(path, cap)`, `files::entries(dir)`.
- Produces:

```rust
pub struct Tool { pub name: Cow<'static, str>, pub wanted: Option<String>, pub source: String }
pub struct Step { pub argv: Vec<&'static str>, pub network: bool, pub source: &'static str }
pub struct Start { pub argv: Vec<&'static str>, pub source: &'static str }
#[derive(Default)]
pub struct SetupPlan {
    pub tools: Vec<Tool>,
    pub steps: Vec<Step>,
    pub start: Vec<Start>,
    pub settings: Vec<Setting>,      // filled by Task 2
    pub undetermined: Vec<String>,   // already safe to print
}
pub fn detect(scope: &Scope) -> SetupPlan
```

**Rules** are one `const RULES: &[Rule]` table (`marker`, `tool`, `steps`, `start`); `detect` has no per-language code except reading `wanted` and `package.json` scripts. A marker starting with `*` matches by suffix. Steps run in the order given; "net" means `network`.

| Marker | Tool | Steps | Start |
|---|---|---|---|
| `package.json` + `package-lock.json`, or no lock | `node`, `npm` | `npm ci` / `npm install` (net); `npm run build` if `scripts.build` | `npm start`, else `npm run dev`, if scripted |
| `pnpm-lock.yaml` | `node`, `pnpm` | `pnpm install --frozen-lockfile` (net); `pnpm run build` if scripted | `pnpm run dev` / `pnpm start` |
| `yarn.lock` | `node`, `yarn` | `yarn install --frozen-lockfile`, or `--immutable` with `.yarnrc.yml` (net); `yarn run build` if scripted | `yarn run dev` / `yarn start` |
| `bun.lock`, `bun.lockb` | `bun` | `bun install --frozen-lockfile` (net); `bun run build` if scripted | `bun run dev` |
| `deno.json`, `deno.jsonc` | `deno` | `deno install` (net) | none |
| `Cargo.toml` | `cargo` | `cargo fetch` (net); `cargo build` | `cargo run` if `src/main.rs` or `[[bin]]` |
| `go.mod` | `go` | `go mod download` (net); `go build ./...` | `go run .` if `main.go` |
| `requirements.txt` | `python3` | `python3 -m venv .venv`; `.venv/bin/pip install -r requirements.txt` (net) | none |
| `pyproject.toml` without it | `python3` | venv; `.venv/bin/pip install -e .` (net) only with `[build-system]` or `[project]`, else a note | none |
| `Pipfile`, without the two above | `python3`, `pipenv` | none, noted | none |
| `setup.py`, without the three above | `python3` | none, noted | none |
| `environment.yml` | `conda` | none, noted | none |
| `pom.xml` | `java`, `mvn` (no `mvn` with `mvnw`) | `mvn package -DskipTests` (net), `./mvnw` with the wrapper | none |
| `build.gradle(.kts)`, `settings.gradle(.kts)` | `java`, `gradle` (no `gradle` with `gradlew`) | `gradle assemble` (net), `./gradlew` with the wrapper | none |
| `build.sbt` | `java`, `sbt` | `sbt compile` (net) | `sbt run` |
| `Gemfile` | `ruby`, `bundle` | `bundle install` (net) | none |
| `composer.json` | `php`, `composer` | `composer install` (net) | none |
| `*.sln`, `*.slnx`, `*.csproj`, `*.fsproj`, `*.vbproj` | `dotnet` | `dotnet restore` (net); `dotnet build --no-restore` | `dotnet run` if there is a project file |
| `pubspec.yaml` | `dart`, or `flutter` if it uses `sdk: flutter` | `dart pub get` / `flutter pub get` (net) | none |
| `mix.exs` | `mix` | `mix deps.get` (net); `mix compile` | none |
| `Package.swift` | `swift` | `swift package resolve` (net); `swift build` | `swift run` |
| `stack.yaml` | `stack` | `stack build` (net) | none |
| `*.cabal` without it | `cabal` | `cabal update` (net); `cabal build` (net) | `cabal run` |
| `build.zig` | `zig` | `zig build` (net with `build.zig.zon`) | none |
| `CMakeLists.txt` | `cmake` | `cmake -S . -B build`; `cmake --build build` | none |
| `meson.build` | `meson` | `meson setup build`; `meson compile -C build` | none |
| `Makefile`, `GNUmakefile`, only if nothing else had steps | `make` | `make` | none |

`global.json` and `mise.toml` are noted as "seen, not read". A script line (`run build`, the start command) names `package.json` as its source.

`.tool-versions` (`name version` per line) adds or versions a tool of any name matching `[a-z0-9._-]{1,32}`. A name not in the table is never run; if not found it shows "not checked" and gets no Install line. asdf names `nodejs`, `golang`, `python`, `rust`, `erlang` and `maven` are mapped to their programs.

When no row matches, a note lists up to five most common file extensions at the top of `DIR` and its subfolders one level down: "no rule for this project; found `.ml`, `.mli` files".

`wanted` comes from: `.tool-versions` first, then `.nvmrc`, `.node-version` or `engines.node`, `rust-toolchain.toml` or `rust-toolchain`, the `go` line (as `>=`), `.python-version` or `requires-python`, `.ruby-version`; other tools have none.

Tool names are `Cow<'static, str>` (`Tool.name`), since `.tool-versions` can name any. `wanted` is kept only if it is 1 to 32 characters of `[A-Za-z0-9._<>=^~*|, -]` after trimming (a leading `v` is dropped); otherwise `None` plus a note. Files are read with a 256 KiB cap; a cut, unparsable or refused file gets a note naming it. A subfolder (not excluded) holding any file of the first column gets "Not determined: `<name>/` has its own project files".

- [ ] **Step 1: Write the failing tests** in `tests/setup.rs`, with a helper `fn scope(files: &[(&str, &str)]) -> (TempDir, Scope)` that writes the files into `repo/` and a grants file with `read` over the temp dir.
  - `node_with_lock`: `package.json` with `scripts.build` and `scripts.dev`, `package-lock.json`, `.nvmrc` = `v20\n` → tools `[("node", Some("20"), ".nvmrc")]`; steps `["npm","ci"]` network, `["npm","run","build"]` not; start `["npm","run","dev"]`.
  - `every_row`: a loop over `(marker files, expected argv and network)` for every table row.
  - `unknown_language_is_named`: only `main.ml` → no steps, a note contains `.ml`.
  - `unknown_tool_is_listed`: `.tool-versions` = `erlang 27` → tool `erlang`, wanted `27`; a line `../x 1` is dropped.
  - `bad_package_json_keeps_other_rules`: `package.json` = `{` plus a `Cargo.toml` → cargo steps present, a note contains `package.json`.
  - `huge_package_json`: 300 KiB → no node steps, a note contains `package.json`.
  - `link_out_is_not_read`: `package.json` symlinked to a file outside `repo/` → no node tool, a note contains `package.json`.
  - `hostile_version_is_dropped`: `.nvmrc` = `20; rm -rf /` → `wanted == None`.
  - `subfolder_project_is_named`: `api/go.mod` → no go steps, a note contains `api/`.
- [ ] **Step 2:** `cargo test -p mosaic-planner --test setup` → FAIL (no `setup` module).
- [ ] **Step 3:** Implement `detect` in `setup.rs`.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat(core): detect what a project needs`.

### Task 2: Setting names

**Files:**
- Modify: `core/crates/planner/src/setup.rs`, `core/crates/planner/src/scope.rs`, `core/crates/planner/tests/setup.rs`

**Interfaces:**
- Produces: `pub struct Setting { pub key: String, pub source: &'static str, pub present: bool }`; `Scope::env_file(&self, name: &'static str) -> Option<PathBuf>` (crate-visible).

`env_file` returns `dir/name` only for the four names, when it is a regular file (not a link), has one hard link, is not in the user's exclusions, and passes `grants.check(Class::Read, …)`. `resolve` stays unchanged, so `ask` and the index still refuse these files.

Settings are the keys of `.env.example`, `.env.sample`, `.env.template` (first source wins, no duplicates); `present` is whether `.env` has the key. A key is `[A-Za-z_][A-Za-z0-9_]{0,127}`, optionally after `export `, before `=`. **The parser tracks open quotes**: after `KEY="` or `KEY='` with no closing quote, every line up to the closing quote is part of the value and yields no key. At most 100 keys and 64 KiB per file; beyond that, a note. Values are never stored in any variable that outlives the line.

- [ ] **Step 1: Write the failing tests**
  - `keys_only`: `.env.example` = `A=\nexport B=x\n# C=1\n`, `.env` = `A=MARKER\n` → keys `A` present, `B` missing; `format!("{plan:?}")` does not contain `MARKER` (derive `Debug`).
  - `multiline_value_yields_no_keys`: `.env` = `K="-----BEGIN\nMIIEMARKER=\n-----END"\nZ=1\n`, example lists `K`, `Z` → both present, no key contains `MARKER`. Run the same text as `.env.example` → keys are exactly `K`, `Z`.
  - `env_stays_excluded_for_reads`: `scope.resolve(".env.example")` is `Err(Refusal::Excluded)`.
  - `linked_or_user_excluded_env_is_skipped`: symlinked `.env`; and `scope.exclude([repo/.env.example])` → no settings.
- [ ] **Step 2:** `cargo test -p mosaic-planner --test setup` → FAIL.
- [ ] **Step 3:** Implement `env_file` and the key reader. Open with the same checks as `files::open`.
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(core): list setting names a project needs`.

### Task 3: `mosaic setup`

**Files:**
- Create: `core/crates/cli/src/setup.rs`, `core/crates/cli/tests/setup.rs`
- Modify: `core/crates/cli/src/main.rs` (`Setup { dir: PathBuf }`, default `.`), `core/crates/cli/src/ask.rs` (move the scope-with-exclusions block at the top of `run` into `pub(crate) fn scoped(db, grants, dir) -> Result<Option<(Grants, Scope, Vec<PathBuf>)>, Box<dyn Error>>`, used by both), `core/README.md`

**Interfaces:**
- Consumes: `setup::detect`, `SetupPlan`.
- Produces: `fn installed(tool: &str, avoid: &Path) -> Option<String>` (version text, `None` if not found); used again by 5c.

**Version check:** only for tool names in `RULES`. Find the tool in the absolute entries of `PATH` that are not under `DIR`; run it with `--version` (`go version`, `java -version` reads stderr) with working folder `/`, `RUSTUP_AUTO_INSTALL=0`, `GOTOOLCHAIN=local`, `MISE_AUTO_INSTALL=0`, `MISE_EXEC_AUTO_INSTALL=0`, stdin null, killed after 5 s. The result is the first run of digits and dots (for `java`, after `version "`). The child's `PATH` is the same filtered list. `sbt`, `dart` and `flutter` are never asked. A tool is "differs" only when `wanted` is plain digits and dots and the installed version does not start with it on a `.` boundary; a range is shown as "wants …, has …" without a verdict.

**Output**, groups in this order, an empty group omitted:

```
Needs
  node 20          installed: 18.19.1, differs      (.nvmrc)
Steps (not run; `--run` is not built yet)
  1. npm ci        network, cannot be undone        (package-lock.json)
  2. npm run build cannot be undone                 (package.json)
For you
  Install node 20
  Set in .env: DATABASE_URL                         (.env.example)
  Start with: npm run dev                           (package.json)
Not determined
  System software and services: README, Dockerfile and code were not read
Nothing was changed.
```

"Install X" appears for a tool that is missing or differs. If `.env` was not read in full, the line is "Check in .env (could not be fully read): X". With project files only in a subfolder, the wording is "at the top of this folder". The "were not read" line is always present in 5a. With no tools, steps or settings, "Not determined" starts with `No known project files here; I could not tell how to set this up`.

- [ ] **Step 1: Write the failing tests** (`tests/setup.rs`, temp HOME like `tests/cli.rs`)
  - `prints_the_plan_and_changes_nothing`: Node sample → stdout has `npm ci`, `network, cannot be undone`, `(.nvmrc)`, `Nothing was changed.`; the folder's file list and contents are unchanged; `~/.local/share/mosaic/ledger.db` does not exist.
  - `secrets_never_printed`: `.env` value `MARKER123` → absent from stdout and stderr.
  - `version_check_runs_outside_the_project`: a fake `cargo` earlier on `PATH` that writes `$PWD $RUSTUP_AUTO_INSTALL` to a file → file says `/ 0`. A fake `cargo` inside `DIR`, with `DIR` on `PATH`, is never run.
  - `unknown_folder_says_so`: empty folder → the `No known project files` line.
  - `needs_a_read_grant`: no grants file → failure, `everything is denied`.
- [ ] **Step 2:** `cargo test -p mosaic-cli --test setup` → FAIL.
- [ ] **Step 3:** Implement the command, the version check and the printing.
- [ ] **Step 4:** `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test` → all pass (existing `ask` tests cover the moved block).
- [ ] **Step 5:** Add a `mosaic setup` section to `core/README.md`: what it reads, the `.env` key-name exception, that nothing is run. Commit `feat(core): mosaic setup prints a plan`.
