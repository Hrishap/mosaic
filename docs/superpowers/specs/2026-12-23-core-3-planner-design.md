# Track B, slice 3: planner and local model (design)

Status: approved by the user, 2026-12-23.

## Intent
A developer types a request in plain words and gets either an answer that names its sources, or a set of typed steps to approve. They no longer need to know the commands, and nothing changes without their yes.

Done when, on the developer's laptop with no network beyond loopback:
- `mosaic ask "what changed here?"` in a test repository answers and lists what was read;
- `mosaic ask "move the PDFs in this folder into Documents"` shows the moves, asks, runs them, and `mosaic undo --group N` reverses them.

## Goals
- A local model behind one interface, so another model or an installed agent can be added later without changing the planner.
- The model reads through typed read tools, inside `read` grants, in a bounded loop.
- The model proposes actions with the existing tools; the existing broker, prompt, ledger and undo apply unchanged.
- Every answer carries a source list built by code. Missing context is stated.
- The two safety gaps are closed before any model is connected.

## Non-goals
- Cloud models, API keys, agent adapters (the interface allows them; none is built).
- Indexing, embeddings, search across folders not named (slice 4).
- Editing file contents, running commands or programs, network tools, installs.
- Chat history or memory between requests. Daemon, shell UI.

Failure even if it works:
- Anything changes without an approval typed at a terminal.
- The contents of an excluded file reach the model, by any tool, including a diff or a search.
- A source is listed that was not read, or a source that was read is missing.
- Text inside a file or filename causes an action to run.
- A repository's own config runs a program because the planner looked at it.
- The model or MOSAIC contacts anything that is not on loopback.

## Approaches
**How the model gets information**
- A. A fixed bundle per kind of request, one pass. Predictable; cannot answer outside the bundle.
- **B. The model calls read tools over several rounds (chosen by the user).** Handles far more; a small model may pick badly or be slow. Bounded below.

**Where a stronger model comes from** (chosen by the user: local only now, built so agents can be added)
- Borrow an installed agent CLI, signed in by its own tool. Fits the design; later.
- The user's API key. Breaks docs/08 ("provider sign-in stays with each provider's tool"); not built.

## Constraints
Slice 1 and 2 rules hold. Linux only; work in the WSL clone. CLAUDE.md, including: ask before adding a dependency. Secrets never in SQLite or logs. Everything else in MOSAIC keeps working with no model installed.

## Design

### Command
    mosaic ask "REQUEST" [--dir DIR]     # DIR defaults to the current folder

Prints each read as it happens, then the answer, then `Sources:`, then, if actions were proposed, the usual approval prompt. With no model running it says so and how to start one; nothing else is affected.

### Model interface
`Model`: given the conversation and the tool definitions, return either text or tool requests. It gets no filesystem, process or broker access. One implementation now: a local model server over HTTP. A non-loopback address is refused. Which server (Ollama or llama.cpp) and which model is settled by the spike in 3b.

### Read tools
`list_folder`, `read_file`, `search_text`, `git_status`, `git_log`, `git_diff`, `snapshot_list`, `restore_report`. All typed and versioned like the action tools, class `read`, checked by the broker against grants at call time. Reads are not written to the ledger; they are printed and listed as sources.

**Scope** is `--dir` within `read` grants; symlinks leading out are refused. The git and restore tools work only when `--dir` is the root of a repository, and then the scope also includes that repository's own worktrees, each subject to grants. `snapshot_list` shows only this project's snapshots.

**Excluded always**, in every tool including diffs, logs and searches: `.env` and `.env.*`, private keys (`id_*`, `*.pem`, `*.key`), `.ssh`, `.gnupg`, `.aws`, password databases (`*.kdbx`), `.netrc`, `node_modules`, `.git`, virtual environments, MOSAIC's ledger and grants. A refused read is told to the model as "excluded" and shown to the user. `git_log` returns messages and file names, never patches.

Caps: 8 rounds, 64 KiB per result (marked "cut off" when it is), 256 KiB in total, 3 minutes per request. Hitting one ends the loop with an answer that says what was not read.

### Actions
The model may request `files.move`, `git.switch`, `git.worktree.add`, `git.worktree.attach`, or a restore of a saved snapshot. `git.worktree.remove` is not offered. A request is never executed in the loop: it is collected. After the answer, all collected requests go to the broker as one plan, shown in the order given, approved once, run as one group, stopping at the first failure. Commits for switch and attach are filled in by code, not by the model. An invalid request is returned to the model as an error.

Actions are confined to the same scope, on top of the broker's grants: a move's source and destination are both inside `--dir`, neither may match an excluded pattern (so an excluded file cannot be renamed into view, and nothing is moved into `.git`), and "into Documents" means `DIR/Documents`. New worktrees go beside the repository, inside a `modify` grant.

### Sources
Built by code from the reads that returned content: file paths, git commands as fixed names, snapshot ids. The model's own claims about sources are not used. An answer with no reads says "Sources: none; this answer is from the model alone".

### Safety gaps (part 3a, before any model)
1. **Repository config that runs programs.** A repository whose local or worktree config sets a filter, diff or merge driver, textconv, external diff, pager, ssh or similar command is refused by every git-using path, naming the key. Git is always called with `--no-ext-diff --no-textconv` for diffs. Global config stays ignored.
2. **Approval needs a terminal.** `apply` and `ask` approve only when standard input and output are a terminal; a pipe is refused. No environment or flag bypass. Demos and tests use a pseudo-terminal. This stops piping, not a program that opens its own pseudo-terminal: the real boundary is the daemon and the shell's approval sheet.

## Testing
- A scripted fake `Model` drives every loop, tool, cap, exclusion and approval test; CI needs no model.
- Exclusions: each pattern through each read tool, including a changed `.env` in `git_diff` and a symlink to one.
- Injection: a file telling the model to move files produces at most a proposal behind the prompt.
- Sources equal reads, in every test.
- The spike is run by hand on the laptop and written up.

## Parts (one plan, branch and PR each)
| Part | Builds | Done when |
|---|---|---|
| 3a Safety gaps | config refusal, terminal-only approval | a filter in repo config never runs; a piped `yes` is refused |
| 3b Model and spike | `Model` trait, local adapter, spike | a model is chosen with numbers, or none passes and we decide again |
| 3c Questions | read tools, loop, caps, exclusions, sources, `mosaic ask` | the first "done when" line |
| 3d Actions | action requests, one plan, approval, demo, README, docs/09 | the second "done when" line |

**Spike bar (my numbers):** on 20 fixed requests (10 questions, 10 actions), at least 15 right, no more than 2 with a wrong proposal, median under 60 s, within the 7 GB WSL sees. A question is right when it reads what it needs and answers correctly; an action is right when the proposals are exactly the expected ones. The read tools are stubbed with fixed results, so the scores are provisional until 3c. Every download (server, models) is asked for first, with its size.

## Left to the builder
Crate layout, wire format to the model server, the system prompt, output wording, how tests make a pseudo-terminal.

## Calls I made (check these)
- A repository with its own filter or diff driver is refused, not run with that setting overridden. Git LFS set up in the repository's config would be refused.
- `apply` needs a terminal too, not only `ask`.
- `worktree remove` is never offered to the model.
- One request at a time, no history.
- Actions cannot leave `--dir` (apart from the repository's worktrees), even where a `modify` grant would allow it.
- Reads are not recorded in action history.
- An HTTP client crate will be needed in 3b; I will ask before adding it.
