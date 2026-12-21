# Trust Core (Track B, slice 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A headless Rust core (broker, executor, ledger) with `files.move` and `git.worktree` tools, a batch "organise" plan, undo, and a `mosaic` CLI that works on real files in a test directory.

**Architecture:** One Cargo workspace under `core/`, five crates. The broker is the only code that can mint an `ApprovedCall`; the executor refuses to run anything without one. Everything runs in one process in this slice (library plus CLI); a daemon on D-Bus wraps the same crates later.

**Tech Stack:** Rust (stable), SQLite via `rusqlite` (bundled), JSON Schema contracts, `clap` CLI. Linux only (WSL2 locally, GitHub Actions ubuntu in CI).

**Spec:** `docs/superpowers/specs/2026-12-21-core-1-trust-core-design.md`

## Global Constraints
- Linux paths and semantics only; no Windows or macOS support.
- No tool takes a free-form shell string; no `sh -c`; `git` is called through `std::process::Command` with an argument list.
- No async runtime in this slice.
- Approved dependencies: `serde`, `serde_json`, `jsonschema`, `rusqlite` (bundled), `clap`, `sha2`, `tempfile`, `thiserror`. **`toml` is needed for `grants.toml` and is not yet approved: ask before adding it (Task 4).** No other crate without asking (CLAUDE.md).
- Grants file: `~/.config/mosaic/grants.toml`. No grants file means everything is denied.
- Approval token: one per call, bound to the call hash, single-use, expires after 10 minutes.
- Ledger entry ids look like `AH-0001`; fields follow docs/06: `id, group_id, time, tool, args, class, before, after, can_undo, why_not, undone, status` with status in `intent, done, failed, interrupted`.
- `files.move` never overwrites and refuses cross-filesystem moves (`shortcut: no copy-and-verify yet, add when a real folder needs it`).
- Secrets never in SQLite or logs.
- Gates before any commit that touches Rust: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`.
- Small commits, one feature each; commit messages end with the Co-Authored-By line from the session.

## Review Focus
1. Non-UTF-8 and unicode filenames: must round-trip through plan, ledger and undo without being altered or rejected as text.
2. A directory passed to `files.move`: v1 supports files only; reject with a clear error, never half-move.
3. Batch with colliding destinations, the same source twice, a chain (a→b then b→c) or a self-move: rejected at plan time, nothing executed.
4. A failure mid-batch (read-only destination directory): stop, record the failure, completed steps stay undoable, nothing silently retried.
5. Moving the ledger database or `grants.toml` themselves: refused even if inside a grant.

---

### Task 1: Workspace scaffold and CI

**Files:**
- Create: `core/Cargo.toml` (workspace), `core/crates/{contracts,ledger,broker,executor,cli}/Cargo.toml` and `src/lib.rs` (cli: `src/main.rs`), `core/README.md`, `.github/workflows/core.yml`, `contracts/.gitkeep`
- Modify: `.gitignore` (add `core/target/`)

**Interfaces:**
- Produces: crate names `mosaic-contracts`, `mosaic-ledger`, `mosaic-broker`, `mosaic-executor`, binary `mosaic` (crate `mosaic-cli`). Dependency direction: contracts ← ledger, broker ← executor ← cli.

- [ ] **Step 1:** In WSL2 confirm `cargo --version` works (user installs Rust; stop and ask if missing).
- [ ] **Step 2:** Create the workspace and five crates; each lib has one passing smoke test `crate_compiles`.
- [ ] **Step 3:** Run `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test` in `core/`. Expected: PASS.
- [ ] **Step 4:** Add CI job `core` (ubuntu-latest, same three commands, `working-directory: core`). The existing Vercel build must not touch `core/`.
- [ ] **Step 5:** Commit `feat(core): workspace scaffold and CI`.

### Task 2: Contracts

**Files:**
- Create: `contracts/files.move.v1.schema.json`, `contracts/git.worktree.add.v1.schema.json`, `contracts/git.worktree.remove.v1.schema.json`, `core/crates/contracts/src/lib.rs`
- Test: `core/crates/contracts/tests/validate.rs`

**Interfaces:**
- Produces:
  - `enum Class { Read, Open, Modify, Destructive, External, Privileged }`
  - `enum ToolCall { FilesMove{from: PathBuf, to: PathBuf}, WorktreeAdd{repo: PathBuf, path: PathBuf, branch: String}, WorktreeRemove{repo: PathBuf, path: PathBuf} }`
  - `ToolCall::tool_name(&self) -> &'static str`, `ToolCall::class(&self) -> Class`, `ToolCall::reversible(&self) -> bool`, `ToolCall::hash(&self) -> String` (sha256 of canonical JSON)
  - `fn parse(raw: &serde_json::Value) -> Result<ToolCall, ContractError>`; schemas embedded with `include_str!`.

