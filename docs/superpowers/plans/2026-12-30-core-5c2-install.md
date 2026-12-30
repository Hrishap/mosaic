# Core 5c-2: install Node and Go, Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `mosaic setup [DIR] --run` installs the Node or Go a project needs, after two approvals, then runs the steps with it.

**Architecture:** A new `executor/src/tools.rs` chooses, looks up, installs and removes releases. An install is a new `ToolCall::ToolInstall`, so it goes through the same broker, approval, token and ledger as a setup step, in the same plan. The CLI adds the lookup prompt before that plan.

**Tech Stack:** Rust, system `/usr/bin/curl` and `/usr/bin/tar`. No new crates.

**Spec:** `docs/superpowers/specs/2026-12-30-core-5c2-tools-design.md` (and `2026-12-27-core-5-bootstrap-design.md`, whose rules hold).

## Global Constraints

- Nothing is contacted before `yes` to the lookup; nothing is downloaded or run before `yes` to the plan. Without `--run` nothing is contacted.
- Publishers are `https://nodejs.org/dist` and `https://go.dev/dl` (which redirects to `dl.google.com`). curl runs as `-q -sS --fail --location --proto =https --proto-redir =https --max-time 600`. No environment variable or project file changes an address.
- A download that does not match the publisher's SHA-256 is deleted and nothing is installed.
- Tools go in `~/.local/share/mosaic/tools/<node|go>-<version>/`, with programs in its `bin/`. The system install is never changed.
- Linux `x86_64` and `aarch64` only.
- Output from a publisher or project is untrusted: print through `escape`.
- Build and test in WSL (`~/mosaic`), never under `/mnt/c`: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, from `core/`. Ask before any download. Tests use `file://` fixtures only.

## Review Focus

1. No network or a captive-portal page at lookup: a plain error, nothing changed (Task 1).
2. A MOSAIC folder left half-deleted (no `bin/node`): not counted as installed, and reinstalled over (Task 2).
3. Ctrl-C mid-download: the leftover `.new-*` folder is never used and the next install removes it (Task 2).
4. A project needs Node and also a missing `pnpm`: stops before the lookup prompt, so nothing is downloaded (Task 4).
5. `.nvmrc` holding `lts/iron`: treated as no version asked, with the existing "not understood" note (Task 4).

---

### Task 1: Choose and look up a release

**Files:** Create `core/crates/executor/src/tools.rs`; modify `lib.rs` (`pub mod tools;`). Test `core/crates/executor/tests/tools.rs`.

**Interfaces, Produces:**

```rust
pub enum Kind { Node, Go }                       // name() -> "node" | "go"; provides() -> ["node","npm","npx"] | ["go","gofmt"]
pub enum Want { Any, Prefix(Vec<u64>), AtLeast(Vec<u64>), Unjudged }
pub fn want(text: Option<&str>) -> Want;
pub fn fits(want: &Want, has: &str) -> bool;     // Any and Unjudged fit everything
pub enum Choice { System, Ours(String), Install }
/// `system`: None when absent or unseen; Some(None) when its version could not be read.
pub fn choose(want: &Want, system: Option<Option<&str>>, ours: &[String]) -> Choice;
pub struct Publishers { pub node_index: String, pub node_base: String, pub go_index: String, pub go_base: String, pub protocol: &'static str }
impl Publishers { pub fn real() -> Publishers; pub fn url(&self, k: Kind, version: &str) -> Option<String>; } // None on other platforms
pub struct Release { pub kind: Kind, pub version: String, pub url: String, pub sha256: String, pub size: u64 }
pub fn lookup(p: &Publishers, k: Kind, want: &Want) -> Result<Release, String>;
```

`real()` uses `{base}/index.json` for Node and `https://go.dev/dl/?mode=json&include=all` for Go, `protocol: "=https"`. Tests set `file://` URLs and `"=file"`.

Release list formats (checked on the live sites 2026-12-30):
- Node `index.json`: array, newest first, of `{"version":"v24.0.0","lts":false|"Name","files":["linux-x64",...]}`. Checksum: the line for `node-v24.0.0-linux-x64.tar.gz` in `{base}/v24.0.0/SHASUMS256.txt`. Size: `Content-Length` of a `--head` request on the archive.
- Go: array of `{"version":"go1.27.5","stable":true,"files":[{"filename","os","arch","sha256","size","kind":"archive"}]}`.

Choosing: skip versions with `-` or `rc`/`beta`, and unstable Go. `Any`/`Unjudged`: newest LTS (Node) or stable (Go). `Prefix`: newest that matches, LTS or not. `AtLeast`: newest LTS that meets it, else newest release that does.

