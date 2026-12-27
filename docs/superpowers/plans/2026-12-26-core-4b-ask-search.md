# Core 4b: `ask` uses the index, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `mosaic ask "when is the rent due?"`, run in another folder, answers from a file in an indexed folder and lists it as a source.

**Architecture:** `ask` takes an optional handle on the index. With it, the model is offered one more read tool, `search_index`, and `read_file` also serves the paths that tool returned. `ask` refreshes the index before the question. Actions are unchanged.

**Tech Stack:** Rust 2021, the `Index` from 4a. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-26-core-4-index-design.md` (section "`mosaic ask`", line 2 of "Done when").

## Global Constraints

- Work in the WSL clone `~/mosaic`, never under `/mnt/c`. Branch `core-4b-ask-search`. Tests use temp homes only.
- `search_index` is offered only when at least one folder is indexed. Same matching and limits as `mosaic search` (20 files, 3 lines each, says when there were more), inside the existing per-result and total size limits.
- `read_file` accepts a path outside `--dir` only if `search_index` returned it in this question, and checks it again when reading.
- Actions stay confined to `--dir`. Approval is unchanged.
- The refresh runs before the question and does not count against its time limit.
- `Sources:` names every indexed file whose text reached the model, and only those.
- User exclusions beside both the ledger in use and the default ledger apply to everything from the index.
- Checks, from `core/`: `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`.

## Review Focus

1. `--ledger <other>`: a file excluded beside the default ledger must not come out of `<other>`'s index (Tasks 1, 3).
2. A returned file that is excluded, revoked, hard-linked or swapped for a link before `read_file` (Task 1).
3. `read_file` on an indexed path the search never returned, and an action naming one (Task 2).
4. Results cut by the size limit: no source for a file whose text did not survive (Task 2).
5. A file name with a newline: one line in results and sources, and still readable by the name given (Task 2).

## Files

| File | Holds |
|---|---|
| `core/crates/planner/src/index.rs` | extra exclusions, reading a hit |
| `contracts/search_index.v1.schema.json` (new), `core/crates/contracts/src/read.rs` | the tool |
| `core/crates/planner/src/lib.rs` | offering and running it |
| `core/crates/cli/src/{ask,index}.rs`, `core/README.md` | wiring, notes, docs |

---

### Task 1: The index serves a reader

**Files:** Modify `planner/src/index.rs`. Test `planner/tests/index.rs`.

**Interfaces — Produces:**

```rust
impl Index {
    /// Also keeps these out of `refresh`, `search` and `read`, for this handle only.
    pub fn also_exclude(&mut self, paths: Vec<PathBuf>);
    /// The text of an indexed file, checked as a direct read is. The source is its escaped absolute path.
    pub fn read(&self, grants: &Grants, ledger: &Path, path: &Path) -> Result<Read, Refusal>;
}
```

`read` builds the added folders' scopes as `search` does (share that code) and, in the one that holds `path`, returns what `files::read_file` returns (64 KiB cap), with the source replaced. No folder holding it: `Refusal::Outside`.

- [ ] **Step 1: Failing tests:**
  - `read` of an added file gives its current text and source `escape(absolute path)`;
  - after the file is excluded, its grant revoked, its folder removed, or it is replaced by a link or hard link: `read` is an error and the text is in no field;
  - a file outside every added folder: `Err(Refusal::Outside)`;
  - after `also_exclude([f])`: `refresh` does not store `f` (its unique word is not in the database bytes), `search` does not return it, `read` refuses it, and `excluded()` is unchanged.
- [ ] **Step 2:** `cargo test -p mosaic-planner --test index` fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** passes.
- [ ] **Step 5:** Commit `feat(core): read a file from the index`.

### Task 2: The tool in `ask`

**Files:** Create `contracts/search_index.v1.schema.json`. Modify `contracts/src/read.rs`, `planner/src/lib.rs`. Test `contracts/tests/validate.rs`, `planner/tests/ask.rs`.

**Interfaces — Consumes:** `Index::{search, read}`. **Produces:**

```rust
ReadCall::SearchIndex { query: String }          // "search_index", last in READ_TOOLS
pub struct Indexed<'a> { pub index: &'a mut Index, pub grants: &'a Grants, pub ledger: &'a Path }
pub fn ask(model: &mut dyn Model, scope: &Scope, indexed: Option<Indexed<'_>>, request: &str,
           limits: &Limits, progress: &mut dyn FnMut(&str)) -> Result<Outcome, ModelError>;
