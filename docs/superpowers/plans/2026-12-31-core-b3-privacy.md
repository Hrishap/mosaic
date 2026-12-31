# Core B3: AI Off, Offline, and Stored Data, Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `mosaic privacy` switches AI off and offline on, shows what the model can be given and what is kept, and erases it; tests prove that every command obeys the switches.

**Architecture:** The two switches live in `settings.toml` beside the grants file, read by a small `broker::settings` module. Offline is carried by `Grants`, which every command already loads through `load_grants`, so `Broker::plan` refuses network calls wherever they come from. AI off means that `ask` and `setup` never build an `Ollama`. Showing and erasing are one new file, `cli/src/privacy.rs`, on top of small functions in the crates that own the data.

**Tech Stack:** Rust workspace in `core/`; `serde` and `toml` as the broker already uses them; SQLite through `rusqlite`; no new crate.

**Spec:** `docs/superpowers/specs/2026-12-31-core-b3-privacy-design.md` (authority)

## Global Constraints

- Build and test only in the WSL clone, never under `/mnt/c`. Finish each task with `cargo fmt --check`, `cargo clippy --offline --all-targets -- -D warnings`, `cargo test --offline`.
- No new crate, in the workspace or in one crate's `Cargo.toml` that the lock file does not already hold.
- Every test runs with the network off. No test contacts the internet or port 11434. Tests that can answer a prompt use the helpers in `cli/tests/common`, which plant a failing mise.
- No test touches the real HOME: always a temp HOME.
- No settings file: AI on, offline off. A missing key has that same value. An unreadable file or an unknown key is an error, never the default.
- With AI off no connection to the model server is opened. With offline on nothing of class External is planned, looked up or fetched.
- Offline never changes what is granted: `undo` of a tool install must still work.
- Erasing needs a terminal and the exact word `yes`. No flag skips it. The grants file, the settings and the index exclusions are never erased.
- Paths and names are escaped (`show`, `escape`) before they are printed.
- Exact copy:
  - `AI is off. Turn it on with: mosaic privacy ai on. To find words in indexed folders: mosaic search`
  - `AI is off: README, Dockerfile and code were not checked`
  - `No known cause was found, and AI is off.`
  - `needs network, blocked: offline is on`

## Review Focus

1. A settings file that is empty, broken, a folder, or cut off while being written: AI must not come back on by accident, and offline must not go off. Task 1.
2. `--grants` pointing elsewhere: its own `settings.toml` counts, and both that one and the default one are protected from every action. Task 1.
3. `undo` of an installed tool while offline is on. Task 3.
4. Erasing while another `mosaic` runs, or where a kept folder is a link to somewhere else: nothing outside MOSAIC's folders is removed, and it never claims to have erased what is still there. Task 5.
5. `mosaic privacy` on a computer where nothing is kept yet, or where one database is damaged: it makes no file, and still shows the rest. Task 4.

---

### Task 1: The switches

**Files:**
- Create: `core/crates/broker/src/settings.rs`; modify `core/crates/broker/src/lib.rs`, `core/crates/broker/src/grants.rs`, `core/crates/broker/src/plan.rs`
- Create: `core/crates/cli/src/privacy.rs`; modify `core/crates/cli/src/main.rs`
- Test: `core/crates/broker/tests/settings.rs`, `core/crates/cli/tests/privacy.rs`

**Interfaces:**
- Produces:
  - `pub struct Settings { pub ai: bool, pub offline: bool }`, `Default` is `ai: true, offline: false`
  - `pub fn path_beside(grants: &Path) -> PathBuf` (`settings.toml` in the same folder)
  - `Settings::load(path: &Path) -> Result<Settings, SettingsError>`, `Settings::save(&self, path: &Path) -> Result<(), SettingsError>`
  - `Grants::set_offline(&mut self, on: bool)`; `PlanError::Offline(usize)`: `call {0} needs the network, and offline is on`
  - CLI: `Cmd::Privacy { command: Option<PrivacyCmd> }` with `Ai { state: Switch }`, `Offline { state: Switch }`, `Switch` being the clap values `on` and `off`