- [ ] **Step 1: Failing tests.**
  - `want_parses`: `None` → `Any`; `"22"` → `Prefix([22])`; `"22.3.x"` → `Prefix([22,3])`; `">=1.22"` and `">= 1.22"` → `AtLeast([1,22])`; `"^18"`, `">=18 <21"` → `Unjudged`.
  - `fits_compares_parts`: `Prefix([2])` does not fit `"22.0.0"`; `AtLeast([1,22])` fits `"1.22"` and `"1.100.0"`, not `"1.9.5"`.
  - `choose_order`: fitting system → `System`; system with unread version → `System`; wrong system, `ours = ["20.1.0","22.4.0","22.10.0"]`, `Prefix([22])` → `Ours("22.10.0")`; nothing fits → `Install`; `Any` with no system and one ours → `Ours`.
  - `lookup_node_picks`: a fixture with `v27.0.0-alpha.1`, `v25.1.0` (lts false), `v24.2.0` (lts), `v22.9.0` (lts): `Any` → 24.2.0; `Prefix([22])` → 22.9.0; `AtLeast([25])` → 25.1.0; `Prefix([23])` → `Err` naming `node 23`. Assert url, sha256 and size of one.
  - `lookup_go_picks_the_archive_for_this_machine`.
  - `lookup_failures_are_words`: missing index file, an HTML page as index, a SHASUMS file without the line, a `sha256` that is not 64 hex: each `Err`, no panic.
- [ ] **Step 2:** `cargo test -p mosaic-executor --test tools` fails to compile.
- [ ] **Step 3:** Implement. curl by absolute path, output capped at 32 MiB.
- [ ] **Step 4:** Tests pass.
- [ ] **Step 5:** Commit `feat(core): choose and look up Node and Go releases`.

### Task 2: Install, list and remove

**Files:** Modify `core/crates/executor/src/tools.rs`. Test `core/crates/executor/tests/tools.rs`.

**Interfaces, Produces:**

```rust
pub fn install(tools: &Path, p: &Publishers, r: &Release, out: &mut dyn FnMut(&[u8])) -> Result<PathBuf, String>; // the version folder
pub fn installed_in(tools: &Path, k: Kind) -> Vec<String>;   // versions whose bin/<node|go> exists
pub fn bin(tools: &Path, k: Kind, version: &str) -> PathBuf;
pub fn remove(tools: &Path, k: Kind, version: &str) -> Result<(), String>;
```

Install: remove any `tools/.new-*`; download into `tools/.new-<kind>-<version>/a.tar.gz` with `--max-filesize <size>`; check size and SHA-256; `tar -xzf a.tar.gz -C <tmp>/t --strip-components=1`; require `t/bin/<node|go>`; remove any old version folder; rename `t` into place; remove the temp folder. One line to `out` before the download (name, version, size) and one after.

- [ ] **Step 1: Failing tests** (fixture archives made with `tar` in a temp dir).
  - `install_then_listed`: folder holds `bin/node`; `installed_in` returns the version; no `.new-*` left.
  - `wrong_checksum_installs_nothing`: `Err` naming `checksum`; `tools` is empty.
  - `larger_than_listed_or_cut_download_installs_nothing`.
  - `archive_without_the_program_installs_nothing`.
  - `half_deleted_copy_is_not_listed_and_is_replaced`.
  - `leftover_from_a_killed_run_is_removed`.
  - `remove_deletes_only_that_version`; removing an absent one is `Ok`.
- [ ] **Step 2:** Tests fail to compile.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests pass.
- [ ] **Step 5:** Commit `feat(core): install and remove tools, checked by sha256`.

### Task 3: An install is a tool call

**Files:** Create `contracts/tool.install.v1.schema.json`. Modify `core/crates/contracts/src/lib.rs`, `core/crates/broker/src/plan.rs`, `core/crates/executor/src/{lib.rs,undo.rs}`, `core/crates/cli/src/main.rs` (`describe`, `undo`). Test `contracts/tests/validate.rs`, `broker/tests/broker.rs`, `executor/tests/setup.rs`.

**Interfaces, Consumes:** Task 2's functions, `Publishers`.
**Produces:**
- `ToolCall::ToolInstall { dir: PathBuf, tool: String, version: String, url: String, sha256: String, size: u64 }`, wire name `tool.install`. Schema: `tool` is `node` or `go`; `version` `^[0-9]+\.[0-9]+(\.[0-9]+)?$`; `sha256` `^[0-9a-f]{64}$`; `url` 1 to 256 characters; `size` 1 to 500000000.
- `class()` `External`; `reversible()` `true`.
- `Executor::with_tools(self, dir: PathBuf, publishers: Publishers) -> Executor`.