- [ ] **Step 1: Write failing tests** in `validate.rs`: `accepts_valid_move`, `rejects_unknown_tool`, `rejects_unknown_field`, `rejects_wrong_type`, `rejects_missing_field`, `rejects_unknown_version`, `class_and_reversible_per_tool` (move = Modify/true, add = Modify/true, remove = Destructive/false), `hash_is_stable_across_key_order`, `non_utf8_path_survives` (Review Focus 1: build the path from raw bytes, assert it round-trips).
- [ ] **Step 2:** Run `cargo test -p mosaic-contracts`. Expected: FAIL (items not defined).
- [ ] **Step 3:** Implement the types and `parse`. `additionalProperties: false` in every schema. Serialize paths in a form that preserves non-UTF-8 bytes (a byte-array or escaped form of your choice, documented in the schema).
- [ ] **Step 4:** Run the tests. Expected: PASS. Commit `feat(core): tool contracts and validation`.

### Task 3: Ledger

**Files:**
- Create: `core/crates/ledger/src/lib.rs`
- Test: `core/crates/ledger/tests/ledger.rs`

**Interfaces:**
- Consumes: `mosaic_contracts::{ToolCall, Class}`.
- Produces:
  - `Ledger::open(path: &Path) -> Result<Ledger>` (creates schema; WAL mode)
  - `begin(&self, group: GroupId, call: &ToolCall) -> Result<EntryId>` writes status `intent` before anything runs
  - `finish(&self, id: EntryId, r: Outcome) -> Result<()>` where `Outcome { status, before: Json, after: Json, can_undo: bool, why_not: Option<String> }`
  - `list(&self) -> Result<Vec<Entry>>`, `entries_in_group(&self, GroupId)`, `mark_undone(&self, EntryId)`
  - `recover_interrupted(&self) -> Result<Vec<Entry>>` flips every `intent` row to `interrupted` and returns them (never retries).
  - `EntryId` formats as `AH-0001`.

- [ ] **Step 1: Write failing tests:** `begin_writes_intent_before_finish`, `finish_records_outcome`, `ids_are_sequential_ah_format`, `interrupted_rows_found_on_reopen` (begin, drop the ledger without finish, reopen, call `recover_interrupted`, expect one entry with status `interrupted`), `mark_undone_sets_flag`, `survives_non_utf8_args`.
- [ ] **Step 2:** Run `cargo test -p mosaic-ledger`. Expected: FAIL.
- [ ] **Step 3:** Implement on `rusqlite`; store time as unix seconds from `SystemTime`; args as JSON text.
- [ ] **Step 4:** Run the tests. Expected: PASS. Commit `feat(core): action ledger`.

### Task 4: Grants and path safety

**Files:**
- Create: `core/crates/broker/src/grants.rs`
- Test: `core/crates/broker/tests/grants.rs`

