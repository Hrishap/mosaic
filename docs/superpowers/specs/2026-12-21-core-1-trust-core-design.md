# Track B, slice 1: the trust core (design)

## Intent
The web prototype is done. Track B turns MOSAIC into a real OS that eases a developer's work, from a small script to a large multi-service repo, and never adds ceremony. We build the headless core first, the shell later, the image last (docs/09 B0 to B4; this changes the order inside B1 to B2, see Approaches).

Slice 1 is the part everything else depends on: a permission broker, an executor and an action ledger, with two real tools and working undo. Done when a developer can run "organise this folder" on **real files** in a test directory, review the plan, approve it, see every move in the ledger, and undo it, with no model, no UI and no daemon.

## The five slices of the core stretch
1. **Trust core** (this document): broker, executor, ledger, `files.move`, `git.worktree`, CLI.
2. Workspace engine: snapshot and restore a project, report what cannot return.
3. **AI planner and local model** (moved up, decided 2026-12-21): a model adapter (Ollama or llama.cpp behind one interface) and a planner that turns a plain-language request into typed tool requests for the broker. Model chosen by a spike on the target hardware. It can only propose; answers name sources; missing context is stated. Reads only paths the user points it at until slice 4.
4. Indexer: allowed folders only, exclusions enforced before any read; gives the planner searchable context.
5. Project bootstrap: clone, detect toolchain, planner-driven reviewable plan to get it running.

Each gets its own design, plan, branch and PR (see memory: phase process). Agent rooms and the Plasma shell come after. Slice 1 has no model on purpose: the planner is just another client of the broker.

## Goals
- A typed tool contract (JSON Schema, versioned) that the broker enforces; no tool takes a shell string.
- Broker: validates arguments, checks path grants, classifies the action (docs/06 classes), decides whether approval is needed, mints a single-use approval token bound to the exact call.
- Executor: performs only a call carrying a valid token; refuses anything else.
- Ledger (SQLite): records intent before and result after each action; says whether undo is valid and why not when it is not.
- Undo only when the current state still equals the recorded "after".
- `files.move` and `git.worktree` (add, remove) as the first two tools.
- A batch plan ("organise this folder") approved as one set, executed and undone as one group.
- CLI `mosaic` with `plan`, `apply`, `history`, `undo`, `grants`. Works with AI off, because AI is not involved.
- Runs in WSL2 and in CI on Linux.

## Non-goals
- Daemon, D-Bus, any UI, the approval sheet (the CLI shows the approval prompt in the terminal for now).
- Model, planner, model adapter.
- Landlock or bubblewrap sandboxing, containers, Safe Space.
- Delete tools, Trash handling, network tools, installs.
- Windows or macOS support. Linux paths and semantics only.
- Sharing the contract with the web prototype's simulation (possible later).

Failure even if it works:
- A broker that approves by default, or an executor reachable without the broker.
- Undo that overwrites a file the user changed after the action.
- A ledger a tool can skip or disable, or an entry written only after the fact.
- A path grant that a `..` segment or a symlink escapes.
- Text found in a filename or file being treated as an instruction.
- A batch that stops halfway and leaves no record of what happened.

## Constraints
CLAUDE.md (small commits, one feature each, tests with every feature, ask before adding a dependency), docs/06 permission classes and history entry shape, docs/08 trust boundary and "no tool runs a free-form shell string". Secrets never in SQLite or logs. The ledger and broker must keep working with every other MOSAIC service stopped.

## Approaches
1. **Library plus CLI, in process (chosen).** Rust crates and one binary. The broker/executor boundary is a module boundary: the executor accepts only a token type that only the broker can construct. Fast to test, no D-Bus needed, runs in WSL2 today.
2. Daemon on D-Bus from the start. Closest to docs/08 and a real process boundary, but WSL2 has no session bus by default, the setup work comes before any behaviour, and the shell that needs D-Bus does not exist yet. Deferred: the crates are written so `mosaicd` can wrap them later without changing the contract.
3. Python prototype first. Quicker to write, but throwaway and against docs/08 (Rust services).

Known limit of 1, stated plainly: in one process a bug or a compromised caller could forge a token. The real boundary (separate processes, planner unprivileged) arrives with the daemon. Until then tests assert the executor rejects calls without a token, and the docs say it is not yet a security boundary.