- [ ] **Step 1: Failing tests.**
  - `tool_install_round_trips`; a `tool` of `python`, a version of `../x` are refused.
  - `tool_install_needs_modify_and_external`, and refuses a `dir` holding protected files, as `setup.step` does.
  - `tool_install_prompt`: holds `folder: <dir>`, `install: node 24.2.0`, `from: <url>`, `size: 54.2 MB`, `sha256: <hex>`; no "cannot be undone".
  - `install_is_recorded_and_undone`: status done, `can_undo`; `undo(id)` removes the folder and marks the entry undone; a second undo is refused.
  - `install_from_another_address_is_refused` (url differs from `publishers.url`): status failed, nothing downloaded.
  - `failed_install_stops_the_steps`.
  - `without_tools_it_is_unsupported`: no ledger entry.
- [ ] **Step 2:** Tests fail to compile.
- [ ] **Step 3:** Implement. Broker: the same checks as `SetupStep` with `network: true`. Undo of an install has no inverse call: remove the folder, then `ledger.mark_undone`. `describe` gives `tool.install node 24.2.0`. `mosaic undo` calls `with_tools` with `~/.local/share/mosaic/tools` and `Publishers::real()`.
- [ ] **Step 4:** `cargo test` passes.
- [ ] **Step 5:** Commit `feat(core): a tool install is approved, recorded and undoable`.

### Task 4: `setup --run` installs what is needed

**Files:** Modify `core/crates/cli/src/{main.rs,setup.rs}`, `core/README.md`. Test `core/crates/cli/tests/setup.rs` and the unit tests in `cli/src/setup.rs`.

**Interfaces, Consumes:** `want`, `choose`, `installed_in`, `bin`, `lookup`, `Kind::provides`, `with_tools`, `ToolCall::ToolInstall`.

Behaviour:
- `render`: for `node` and `go`, the Needs line says `installed by MOSAIC: <v>` when `choose` gives `Ours`; `--run installs it` in place of the "Install <name>" line under "For you" when it gives `Install`; for `Unjudged`, adds `version not judged`.
- `run_steps`: decide a `Choice` per Node/Go tool before the missing-program check. Programs a chosen or to-be-installed tool `provides` are neither missing nor hidden. The `Ours` and to-be-installed `bin` folders go first in the sandbox `PATH`.
- Every existing refusal (bwrap, missing or hidden programs, grants, protected folder, cache, not a terminal) happens before the lookup prompt. The broker check includes the step calls, plus the `external` grant when something will be installed.
- Lookup prompt, only when a `Choice` is `Install` (exact copy): `Look up <what> at <hosts>? Nothing is downloaded yet.` where `<what>` is e.g. `node (latest LTS)`, `node 22`, `go >=1.22`. Saying no prints "Nothing was changed."
- A lookup error stops with its message; nothing is changed.
- The plan then holds one `ToolInstall` per release, then the steps: one approval.
- After the run, for each installed tool: `Remove it with: mosaic undo <id>` (with the ledger and grants flags, as `undo_hint` does).
- `render`'s "not tested yet" is unchanged.

- [ ] **Step 1: Failing tests.**
  - `plan_says_run_installs_missing_node` (PATH without node; output holds `--run installs it`; nothing under `tools/`).
  - `plan_names_mosaics_copy` (a fake `tools/node-22.1.0/bin/node`).
  - `missing_pnpm_stops_before_the_lookup` (at a terminal: no `Look up`).
  - `saying_no_to_the_lookup_changes_nothing` (at a terminal, answer `no`: `Nothing was changed.`, no ledger file, no `tools/`).
  - `lts_name_in_nvmrc_is_no_version`.
  - `run_uses_mosaics_copy_without_asking` (the fake copy's `npm` writes a marker; approve once; marker exists).
  - Unit test in `setup.rs`: the lookup prompt's text for a node and a go want.
- [ ] **Step 2:** `cargo test -p mosaic-cli` fails.
- [ ] **Step 3:** Implement. README: what is installed, where, the two prompts, `mosaic undo`, the platforms, pnpm and yarn not installed.
- [ ] **Step 4:** `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` pass.
- [ ] **Step 5:** Commit `feat(core): setup --run installs Node and Go`.

### Task 5: Real projects

**Files:** Modify `core/crates/cli/src/setup.rs` (`TESTED`) only if both runs pass.

- [ ] **Step 1:** Ask the user before downloading, with sizes from the lookup prompt's result (Node about 57 MB, Go about 70 MB), plus what the projects' libraries add.
- [ ] **Step 2:** In WSL, with no Linux node or go installed: a small Node project with one dependency and a `build` script, and a small Go module with one dependency. `mosaic setup <dir> --run` for each.
  Expected: two prompts, the tool installs, every step is done, `mosaic undo <id>` removes the tool.
- [ ] **Step 3:** If both pass, add `"npm"` and `"go"` to `TESTED`, update the test that marks untested steps, commit `feat(core): Node and Go steps are tested`. If not, record why and leave `TESTED`.