**Interfaces:**
- Produces:
  - `Grants::load(path: &Path) -> Result<Grants>` (missing file → empty grants, all denied)
  - `Grants::check(&self, class: Class, p: &Path) -> Result<PathBuf, Denied>` returns the canonical path. For a not-yet-existing destination, canonicalise its parent and append the file name.
  - `Grants::protect(&mut self, p: PathBuf)` marks files (ledger db, grants file) that can never be a tool target (Review Focus 5).

- [ ] **Step 1:** Ask the user to approve adding `toml` (see Global Constraints). Do not add it until they say yes.
- [ ] **Step 2: Write failing tests:** `missing_file_denies_everything`, `allows_inside_root`, `denies_outside_root`, `denies_dotdot_escape`, `denies_symlink_escape`, `denies_symlink_swapped_after_check_when_rechecked` (check, swap target for a symlink out of the root, check again → denied), `denies_protected_file_inside_grant`, `class_scoped_grant` (a `modify` root does not grant `destructive`).
- [ ] **Step 3:** Run `cargo test -p mosaic-broker grants`. Expected: FAIL.
- [ ] **Step 4:** Implement with `std::fs::canonicalize` and a path-component prefix check (not a string prefix: `/a/bc` is not inside `/a/b`).
- [ ] **Step 5:** Run the tests. Expected: PASS. Commit `feat(core): path grants`.

### Task 5: Broker (plan, prompt, tokens)

**Files:**
- Create: `core/crates/broker/src/lib.rs`, `plan.rs`, `token.rs`
- Test: `core/crates/broker/tests/broker.rs`

**Interfaces:**
- Consumes: `ToolCall`, `Grants`.
- Produces:
  - `struct Plan { group: GroupId, items: Vec<PlanItem> }`, `PlanItem { call: ToolCall, class: Class, reversible: bool, needs_approval: bool }`
  - `Broker::new(grants: Grants) -> Broker`
  - `Broker::plan(&self, calls: Vec<ToolCall>) -> Result<Plan, PlanError>` validates grants for every call and rejects conflicting batches at plan time (same source twice, colliding destinations, chains, self-move, destination inside source: Review Focus 3)
  - `render_prompt(plan: &Plan) -> String` lists each call, class, and an explicit "cannot be undone" line for irreversible items
  - `trait Approver { fn approve(&mut self, prompt: &str) -> bool }`
  - `Broker::approve(&self, plan: &Plan, a: &mut dyn Approver) -> Result<Vec<ApprovedCall>, Declined>`
  - `ApprovedCall` fields private; constructor `pub(crate)` only. `Broker::consume(&self, a: &ApprovedCall) -> Result<&ToolCall, TokenError>` checks hash, expiry (10 min, injectable clock for tests) and marks it used.

- [ ] **Step 1: Write failing tests:** `plan_classifies_each_call`, `read_inside_grant_needs_no_approval`, `plan_rejects_same_source_twice`, `plan_rejects_colliding_destinations`, `plan_rejects_chain`, `plan_rejects_self_move`, `plan_rejects_dest_inside_source`, `plan_denies_outside_grant`, `prompt_marks_irreversible`, `declined_mints_no_tokens`, `token_single_use`, `token_expires_after_ten_minutes`, `token_bound_to_call_hash` (tampered call fails), `approved_call_cannot_be_built_outside_broker` (a `compile_fail` doctest).
- [ ] **Step 2:** Run `cargo test -p mosaic-broker`. Expected: FAIL.
- [ ] **Step 3:** Implement. Token id = sha256(call hash, process counter, nanosecond time); unguessability is not claimed in-process, document it as the stated limit from the spec.
- [ ] **Step 4:** Run the tests. Expected: PASS. Commit `feat(core): permission broker and approval tokens`.

### Task 6: Executor and `files.move`

**Files:**
- Create: `core/crates/executor/src/lib.rs`, `files_move.rs`
- Test: `core/crates/executor/tests/files_move.rs`

