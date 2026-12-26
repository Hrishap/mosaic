# Core 4a: index and search, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `mosaic index add ~/Documents` then `mosaic search "rent receipt"` prints matching files and lines, including a file changed since, and nothing excluded.

**Architecture:** A module in `mosaic-planner` (4b needs it there; a new crate would form a cycle) keeps an SQLite FTS5 database, `index.db`, beside the ledger. Every file passes the existing `Scope` rules when read and again when shown. There is no background process: search refreshes first.

**Tech Stack:** Rust 2021; `rusqlite` 0.44 with `bundled` (already used by the ledger; FTS5 is enabled in it). No new third-party dependency.

**Spec:** `docs/superpowers/specs/2026-12-26-core-4-index-design.md`.

## Global Constraints

- Work in the WSL clone `~/mosaic`, never under `/mnt/c`. Branch `core-4a-index`. Tests use temp homes only.
- A folder must be inside a `read` grant. `/`, the home folder, any folder containing it, and excluded locations are refused.
- The fixed exclusion list cannot be lifted. Links are not followed; hard-linked files are skipped.
- User exclusions apply to the index and to `mosaic ask` reading and moving inside `--dir`.
- Text of anything excluded or removed must not remain in the bytes of `index.db`.
- `index.db` is mode 0600 and protected from every tool like the ledger.
- Every result is checked again before it is shown. Paths and lines are escaped.
- At most 20 files and 3 lines each, and the output says when there were more. Files over 1 MiB or not UTF-8 are skipped and counted.
- Checks, from `core/`: `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`.

## Review Focus

1. A word from a removed or excluded file still in the raw bytes of `index.db` (Task 2).
2. Query text read as FTS syntax: `"`, `*`, `NEAR(`, `a:b`, `-x` (Task 3).
3. A grant revoked, or a virtual environment or hard link appearing, after indexing (Tasks 2, 3).
4. A file rewritten with the same size and modification time (Task 2).
5. A file name holding newlines or non-UTF-8 bytes (Tasks 3, 4).

## Files

| File | Holds |
|---|---|
| `core/crates/planner/src/{scope,repo,actions}.rs`, `broker/src/grants.rs` | user exclusions; `Grants: Clone` |
| `core/crates/planner/src/index.rs` (new) | store, refresh, search |
| `core/crates/cli/src/index.rs` (new), `main.rs`, `ask.rs` | commands, protection, exclusions in `ask` |
| `core/tests/demo-index.sh`, `core/README.md` | demo and docs |

---

### Task 1: User exclusions in `Scope`

**Files:** Modify `planner/src/{scope,repo,actions}.rs`, `broker/src/grants.rs`. Test `planner/tests/{scope,actions,ask}.rs`.

**Interfaces — Produces:** `Scope::exclude(&mut self, paths: Vec<PathBuf>)` (absolute paths; each hides itself and everything below). `Grants` derives `Clone`.

- [ ] **Step 1: Failing tests,** with `private/` and `secret.txt` excluded:
  - `resolve` gives `Err(Refusal::Excluded)` for `secret.txt`, `private/a`, and a link pointing at either;
  - `list_folder` marks them `(excluded)`; `search_text` finds nothing in them;
  - `git_diff` and `git_status` show no content of a changed excluded file, and count it;
  - `propose` refuses a move from or to them.
- [ ] **Step 2:** `cargo test -p mosaic-planner` fails.
- [ ] **Step 3:** Check in `walk` at every hop, in `repo.rs` `hidden`/`hidden_folder`, and on the final name in `actions.rs` `source`/`destination`, which append it without `resolve`.
- [ ] **Step 4:** passes. **Step 5:** Commit `feat(core): user exclusions`.

### Task 2: The store and the refresh

**Files:** Create `planner/src/index.rs`, `planner/tests/index.rs`. Modify `planner/Cargo.toml`, `lib.rs`; make `files::text` and `SEARCH_FILE_CAP` `pub(crate)`.

**Interfaces — Consumes:** `Scope::{new, exclude, resolve}`, `excluded`, `holds_venv`. **Produces:**

```rust
pub fn path_beside(ledger: &Path) -> PathBuf;                       // <ledger folder>/index.db
pub fn exclusions(path: &Path) -> Result<Vec<PathBuf>, IndexError>; // empty, creating nothing, if absent
pub struct Index;
impl Index {
    pub fn open(path: &Path) -> Result<Index, IndexError>;
    pub fn add(&mut self, grants: &Grants, ledger: &Path, home: &Path, folder: &Path) -> Result<Folder, IndexError>;
    pub fn remove(&mut self, folder: &Path) -> Result<bool, IndexError>;
    pub fn exclude(&mut self, path: &Path) -> Result<PathBuf, IndexError>; // returns what was stored
    pub fn include(&mut self, path: &Path) -> Result<bool, IndexError>;
    pub fn refresh(&mut self, grants: &Grants, ledger: &Path) -> Result<Vec<Folder>, IndexError>;
    pub fn rebuild(&mut self, grants: &Grants, ledger: &Path) -> Result<Vec<Folder>, IndexError>;
    pub fn delete(&mut self) -> Result<(), IndexError>;                  // folders and text; exclusions stay
    pub fn excluded(&self) -> Result<Vec<PathBuf>, IndexError>;
}
pub struct Folder { pub path: PathBuf, pub state: State, pub files: usize, pub skipped: usize }
pub enum State { UpToDate, PermissionRequired, Unavailable, Failed(String) }
```