```

Decisions:
- The schema copies `search_text.v1.schema.json` in shape; its description is `Search the user's indexed folders for files holding every one of these words.`
- `indexed: None`: `search_index` is not offered and a call to it is refused with `no folder is indexed`. `run_read` does the same.
- With an index, this is added to the system prompt: `search_index looks through the user's indexed folders. It returns absolute paths: give one to read_file exactly as written. Action tools never take them.`
- A result is `<escaped absolute path>:<line>: <text>` per line, then `more results not shown` if cut; with no hits, `no matches; excluded files are not searched`. Sources and `ends` are filled as `search_text` fills them.
- `ask` remembers each returned path under the escaped string it sent. A `read_file` whose `path` equals one goes to `Index::read`; every other path goes to the scope as before.
- A query with no words, or a database error, is a refused call with the reason, not an end of the question.

- [ ] **Step 1: Failing tests** (with the scripted `Fake`):
  - without an index the tool count is unchanged; with one it is one more;
  - `search_index {"query": "rent"}` then `read_file` of the returned path: both reach the model, `sources` holds that path once, the answer is returned;
  - `read_file` of an indexed file not returned gives `outside the folder`;
  - `files_move` from a returned path is not queued;
  - with `total` small enough to cut the second hit, `sources` holds only the first;
  - a name with a newline appears escaped on one line and `read_file` with that string returns its text;
  - `{"query": "\""}` is refused and the question goes on.
- [ ] **Step 2:** `cargo test` fails.
- [ ] **Step 3:** Implement; pass `None` in existing callers (`cli/src/ask.rs`, tests).
- [ ] **Step 4:** passes.
- [ ] **Step 5:** Commit `feat(core): search_index in ask`.

### Task 3: Wiring, docs, the real question

**Files:** Modify `cli/src/{ask,index}.rs`, `core/README.md`. Test `cli/tests/ask.rs`.

**Interfaces — Consumes:** `Indexed`, `ask`, `Index::also_exclude`, `index::path_beside`.

Decisions:
- The index is the one beside the ledger in use. No `index.db` there: nothing is created, and `ask` behaves as before.
- Order: load exclusions (both ledgers, failing closed, as now), open the index, `also_exclude` them, `refresh`, then build `Ollama` and ask. A refresh error ends `ask`. No folders after the refresh: pass `None`.
- Folders not up to date and the count of files not searched are printed on stderr, with the same words as `mosaic search`; move those lines of `cli/src/index.rs` into one function both use.

- [ ] **Step 1: Failing tests** (fake server, as the file does):
  - a file in an added folder outside `--dir` is found by `search_index`, the second request to the server holds its text, and `Sources:` lists its path;
  - no index: the tools sent do not include `search_index`, and no `index.db` is created;
  - with `--ledger other` and an index there, a file excluded with a plain `mosaic index exclude` is not in any request;
  - a revoked folder prints `permission required` on stderr and its text is in no request.
- [ ] **Step 2:** fails. **Step 3:** implement. **Step 4:** passes.
- [ ] **Step 5:** README: `ask` searches indexed folders; what reaches the model; a planted instruction in any indexed folder can now reach it, and can still only propose changes inside `--dir`.
- [ ] **Step 6:** If `~/ollama/bin/ollama` and `qwen3.5:4b` are already there (download nothing), run line 2 of "Done when" once with a temp home and report the exact output. If not, say it was not run.
- [ ] **Step 7:** Full check and every `core/tests/demo*.sh`; `demo-ask.sh` only if the model is there.
- [ ] **Step 8:** Commit `feat(core): ask searches the index`.

## Not in this part

PDF text (4c), docs/09 status, watching, the minors deferred from 4a.