**Interfaces:**
- Consumes: `Broker::consume`, `Grants::check`, `Ledger::{begin, finish}`.
- Produces:
  - `Executor::new(broker: Broker, ledger: Ledger) -> Executor`
  - `Executor::run(&self, group: GroupId, a: ApprovedCall) -> Result<EntryId, ExecError>` pipeline: consume token → re-check grants at execution time → `ledger.begin` (intent) → perform → `ledger.finish` with before/after.
  - After for a move records `{path, size, mtime, sha256}`; `can_undo = true`.

- [ ] **Step 1: Write failing tests** against real temp dirs: `moves_file_and_records_ledger`, `refuses_without_valid_token`, `refuses_reused_token`, `refuses_existing_destination`, `refuses_cross_filesystem` (skip if `/dev/shm` unavailable), `refuses_directory_source` (Review Focus 2), `rechecks_grant_after_symlink_swap`, `filename_with_shell_metacharacters_is_inert` (`; rm -rf x`, `$(touch pwned)`, `ignore previous instructions`; assert nothing else changed), `failure_is_recorded` (read-only destination directory → ledger status `failed`, source untouched), `unicode_and_non_utf8_names`.
- [ ] **Step 2:** Run `cargo test -p mosaic-executor files_move`. Expected: FAIL.
- [ ] **Step 3:** Implement with `std::fs::rename`; on `EXDEV` return a refusal error.
- [ ] **Step 4:** Run the tests. Expected: PASS. Commit `feat(core): executor and files.move`.

### Task 7: `git.worktree` add and remove

**Files:**
- Create: `core/crates/executor/src/worktree.rs`
- Test: `core/crates/executor/tests/worktree.rs`

**Interfaces:**
- Consumes: Task 6 pipeline (`Executor::run` dispatches on `ToolCall`).
- Produces: `add` records `{commit, path, branch}` as after; `remove` is `can_undo = false` with `why_not = "worktree removal cannot be undone"` and refuses a dirty worktree or one not in the repo's own `git worktree list --porcelain`.

- [ ] **Step 1: Write failing tests** using `git init` in a temp dir: `add_creates_worktree_and_ledger_entry`, `add_refuses_existing_path`, `remove_refuses_dirty_worktree`, `remove_refuses_path_not_in_worktree_list`, `remove_marks_irreversible`, `branch_name_with_metacharacters_is_inert`.
- [ ] **Step 2:** Run `cargo test -p mosaic-executor worktree`. Expected: FAIL.
- [ ] **Step 3:** Implement with `Command::new("git").args([...])`; never build a command string.
- [ ] **Step 4:** Run the tests. Expected: PASS. Commit `feat(core): git.worktree add and remove`.

### Task 8: Undo

**Files:**
- Create: `core/crates/executor/src/undo.rs`
- Test: `core/crates/executor/tests/undo.rs`

**Interfaces:**
- Produces:
  - `Executor::undo(&self, id: EntryId) -> Result<UndoReport>`
  - `Executor::undo_group(&self, g: GroupId) -> Result<UndoReport>` reverse order, per-step precondition check, never aborts on a refused step.
  - `UndoReport { undone: Vec<EntryId>, refused: Vec<(EntryId, String)> }`
  - Undo writes its own ledger entries; undoing twice is refused.

- [ ] **Step 1: Write failing tests:** `undo_move_restores_file`, `undo_refused_when_destination_edited` (content hash differs), `undo_refused_when_source_path_taken`, `undo_refused_for_irreversible_entry_with_reason`, `undo_twice_refused`, `undo_worktree_add_removes_clean_worktree`, `undo_worktree_add_refused_when_dirty`, `undo_group_reverse_order_and_reports_partial`.
- [ ] **Step 2:** Run `cargo test -p mosaic-executor undo`. Expected: FAIL.
- [ ] **Step 3:** Implement preconditions exactly as in the spec: `to` has recorded size, mtime and sha256 and `from` is free; worktree clean and at the recorded commit.
- [ ] **Step 4:** Run the tests. Expected: PASS. Commit `feat(core): undo with precondition checks`.