Decisions:
- Tables: `folders(path BLOB)`, `excludes(path BLOB)`, `files(id, path BLOB UNIQUE, size, mtime_ns, ctime_ns, skipped)`, and FTS5 `docs(body)` keyed by `files.id`, tokenizer `unicode61 remove_diacritics 0`.
- Erasure: `PRAGMA secure_delete=ON` **and** FTS5's own `secure-delete` option, which the pragma does not cover. Default rollback journal, not WAL. `VACUUM` after `remove`, `exclude` and `delete`.
- Refresh builds one `Scope` per folder. Folders go through `resolve`; a file is only `stat`ed unless its size, mtime or ctime changed or it is new, and then it is `resolve`d and read. Rows not seen in the walk are erased, including all rows of a folder that is not `UpToDate`.

- [ ] **Step 1: Failing tests:**
  - added files are counted; a binary and a 2 MiB file count as skipped;
  - `.env`, `id_rsa`, `venv/x`, a hard link and a symlink to an outside file are absent: their unique words never appear in the bytes of `index.db`;
  - after `remove`, `exclude`, `delete`, or deleting the file and refreshing, its unique word is not in the bytes;
  - a rewrite keeping size and mtime (`File::set_times`) is reread;
  - a revoked grant gives `PermissionRequired` and erases; a moved folder gives `Unavailable`;
  - `add` refuses `/`, `home`, the parent of `home`, a `.ssh` folder, a file, and an ungranted folder;
  - `delete` keeps `excluded()`; the new database has mode `0o600`.
- [ ] **Step 2:** fails. **Step 3:** implement. **Step 4:** passes.
- [ ] **Step 5:** Commit `feat(core): index allowed folders`.

### Task 3: Search

**Files:** Modify `planner/src/index.rs`. Test `planner/tests/index.rs`.

**Interfaces — Produces:**

```rust
pub struct Hit { pub path: PathBuf, pub lines: Vec<(usize, String)> }
pub struct Results { pub hits: Vec<Hit>, pub more: bool }
impl Index { pub fn search(&mut self, grants: &Grants, ledger: &Path, query: &str) -> Result<Results, IndexError>; }
```

Words are the alphanumeric runs of `query`, lowercased; each goes to FTS5 as a quoted string, all required. No words is an error, `nothing to search for`. Shown lines are those holding any word as a whole token, cut to 500 characters. Order: `bm25`, then path. Each hit passes `Scope::resolve` for its folder first; one that fails is dropped and erased. `search` does not refresh.

- [ ] **Step 1: Failing tests:**

```rust
assert_eq!(names(search("Rent RECEIPT")), ["a.txt"]);   // both words, any case
assert!(search("rent missingword").hits.is_empty());
for q in ["\"", "*", "NEAR(", "a:b", "-x", "rent OR"] { let _ = index.search(&g, &db, q); } // never a syntax error
```

Also: 25 matching files give 20 hits and `more`; a file excluded after indexing, without a refresh, is not returned; one replaced by a hard link is not returned.
- [ ] **Step 2:** fails. **Step 3:** implement. **Step 4:** passes.
- [ ] **Step 5:** Commit `feat(core): search the index`.

### Task 4: Commands

**Files:** Create `cli/src/index.rs`, `cli/tests/index.rs`. Modify `cli/src/{main,ask}.rs`.

**Produces:** the spec's command table: `index [add|remove|exclude|include|rebuild|delete]` and `search <words>...`.

- `load_grants` protects `index.db` and its sidecars beside both ledger paths.
- `search`: refresh, report any folder not up to date on stderr, then `path:line: text`; `more results not shown` when cut; `no matches` when none. Exit 0 either way.
- `index` alone lists folders with state and counts, and exclusions. With nothing allowed it says `no folder is indexed` and creates no database. The same for `search`.
- `add`/`remove` and `exclude`/`include` print the reversing command, quoted as `undo_hint` does, with the given `--ledger`/`--grants`.
- `delete` needs a terminal and `yes`, through the existing `Terminal`, after saying it cannot be undone.
- `ask::run` calls `scope.exclude(index::exclusions(..)?)`; if that fails, `ask` fails.

- [ ] **Step 1: Failing tests** (as `cli/tests/ask.rs` does): add, search, change the file, search again finds the new text; `.env` content never printed; a file name with a newline prints on one line; `delete` through a pipe changes nothing, `no` changes nothing, `yes` removes; `ask` cannot read a user-excluded file.
- [ ] **Step 2:** fails. **Step 3:** implement. **Step 4:** passes.
- [ ] **Step 5:** Commit `feat(core): mosaic index and search`.

### Task 5: Demo, docs, measurement

**Files:** Create `core/tests/demo-index.sh`. Modify `core/README.md`.

- [ ] **Step 1:** Script, modelled on `tests/demo.sh` (temp `HOME`, each check on its own line): add, search, change, search, exclude, search, delete through a terminal. It fails on any wrong output or an excluded word in the database.
- [ ] **Step 2:** Time `mosaic search` over 10,000 unchanged small files with a release build. Aim under 2 s; report the number either way.
- [ ] **Step 3:** README: the commands, exclusions, where the text is stored, that search refreshes first.
- [ ] **Step 4:** Full check and every `tests/demo*.sh` except `demo-ask.sh`, which needs a model.
- [ ] **Step 5:** Commit `docs(core): index and search`.

## Not in this part

`search_index` in `ask` (4b), PDF (4c), docs/09 status (when 4c lands), watching, metadata export.
