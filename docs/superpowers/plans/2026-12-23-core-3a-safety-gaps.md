# Core 3a: Safety Gaps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Before any model is connected, a repository's own config can no longer run a program through `mosaic`, and approval needs a real terminal.

**Architecture:** Both checks sit at single choke points: the one git runner (`executor/src/git.rs`) and the one approver (`Terminal` in `cli/src/main.rs`). No new crate, tool or dependency.

**Tech Stack:** Rust workspace in `core/`, git 2.53, util-linux `script` (tests and demos only, already present).

**Spec:** `docs/superpowers/specs/2026-12-23-core-3-planner-design.md`

## Global Constraints
- Work in WSL `~/mosaic`, branch `core-3a-safety` from `core-3-planner` (main plus the spec). Never under `/mnt/c`. No push without asking.
- Cargo: `wsl -d Ubuntu -- bash -lc 'source ~/.cargo/env; cd ~/mosaic/core && cargo test'`.
- A repository whose local or worktree config sets a program-running key "is refused by every git-using path, naming the key".
- `apply` approves "only when standard input and output are a terminal; a pipe is refused. No environment or flag bypass."
- Global and system git config stay ignored.
- Done per task: its tests, `cargo test`, `cargo clippy --all-targets -- -D warnings`, `cargo fmt --check`, both scripts in `core/tests` exit 0.
- Commits end with `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`.

## Decisions (check these)
1. **Included config files are refused** (`include.*`, `includeIf.*`). A conditional include can switch a filter on only inside a new worktree or after a branch switch, where a check made beforehand would not see it.
2. **Lazy fetch and all transports are switched off** (`GIT_NO_LAZY_FETCH=1`, `protocol.allow=never`). No tool needs the network, so a partial clone cannot start ssh or a helper.
3. **`undo` still works through a pipe.** It asks for no approval today.

## Review Focus
1. A filter set only in a submodule's config: parent `status` would run it (Task 1).
2. A filter in a linked worktree's `config.worktree` (Task 1).
3. Git LFS installed into the repository's config: refused with the key named, nothing changed (Task 1, same as any filter).
4. Undo of an earlier action after a filter was added: refused, nothing changed (Task 1).
5. `echo yes | mosaic apply`: refused before anything is recorded (Task 2).

---

### Task 1: repository config never runs a program

**Files:** Modify `core/crates/executor/src/{git,inspect}.rs`, `core/README.md`; Test `core/crates/executor/tests/{worktree,undo}.rs`, `core/crates/workspace/tests/capture.rs`

**Interfaces (produces):** `git::run` and `run_with_stderr` keep their signatures. Both first list config (`config --list -z --show-scope`, same leading `--git-dir=` argument if any, so `config.worktree` is the right one) and return `ExecError::Refused("repository config sets <key>, which can run a program; not run")` for a key of scope `local` or `worktree` matching:

`filter.*.clean`, `filter.*.smudge`, `filter.*.process`, `diff.external`, `diff.*.command`, `diff.*.textconv`, `merge.*.driver`, `core.pager`, `core.sshcommand`, `core.gitproxy`, `core.alternaterefscommand`, `gpg.program`, `gpg.*.program`, `gpg.ssh.defaultkeycommand`, `include.path`, `includeif.*.path`

The subsection may contain dots. A config that cannot be listed refuses.

- [ ] **Step 1: Failing tests.** Each filter command creates a marker file; every case asserts the refusal names the key, the marker is absent and nothing changed.
  - `repo_filter_is_refused_and_never_runs`: `git.switch` onto a branch whose `.gitattributes` uses the filter.
  - `every_program_key_is_refused`: one key per pattern above, set alone, then `git::run(repo, ["status"])`.
  - `submodule_filter_is_refused`: the filter only in the submodule's config; `capture` errs.
  - `worktree_config_filter_is_refused`: `extensions.worktreeConfig`, key set with `git config --worktree` in a linked worktree.
  - `undo_refuses_after_filter_added`: add a worktree, set the filter, `undo`: refused, folder kept.
- [ ] **Step 2: Run; FAIL.**
- [ ] **Step 3: Implement.** Also add the environment and `-c` settings of decision 2, and `--no-ext-diff --no-textconv` to the `diff` call in `inspect.rs`. Update the module comment. `// shortcut: one extra git process per call, cache per folder if it shows up in timings`.
- [ ] **Step 4: Rewrite the three tests that used a smudge filter to force a partial failure** (`failing_filter` and the switch test beside `switch_refuses_target_tracking_a_nested_worktree_path`): force the checkout error without config, for example a tree entry whose file name is 300 bytes, added with `update-index --cacheinfo`. They must still assert `Partial`.
- [ ] **Step 5: README:** replace the "Git's own settings still apply" bullet with the refusal, naming Git LFS as an example.
- [ ] **Step 6: All checks pass. Commit** `fix(core): refuse repositories whose config can run programs`

### Task 2: approval needs a terminal

**Files:** Modify `core/crates/cli/src/main.rs`, `core/crates/cli/tests/{cli,snapshot}.rs`, `core/tests/{demo,demo-workspace}.sh`, `core/README.md`

**Interfaces:** `apply` returns the error `approval needs a terminal; run this yourself, not through a pipe` when stdin or stdout is not a terminal (`std::io::IsTerminal`), after the plan is built and before the prompt. `plan`, `undo` and "nothing to rebuild" are unaffected.

- [ ] **Step 1: Failing test** `apply_refuses_a_pipe`: piped `yes\n` to `apply organise` and `apply restore` exits 1 with that message, files and HEAD unchanged, `history` says `no actions recorded`.
- [ ] **Step 2: Run; FAIL.**
- [ ] **Step 3: Implement** the check in `run_approved` (or `Terminal`), with no bypass.
- [ ] **Step 4: Move the tests that approve onto a pseudo-terminal.** A shared test helper runs `script -qec '<quoted command>' /dev/null` and writes the answer to its stdin; output arrives merged with `\r\n`. `closed_output_never_panics` keeps its broken-pipe cases; its "approved then output closed" half is kept through the pseudo-terminal or dropped with a comment saying why.
- [ ] **Step 5: Demos** use the same `script` form instead of `echo yes |`, stripping `\r` before parsing the group number. Both exit 0.
- [ ] **Step 6: README:** replace the "any program that can run `mosaic` can pipe `yes`" note: a pipe is refused; a program that opens its own pseudo-terminal can still answer, and only the daemon and the shell's approval sheet will close that.
- [ ] **Step 7: All checks pass. Commit** `fix(core): approve only at a terminal`

## After the tasks
Final whole-branch review (Sonnet), then ask the user before pushing or opening a PR.