Decisions:
- `load` denies unknown fields, and its error names the file and says to correct it. It does not suggest deleting it, as that turns AI on.
- `save` writes both keys to a new file in the same folder and renames it over the old one, following a link at `settings.toml` first, so a crash never leaves it empty. It makes the folder if needed. Comments in the file are not kept; its first line says it is written by `mosaic privacy`.
- A switch loads first and refuses on an error, so it never overwrites a file it cannot read.
- `load_grants` protects the settings file in use and the default one, as it does the ledger. It also calls `set_offline`; there a settings error counts as offline, so that nothing opens the network because of a broken file. `undo`, `search` and the rest keep working then.
- `plan::plan` refuses a call of class External when offline, before `canonicalise`. `canonicalise` itself does not look at offline, as `undo` uses it.
- Output: `AI is off.` then `Undo with: mosaic privacy ai on` (with the file flags of the run, through `with_flags`); the same for offline. Setting what is already set says `AI is already off.` and writes nothing.

- [ ] **Step 1: Write the failing tests.** Broker:
  - `missing_file_and_missing_keys_are_the_defaults`
  - `an_unknown_key_a_wrong_type_and_a_folder_are_errors`
  - `save_then_load_keeps_both` for the four combinations; and through a symlinked `settings.toml` the link stays a link
  - `offline_refuses_network_calls_and_only_those`: a `SetupStep { network: true }` and a `ToolInstall` give `PlanError::Offline`; a `SetupStep { network: false }` and a `FilesMove` plan as before; `canonicalise` of the `ToolInstall` still succeeds

  CLI, in a temp HOME:
  - `switches_are_saved_and_say_how_to_go_back`
  - `a_switch_does_not_overwrite_a_broken_file`: exit code 1, the file's bytes unchanged
  - `another_grants_file_has_its_own_settings`: with `--grants X/grants.toml`, `X/settings.toml` is written, the default one is not
  - `the_settings_file_is_protected`: `apply organise` with a rule that would move `*.toml` out of a granted `~/.config/mosaic` is refused, before and after the file exists
- [ ] **Step 2:** Run `cargo test --offline -p mosaic-broker --test settings` and `-p mosaic-cli --test privacy`. Expected: they do not compile, or FAIL.
- [ ] **Step 3:** Implement. `help_lists_no_ai_or_network_options` in `cli/tests/cli.rs` guards against an option that skips approval; adjust it only as far as the new command's help makes necessary.
- [ ] **Step 4:** Run them again. Expected: PASS. Then the three checks.
- [ ] **Step 5:** Commit `feat(core): switches for AI and offline`.

### Task 2: AI off in every command

**Files:**
- Modify: `core/crates/cli/src/ask.rs` (`run`), `core/crates/cli/src/setup.rs` (`run`, `render`, `not_checked`), `core/crates/cli/src/explain.rs` (`explain`)
- Test: `core/crates/cli/tests/privacy.rs`, `core/crates/cli/tests/common/mod.rs`

**Interfaces:**
- Consumes: `Settings::load`, `path_beside`.
- Produces:
  - `explain(failure: &Failure, model: Option<&mut dyn Model>, scope: &Scope, dirs: &[PathBuf])`; `None` is AI off
  - test helper `common::unanswered() -> (String, Arc<AtomicUsize>)`: a listener on `127.0.0.1:0` that counts and closes every connection

Decisions:
- `ask` loads the settings before anything else: with AI off it refreshes no index, reads no project file and exits 1, also when there is no grants file.
- `setup` with AI off builds no `Ollama` and does not call `scan`, so `--model` and `--server` are not even checked. The one line about AI replaces every line `not_checked` would print. A project without AI findings otherwise prints exactly what it does today without a model.
- A failed step with no known cause prints the exact copy, and not `Asking the local model…`. Known causes are unchanged.