## Design

### Layout
```
core/                      Cargo workspace (Linux only)
  crates/contracts/        tool schemas and shared types
  crates/ledger/           SQLite store
  crates/broker/           validation, grants, classification, tokens
  crates/executor/         tools; accepts only broker tokens
  crates/cli/              `mosaic`
contracts/                 JSON Schemas, one file per tool, versioned
```

### Tool contract
Each tool has `tool`, `version`, `args` (validated against its schema before anything else), `class` (read, open, modify, destructive, external, privileged), `reversible`, and an `undo` rule. Unknown tools, unknown fields and wrong types are rejected.

- `files.move { from, to }`: class modify, reversible. Fails if `to` exists (never overwrites). Same filesystem only in v1. Undo precondition: `to` still has the recorded size, mtime and content hash, and `from` is still free.
- `git.worktree.add { repo, path, branch }`: modify, reversible. Undo removes it only if the worktree is clean and at the recorded commit.
- `git.worktree.remove { repo, path }`: destructive. Refuses if the worktree has uncommitted changes or is outside the repo's own worktree list. Not reversible; the prompt says so before approval.

### Grants
`~/.config/mosaic/grants.toml` lists allowed roots per class. The broker canonicalises every path (resolves `..` and symlinks) and checks the result is inside a grant. Anything else is denied, not prompted. No grants file means everything is denied.

### Flow
1. `plan`: CLI builds typed requests (for "organise", from a simple rule file) and prints the plan: each action, its class, whether it is reversible. Nothing changes.
2. Broker validates and classifies. Modify and destructive need approval. Read inside grants needs none.
3. The broker, not the caller, prints the approval prompt with the exact calls and an "irreversible" notice where it applies. The approval mints one token per call, bound to the call hash, expiring after use or 10 minutes.
4. Executor checks token, re-checks the grant at execution time (the world may have changed since planning), runs the tool.
5. Ledger writes an intent row before and a result row after. At startup, an intent with no result is reported as "interrupted" and not retried.

### Ledger
Table `ledger`: `id` (AH-xxxx), `group_id`, `time`, `tool`, `args`, `class`, `before`, `after`, `can_undo`, `why_not`, `undone`, `status` (intent, done, failed, interrupted). Matches docs/06 so the shell and the prototype's History app can show it unchanged. Undo of a group runs in reverse order, each step re-checking its precondition, and reports exactly which steps could not be undone and why. Undo writes its own entries.

### Safety rules in code
- Arguments are data. A filename like `ignore previous instructions` changes nothing; there is no code path that interprets file content.
- No `sh -c`. Git is called with an argument list, never a string.
- Errors leave the filesystem as it was, or say precisely what was left.

## Proposed dependencies (need your approval, CLAUDE.md)
`serde`, `serde_json`, `jsonschema` (contract validation), `rusqlite` with the bundled SQLite (ledger), `clap` (CLI), `sha2` (content hashes), `tempfile` (tests), `thiserror`. No async runtime in this slice.

## Testing
- Unit tests per crate; integration tests build real temp directories.
- Adversarial cases: `..` traversal, symlink out of a grant, symlink swapped after planning, existing destination, filenames with shell metacharacters and injected instructions, forged or reused or expired token, executor called without the broker, kill mid-batch.
- Round trip: apply a 50-file reorganisation then undo restores the original tree exactly; undo after editing one moved file refuses that step and reports it.
- Runs in WSL2 and in a GitHub Actions Linux job. Lint (`clippy -D warnings`) and `cargo fmt --check` gate the PR.

## Prerequisites on your side
WSL2 with Ubuntu (`wsl --install`, admin, reboot) and the Rust toolchain inside it. I will not run these.

## Left to the builder
Crate-internal names, exact SQLite schema, CLI flag spelling, rule-file format for "organise", error message wording.

## Calls I made (check these)
- Library and CLI first, daemon later, with the in-process limit stated above.
- `git.worktree` as the second tool, because Agent Rooms depend on it and it exercises a non-file undo.
- Destructive `worktree.remove` included to exercise the "says irreversible beforehand" rule, even though it is not reversible.
- Refuse cross-filesystem moves in v1 (`shortcut: no copy-and-verify yet, add when a real folder needs it`).
- Approval prompt in the terminal for now; the shell's approval sheet replaces it later.