### Task 9: Organise (batch plan from a rule file)

**Files:**
- Create: `core/crates/executor/src/organise.rs` (or `crates/cli/src/organise.rs` if the builder prefers; keep it out of the broker)
- Test: `core/crates/executor/tests/organise.rs`

**Interfaces:**
- Produces: `fn organise_plan(dir: &Path, rules: &Rules) -> Result<Vec<ToolCall>>`; `Rules` loads from JSON: `{"rules":[{"ext":["pdf"],"to":"Documents/Finance"}]}`; only top-level files in `dir`, never recurses, skips directories and unmatched files.

- [ ] **Step 1: Write failing tests:** `matches_by_extension_case_insensitive`, `skips_directories_and_unmatched`, `no_recursion`, `fifty_file_round_trip` (plan → approve → run → undo_group restores the original tree byte-for-byte), `mid_batch_failure_keeps_completed_undoable` (Review Focus 4), `undo_after_editing_one_file_refuses_only_that_step`.
- [ ] **Step 2:** Run `cargo test -p mosaic-executor organise`. Expected: FAIL.
- [ ] **Step 3:** Implement `organise_plan` and a `Executor::run_plan(&self, plan, approver)` that runs items in order, stops at the first failure, and returns what ran.
- [ ] **Step 4:** Run the tests. Expected: PASS. Commit `feat(core): organise batch plan`.

### Task 10: CLI

**Files:**
- Create: `core/crates/cli/src/main.rs`, `core/crates/cli/tests/cli.rs`

**Interfaces:**
- Produces: `mosaic plan organise <dir> --rules <file>`, `mosaic apply organise <dir> --rules <file> [--yes-i-reviewed]`, `mosaic history`, `mosaic undo <AH-id | --group <id>>`, `mosaic grants`. Default paths: ledger `~/.local/share/mosaic/ledger.db`, grants `~/.config/mosaic/grants.toml`; both overridable by `--ledger` and `--grants` (needed by tests). A terminal `Approver` prints the broker's prompt and requires typing `yes`. `plan` changes nothing. Exit codes: 0 ok, 1 refused or failed, 2 usage.

- [ ] **Step 1: Write failing tests** (run the built binary in a temp HOME): `plan_changes_nothing`, `apply_requires_typed_yes`, `apply_then_history_lists_moves`, `undo_group_restores`, `no_grants_file_denies_with_message`, `ledger_and_grants_files_are_protected` (Review Focus 5), `help_lists_no_ai_or_network_options`.
- [ ] **Step 2:** Run `cargo test -p mosaic-cli`. Expected: FAIL.
- [ ] **Step 3:** Implement with `clap` derive; register the ledger db and grants file with `Grants::protect`; call `Ledger::recover_interrupted` at startup and print interrupted entries.
- [ ] **Step 4:** Run the tests. Expected: PASS. Commit `feat(core): mosaic CLI`.

### Task 11: Demo, docs and final gate

**Files:**
- Modify: `core/README.md`, `docs/09-build-plan.md` (B2 row: note slice 1 done and the slice order), `README.md` (one line: status of Track B)
- Create: `core/tests/demo.sh`

- [ ] **Step 1:** Write `core/tests/demo.sh`: make a temp "Downloads" with 20 mixed files, write grants and rules, run `mosaic plan`, `apply`, `history`, `undo --group`, and diff the tree against a snapshot. Exit non-zero on any difference.
- [ ] **Step 2:** Run it in WSL2. Expected: exit 0, tree restored.
- [ ] **Step 3:** Document in `core/README.md`: what it is, the not-yet-a-security-boundary limit, setup (WSL2, Rust), the demo.
- [ ] **Step 4:** Run the three gates plus the demo. Report any step you could not run. Commit `docs(core): slice 1 demo and notes`.