- [ ] **Step 1: Write the failing tests:**
  - `ai_off_reaches_no_model`: a table with one row per command (arguments, terminal or not, expected exit code), run with AI off and `--server` set to `unanswered()` where the command takes it; the counter is 0 after each. For `setup --run` the project is a `Makefile` whose step fails without a known cause, approved with `yes`.
  - `the_table_names_every_command`: the subcommands listed by `mosaic --help`, without `help`, are those in the table. A new command makes it fail.
  - `ask_with_ai_off_reads_nothing`: the exact copy on stderr; the indexed folder has a new file and `index.db` is byte for byte as before
  - `setup_with_ai_off_still_plans`: steps and tools as without a model, the exact line once, and no `ollama serve`
  - `a_failed_step_with_ai_off_says_so`, and with a known cause its `Why`
  - `a_broken_settings_file_stops_ask_and_setup`: exit 1, the file named, counter 0
- [ ] **Step 2:** Run `cargo test --offline -p mosaic-cli --test privacy`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run it and `--test setup`, `--test ask`. Expected: PASS. Then the three checks.
- [ ] **Step 5:** Commit `feat(core): AI off reaches no model`.

### Task 3: Offline in setup

**Files:**
- Modify: `core/crates/cli/src/setup.rs` (`run`, `render`, `run_steps`)
- Test: `core/crates/cli/tests/privacy.rs`

**Interfaces:**
- Consumes: `Settings.offline`, `PlanError::Offline`, `install::split`.

Decisions:
- In the plan, a network step's note is the exact copy in place of `network, cannot be undone`. A tool that `--run` would install says `; not installed: offline is on` in place of `; --run installs it`, and gets its `Install X` line under `For you`.
- `run_steps` checks right after `install::split`, before mise is looked for: if a step needs network or `lookups` is not empty, it returns the error `offline is on, and these need the network: <names>; nothing was run. Turn it off with: mosaic privacy offline off`. Names are the tools to install, then the steps as `step 2 (npm ci)`. No prompt comes first and no ledger is made.
- A copy MOSAIC already installed counts as there, so such a project runs offline.
- The broker's refusal stays behind this as the guarantee.

- [ ] **Step 1: Write the failing tests:**
  - `offline_starts_nothing_that_needs_the_network`: the table of Task 2 with offline on, a recording fake mise and a recording network step; neither is started. `setup --run` on such a project exits 1, names both, shows no prompt, and leaves no `~/.local/share/mosaic/ledger.db`
  - `the_plan_marks_what_offline_blocks`
  - `a_project_without_network_steps_runs_offline`: the `Makefile` project runs after `yes`
  - `mosaics_copy_is_used_offline`: a recorded copy, no lookup, the step runs
  - `undo_of_an_install_works_offline`: install with the fake mise, turn offline on, `undo` removes it
  - `ask_works_offline` against the fake model server
- [ ] **Step 2:** Run `cargo test --offline -p mosaic-cli --test privacy`. Expected: the first two FAIL; the others may pass and pin the rule.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run it and `--test setup`. Expected: PASS. Then the three checks.
- [ ] **Step 5:** Commit `feat(core): offline blocks downloads and network steps`.

### Task 4: Show what is given and kept

**Files:**
- Modify: `core/crates/cli/src/privacy.rs`; `core/crates/ledger/src/lib.rs` (`open`); `core/crates/workspace/src/store.rs` (`open`); `core/crates/planner/src/index.rs`; `core/crates/executor/src/mise.rs` (`size` becomes `pub`); `core/crates/executor/src/tools.rs`
- Test: `core/crates/cli/tests/privacy.rs`, `core/crates/ledger/tests/ledger.rs`, `core/crates/workspace/tests/store.rs`, `core/crates/planner/tests/index.rs`

**Interfaces:**
- Produces:
  - `planner::index::Stats { pub folders: usize, pub files: usize }`, `pub fn stats(path: &Path) -> Result<Option<Stats>, IndexError>`: opened read-only, `None` if there is no file. `Index::open` is not used, as it can erase old text.
  - `executor::tools::all_installed(tools: &Path) -> Vec<(String, String)>`: names and versions from the `done` folder, only valid ones, sorted
  - `executor::mise::size(path: &Path) -> u64`, as it is; `u64::MAX` is shown as `size unknown`

Decisions:
- The text is that of the design, with the real values. A part with nothing in it says `nothing`. A part that cannot be read says `cannot be read: <why>`, the rest is still shown, and the exit code is 1.
- The model lines end with `AI is off, so none of this is given.` when it is off. A broken settings file shows its error in place of the two switches, exit code 1.
- `history` counts entries, and as undoable those that are done, not undone and `can_undo`. It opens with `Ledger::open`, not `open_ledger`: it takes no lock and recovers nothing.
- Database sizes include `-wal`, `-shm` and `-journal`. Sizes print as `84 KB`, `8.1 MB`, `1.2 GB`, in steps of 1000.
- Nothing is created: databases and folders that are not there are not opened.
- `Ledger::open` makes the file with mode 0600 before SQLite does, and takes the rights of group and others off an existing one and its sidecars; if that fails it is an error. `Store::open` in the workspace crate opens the same file by itself, so `mosaic snapshot` can be what makes it: it does the same, before SQLite.
- After the list: what offline does not cover, in the words of the design, shortened to three lines.

- [ ] **Step 1: Write the failing tests:**
  - `shows_nothing_and_makes_nothing_in_an_empty_home`: every part `nothing`, the HOME's listing unchanged
  - `shows_counts_sizes_and_places`: two moves of which one is undone, one snapshot, one indexed folder, a recorded tool, a file in `~/.cache/mosaic/setup`
  - `a_damaged_part_does_not_hide_the_rest`: `index.db` holds other bytes
  - `showing_does_not_refresh_the_index`: a file added since is not counted and `index.db` is unchanged
  - `names_kept_are_escaped`: a ledger path with an escape character
  - ledger and store: `the_file_is_readable_only_by_its_owner`, new and with an existing 0644 file
  - planner: `stats_counts_without_changing_the_file`
- [ ] **Step 2:** Run the four test files. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them again. Expected: PASS. Then the three checks.
- [ ] **Step 5:** Commit `feat(core): show what the model gets and what is kept`.

### Task 5: Erase

**Files:**
- Modify: `core/crates/cli/src/privacy.rs`, `core/crates/cli/src/index.rs` (`delete` shares its text), `core/crates/ledger/src/lib.rs`, `core/crates/workspace/src/store.rs`, `core/crates/executor/src/mise.rs`
- Test: `core/crates/cli/tests/privacy.rs`, `core/crates/ledger/tests/ledger.rs`, `core/crates/workspace/tests/store.rs`, `core/crates/executor/tests/mise.rs`

**Interfaces:**
- Produces:
  - `Ledger::erase(&self) -> Result<()>` and `Store::erase(&self) -> Result<(), Error>`: delete the rows with `secure_delete` on, `VACUUM`, then `wal_checkpoint(TRUNCATE)`; an error if the checkpoint reports busy. Numbers continue, as `AUTOINCREMENT` keeps its counter.
  - `Ledger::tools_erased(&self) -> Result<()>`: marks every tool install that `undo` would still act on as undone, so it answers `already undone`: those done, and those interrupted, which `undo_entry` in the executor also accepts
  - `Mise::erase_tools(&self) -> Result<(), String>`: under `alone`, wipes the tools folder and every version of mise, but not the lock file
  - `Mise::erase_caches(&self) -> Result<(), String>`: under `alone`, wipes `~/.cache/mosaic`
  - CLI: `PrivacyCmd::Erase { what: What }`, `What` being `index`, `history`, `snapshots`, `caches`, `tools`, `all`

Decisions:
- Order of work: `at_terminal`, then the ledger's lock through `open_ledger` if the ledger exists (else none is made), then the counts, the prompt, the erase. Counting under the lock keeps the prompt true.
- If there is nothing to erase it says so, with no prompt and exit code 0.
- The prompt lists each part with its size and the consequence from the design's table, and ends with `This cannot be undone. Your own files, folder permissions, switches and index exclusions stay.` For `caches` and `tools` it adds that a `mosaic` started with another `--ledger` must be stopped first.
- If the tools folder, the mise folder or `~/.cache/mosaic` is itself a link, that part fails with `<path> is a link; erase what it leads to yourself`. Links inside are removed, never followed (`tools::wipe` does this already).
- `tools_erased` runs only after the tools are gone, and only if there is a ledger.
- `all` runs tools, caches, index, snapshots, history, goes on after a failure, then prints one line for each: `erased: caches` or `not erased: caches: <why>`. Exit code 1 if any failed.
- The settings' own switch does not matter here: erasing works with AI off and offline on.

- [ ] **Step 1: Write the failing tests:**
  - `each_part_goes_and_the_others_stay`: everything filled with a marker word (a moved file's name, a snapshot name, an indexed text, a cache file, a tool); after each erase the marker is in no byte of that part's files, sidecars included, and the other parts still show
  - `all_erases_everything_but_what_protects_you`: grants, settings and an index exclusion stay; the project's files are unchanged
  - `anything_but_yes_erases_nothing`, and `a_pipe_cannot_erase`
  - `nothing_to_erase_asks_nothing`
  - `a_running_mosaic_stops_an_erase`: hold the ledger's lock as `a_held_ledger_lock_blocks_writers_and_recovery` does; nothing is erased
  - `the_prompt_says_how_many_actions_can_still_be_undone`
  - `undo_after_erased_tools_says_already_undone`, for a finished and an interrupted install
  - `a_linked_cache_is_not_followed`: `~/.cache/mosaic` leads to another folder; its files stay, exit code 1, and it does not print `erased: caches`
  - `all_goes_on_after_a_failure`
  - ledger and store: `erased_text_is_not_left_in_the_file` with a second table's rows intact, and `numbers_are_not_reused`
- [ ] **Step 2:** Run the test files. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them again. Expected: PASS. Then the three checks.
- [ ] **Step 5:** Commit `feat(core): erase what MOSAIC keeps`.

### Task 6: README, and by hand

**Files:**
- Modify: `core/README.md` (a section `Privacy` before `Setup`; the lines on Ollama and on `setup` name the switches)

- [ ] **Step 1:** Write the section: the commands, what each switch changes, where the settings are, what offline does not cover, what erase leaves (backups and old disk blocks), that nothing kept is encrypted. No promise that the design does not make. Commit `docs(core): privacy`.
- [ ] **Step 2:** By hand, in a throwaway HOME, a script that makes a private network with only loopback and one dummy interface that carries the default route, then reads that interface's count of sent packets around each command:
  - control, offline off: a step that contacts an address must raise the count; if not, the check proves nothing and has to be repaired first
  - offline on: every command of the table, and `setup --run` on a project that needs a tool and a network step. Expected: the count does not move
- [ ] **Step 3:** By hand, the real model in a network with only loopback, offline on: `ask` answers with sources and `setup` prints AI findings. Then AI off, with the model still running: its log shows no new request. Stop the model afterwards. Nothing is downloaded.
- [ ] **Step 4:** By hand, `mosaic privacy` and `erase all` in the throwaway HOME: read the text as a person would.
- [ ] **Step 5:** Note the results in the build notes. Fix what was wrong or unclear, with a test.
