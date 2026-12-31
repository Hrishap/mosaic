# MOSAIC trust core

Track B: a headless Rust core where file actions run only after typed approval,
are recorded in a ledger, and can be undone. It can also save a snapshot of a Git
project, report what has changed since and rebuild part of it. A local model can
answer questions about a folder and propose changes, which run only after
approval. It can search the text of folders you choose. No UI or daemon.

| Crate | Job |
|---|---|
| `contracts` | The typed tool calls, checked against the schemas in `../contracts` |
| `broker` | Path grants, planning, the approval prompt and single-use tokens |
| `executor` | Runs only approved calls; undo |
| `ledger` | SQLite history of every action |
| `workspace` | Project snapshots, the restore report and the restore steps; reads only |
| `model` | The model interface and a loopback-only Ollama adapter |
| `planner` | Answers questions and searches the index: what may be read, the read tools, the changes asked for and a bounded model loop |
| `cli` | The `mosaic` command |

## Not yet a security boundary

- Everything runs in one process. The broker and executor are separated by Rust
  types, not by the operating system, so compromised code in that process could
  bypass them. The daemon that separates them is not built.
- Approval is the word `yes` typed at a terminal; a pipe is refused. A program
  that opens its own pseudo-terminal can still answer. Only the daemon and the
  shell's approval sheet will close that.
- `undo` runs at once, without an approval prompt.
- Grants limit what the tools move. They do not sandbox the process: `organise`
  lists the folder you name, and reads the rules file, before any grant check.

## Other limits

- Linux only.
- The CLI changes things through `organise`, `restore` and what `ask` proposes.
- `files.move` moves files and symlinks, never folders, never overwrites, and
  refuses to move across filesystems.
- Undo refuses a file that changed after it was moved, or whose old name is taken.
- Partial clones are not fetched into: an action that needs a missing file
  fails; fetch it with git first.

## Snapshots

    cargo run -p mosaic-cli -- snapshot save DIR [--name NAME]
    cargo run -p mosaic-cli -- snapshot list
    cargo run -p mosaic-cli -- plan restore S-0001
    cargo run -p mosaic-cli -- apply restore S-0001

`plan restore` says what is unchanged, what could be rebuilt, what cannot come
back and why, and what is new. It changes nothing. `apply restore` prints the
same report, then, if you type `yes`, switches branches and then adds back
missing worktrees. It never creates, resets, merges or deletes a branch, and
stops at the first step that fails. `tests/demo-workspace.sh` runs both, then
undoes, on a throwaway repository.

- Rebuilding needs `read` and `modify` (one does not imply the other) on the
  repository and on each worktree it rebuilds. A step without `modify` refuses
  the whole restore.
- `undo --group N` reverses it. Removing a worktree that restore added also
  needs `destructive` on the repository and that worktree.
- A worktree is not removed if it is locked, has uncommitted changes, ignored
  files or edits git is set to hide, or is no longer at the commit it was added at.
- Nor is it removed if only it holds something: a commit no branch, tag or
  remote holds, private refs, submodule repositories or an unfinished operation.
- The refusal does not name an unheld commit. Find it with `git reflog` in that
  worktree and keep it with `git branch NAME LOST`. If HEAD has moved, return to
  the commit the worktree was added at (`git switch --detach ADDED`; it was in
  the approval prompt and starts that worktree's reflog), then undo again.
- A refused undo still undoes the other steps, so the retry reports those as
  "already undone" and exits 1 even when the rest succeeds.
- In a repository that uses the reftable ref format, every worktree counts as
  having "private refs": it is never removed, and git's leftover record of one
  is never cleared (`git worktree prune` first, yourself, to restore it).

- Saving and reporting need `read` on the repository and on each worktree. A
  worktree outside it is "not checked".
- A snapshot holds paths, branches, commits, and a hash of each uncommitted or
  untracked file, never its content. Ignored files are not recorded.
- Programs are recorded by name and folder only, never arguments or environment.
  "Not found" means no process of that name was seen in that folder.
- A repository whose own config (local or per-worktree, submodules included)
  can run a program is refused, naming the key: filters, external diff, merge
  and signing programs, a pager or ssh command, and `include`/`includeIf`. This
  refuses, for example, a repository where Git LFS is installed locally. In a
  restore report, a missing worktree whose leftover record does this is "not
  checked", with the key.
- Snapshots share the ledger's database file. There is no delete command yet.

## Asking

    cargo run --release -p mosaic-cli -- ask "what changed here?" [--dir DIR]

A local model answers by reading `DIR` (default: the current folder) through
read-only tools: files, text search, `git status`, log and diff, and saved
snapshots. It prints each read, the answer, and the sources, which are listed by
the program and not by the model. It also says when a read was refused, when a
result was cut short and when excluded files have changes. When the model queues
no change, nothing is created, and without an answer the exit code is 1. Lines of
the answer start with `|`, so they cannot pass for the program's own.

It also searches the folders you added to the [index](#index-and-search), with
the same matching and limits as `search`, and can read the files that search
returned, even outside `DIR`. The one difference: when no file holds every word,
the model gets the files that hold any of them, marked as partial matches, so
lines from less related files can reach the local model. It refreshes the index
first and says what could not be searched. The matching lines and the text of
files it reads reach the model, and each such file is listed under `Sources:`.
So a planted instruction in any indexed folder can now reach the model; it can
still only propose changes inside `DIR`, which run only if you type `yes`.

It can also propose five changes:

| Action | What it does |
|---|---|
| `files_move` | Moves a file; both ends inside `DIR`, never overwriting |
| `git_switch` | Switches to an existing branch |
| `git_worktree_add` | New branch in a new worktree |
| `git_worktree_attach` | Existing branch in a new worktree |
| `snapshot_restore` | The same steps as `apply restore` |

Removing a worktree is never offered. A new worktree goes beside the repository
(a sibling folder), which `modify` must cover, so grant the folder that holds
both.

The approval plan comes only after the answer (`proposed:` lines appear during
it), as one plan that runs in order if you type `yes` at a terminal, and stops at
the first failure. No flag skips the question, and a pipe is refused. Every change
needs `modify` in the grants file.
History and `undo --group N` work as with `apply`; undoing an added worktree
also needs `destructive` on the repository and that worktree (see the rules
under Snapshots).

    bash tests/demo-ask.sh

moves three PDFs in a throwaway folder and undoes it. It needs the Ollama server
below already running, and the model's proposal can differ from run to run.

It needs `read` in the grants file:

    [grants]
    read = ["/home/you/project"]

and [Ollama](https://ollama.com) on this machine, with cloud models off (`ask`
refuses while [AI is off](#privacy)):

    OLLAMA_NO_CLOUD=1 ollama serve
    ollama pull qwen3.5:4b          # once

`--model` and `--server` (loopback only, default `127.0.0.1:11434`) change them.

Never read: `.env`, `.env.*`, `.envrc`, `id_*`, `*.pem`, `*.key`, `.ssh`, `.gnupg`,
`.aws`, `*.kdbx`, `.netrc`, `node_modules`, `.git`, virtual environments,
hard-linked files, and MOSAIC's ledger and grants file.

Linked worktrees of the repository that the grants file lets it read are
readable too, even outside `DIR`.

- One question may use 8 rounds, 16 KiB per result, 32 KiB in total and
  3 minutes. Rounds that only request changes count toward the 8, and change
  requests count toward the 32 KiB. The model's context is 16384 tokens, so more would be cut silently.
  Answers about large files see only part of them.
- Names and commit messages are not filtered for secrets.
- A secret copied into an ordinary file is readable.
- Files such as `.git-credentials`, `.npmrc`, `.pypirc` and
  `prod.env` are NOT excluded.
- The target of a link with an excluded name is still readable under its own name.
- `git log` may still name files of a virtual environment that has been removed.
- The git tools need `--dir` to be the top of the main worktree.

## Index and search

    cargo run --release -p mosaic-cli -- index add DIR       # allow a folder and read it
    cargo run --release -p mosaic-cli -- search rent receipt
    cargo run --release -p mosaic-cli -- index               # folders and exclusions
    cargo run --release -p mosaic-cli -- index remove DIR    # forget it and erase its text
    cargo run --release -p mosaic-cli -- index exclude PATH  # also applies to `ask`
    cargo run --release -p mosaic-cli -- index include PATH  # lift your own exclusion
    cargo run --release -p mosaic-cli -- index rebuild       # read everything again
    cargo run --release -p mosaic-cli -- index delete        # asks at a terminal

`search` prints the files that hold every word, ignoring case, as
`path:line: text`: at most 20 files and 3 lines each, and it says when there
were more. It refreshes first, so changed files are found as they are now; there
is no background process. It also says how many files could not be
searched.

- A folder must be inside a `read` grant. `/`, your home folder, any folder
  holding it and excluded places are refused. Revoking the grant erases its
  text at the next `search`, `index`, or `ask` with a grants file.
- Everything `ask` never reads (above) is never indexed, and you cannot lift
  that. Your own exclusions add to it, and also stop `ask` reading or moving
  them inside `--dir`. They match case exactly, also on case-insensitive mounts
  such as `/mnt/c`.
- `index remove` keeps text that another added folder also holds. `index delete`
  keeps your exclusions.
- Text files over 1 MiB, other files that are neither UTF-8 text nor PDF, and
  PDFs that could not be read are skipped and counted. Links are not followed.
- PDFs (files that start with `%PDF-`) are read with `pdftotext` from
  poppler-utils (`sudo apt install poppler-utils`), run under `prlimit`
  (util-linux). `ask` can read them too. `pdftotext` is **not sandboxed**: a
  flaw in it that a hostile PDF exploits would run with your rights.
- A PDF is skipped if it is over 20 MiB, takes more than 10 seconds or 1 GiB of
  memory (10 s of processor time), holds more than 1 MiB of text, or has no
  text, as a scanned one (there is no OCR). One that timed out is tried again by `index rebuild`. Without
  `pdftotext` or `prlimit`, PDFs are counted apart and read once both are there.
- One refresh starts no further PDF after 60 seconds spent reading them, across
  all folders. The rest are counted apart, hold no text until read, and are read
  by later runs: run `mosaic index` again.
- The first run after upgrading from a version without PDF support erases the
  stored text and reads every allowed folder again.
- A copy of the indexed text is kept in `~/.local/share/mosaic/index.db`
  (beside the ledger, so `--ledger` moves it), readable only by you (mode 0600)
  and **not encrypted**. What is removed, excluded or deleted is erased from
  that file; this does not reach backups or old disk blocks.
- After any file changes, the next search rebuilds the whole index: about 9 to 15 s
  at 200 MB of text. Meanwhile `ask` and `index exclude` wait for it.

`bash tests/demo-index.sh` runs add, search, exclude and delete on a throwaway
folder.

## Project setup

    cargo run -p mosaic-cli -- setup [DIR] [--run]

Prints what the project in `DIR` (default: the current folder) needs, the steps
that would set it up and what is left for you. Without `--run` it changes
nothing and runs none of the steps or anything from the project. It needs `read`
on `DIR`.

- It reads known files at the top of `DIR` (`package.json`, `Cargo.toml`,
  `go.mod`, version files and the like) and the names in the folders one level
  down.
- A local model (`--model`, `--server`; it needs `ollama serve`) is also given
  the README, Dockerfile, compose and CI files, matching lines from the whole
  folder and the files it asks to read. What it finds is listed as
  `suggested by AI, check this` and can be wrong or incomplete; it never adds a
  step. A setting that the cited file does not name is left out. A dependency
  it does not name is listed as such and gets no install line. With
  [AI off](#privacy) no model is contacted; with [offline on](#privacy) `--run`
  refuses whatever needs the network.
- The search of the whole folder stops after 30 seconds and skips excluded
  files, files ending in `.env` and folders named `target`, `vendor`, `dist` or
  `build`.
- `.env*` values are not given to it, but a password written in a compose
  file or source would be read by the local model. Without it the rest of the
  plan still prints.
- One exception to what is never read: the key names, never the values, of
  `.env`, `.env.example`, `.env.sample` and `.env.template`.
- Installed tools named by its rules are asked for their version (`sbt` is not),
  from `/`, never from a `PATH` entry inside `DIR`, with automatic toolchain
  downloads turned off and a 5 second limit.

An unquoted base64 value wrapped over lines in an example file can be listed
as a key.

### Running the steps

With `--run`, the plan is printed, you are asked once (twice if something must be
[installed](#installing-tools)), and after `yes` typed at a terminal every step
runs in order inside a `bwrap` sandbox (package `bubblewrap`). The first failure
stops the rest. Each step is recorded in the
history; its output is printed and not stored. A step cannot be undone.

After a failed step, `Why` says what went wrong. Common causes (no network, a
full disk, a missing program, header or library, and the like) are found in the
output with no model, with the line that shows it and, for some programs, a
command you could run; MOSAIC never runs it. A failed tool install is explained
this way only. For another failed step the local model is asked, and its answer
is marked `suggested by AI, check this`. It is given the command, whether the
step had network and the last 8 KiB of output, no project files. First these
become `[hidden]`: values of 4 characters or more from `.env` and `.env.*` at
the top of the project, passwords in addresses, what follows a name such as
TOKEN or PASSWORD and a sign (`=` or `:`), the rest of the line after
`Authorization:`, and the word after `Bearer`. If one of those files cannot be
read whole, the model is not asked. These files are read after the failure, so
if the step deleted or rewrote one, its old values are not hidden. Not caught:
a secret kept elsewhere, or one the step changed before printing it (encoded or
split); a password holding `/` or a quote inside an address; a password from an
address that is printed apart from it; and tokens with no such name and sign
before them (`ghp_...`, `--password x`, private key blocks). Neither the output
nor the answer is stored.

- It needs `modify` on `DIR`, plus `external` for network steps.
- Only the project and a cache of its own
  (`~/.cache/mosaic/setup/<hash>`, the steps' `HOME`) are writable and `.git` is
  read-only. Libraries for cargo and go land in that cache, so a build outside
  MOSAIC fetches them again.
- Your home folder is hidden except the toolchain folders (`~/.cargo/bin`,
  `~/.rustup`, `~/.nvm`, `~/.pyenv`, `~/.local/share/mosaic/tools`), which every
  step can read and which can hold tokens (an `npmrc` under `.nvm`).
- Steps see only tools in the system folders and those toolchain folders. One
  found elsewhere (`~/.local/bin`, `/snap/bin`, `/mnt/c`) is installed by
  MOSAIC if it can be; if not, it is reported as
  `installed, but not visible in the sandbox`, and nothing is run.
- Network steps can send anything in this folder, the toolchain folders and
  MOSAIC's cache for it, `.env` included, anywhere.
- On WSL or in a virtual machine, any step, even one marked no network, can
  reach services on the host.
- A network step can also reach services on this machine, including the
  desktop's local sockets, so a hostile one may escape the sandbox.
- A step can edit hook scripts inside the project that git is configured to run
  (`core.hooksPath`, husky).
- Files the steps write run with your rights if you run them yourself later.
- After each step, a new `.git` below the project is renamed
  (`.git.mosaic-removed`), as your own `git` would otherwise run its hooks. A
  second `mosaic` process does this if the run is cut off (Ctrl-C, `kill`, a
  closed terminal). Nothing does if both are killed or the machine or WSL stops.
- That scan looks only for folders named `.git`, so a step can plant a bare
  repository layout in a subfolder (a renamed `.git.mosaic-removed` is one). Do
  not run git from inside such a folder.
- Steps that were never run on a real project say `not tested yet`. Run so far:
  `cargo`, Python's `venv` and `pip`, `npm`, `bundle`, `go` and `mvn`.

### Installing tools

A tool a project needs that is missing, unseen by the sandbox, or older or other
than asked is installed by `--run` through [mise](https://mise.jdx.dev), which
needs no admin rights. The system's copy is not touched.

- It can install the tools MOSAIC's rules name, and any other that
  `.tool-versions` names and mise's registry knows.
- A system Python that cannot make virtual environments (Debian and Ubuntu
  without `python3-venv`) counts as missing when a step needs one.
- These stay manual: pipenv, meson, Rust, .NET, PHP, Composer and Conda. So does
  system software (databases, libraries, compilers).
- A version is judged for `22`, `22.3`, `22.x` and `>=1.22`. Anything else is
  `version not judged`, and an installed copy is kept.
- First `yes`: look up exact versions at the tools' publishers and mise's version
  server. The first time, this also downloads mise (about 81 MB), checked against
  a SHA-256 in MOSAIC's code.
- Second `yes`: the installs, then the steps. The size and address of each tool
  are not known yet; downloads are stopped above 1 GB per tool.
- Each archive must match the SHA-256 or SHA-512 in mise's lock entry. Where the
  publisher gives none, mise computes it from its own download, which proves only
  that the file did not change between lock and install.
- mise runs in a sandbox that shows neither your home folder nor the project.
  Code run by one tool's install could still change other tools MOSAIC installed.
- MOSAIC's copies are not on your own `PATH`, so the printed start command puts
  them there for that one command. It runs with your rights, outside the sandbox.
- Tools are in `~/.local/share/mosaic/tools`, mise in
  `~/.local/share/mosaic/mise`, and its cache in `~/.cache/mosaic/mise`.
- Installs need `external` and `modify` on `DIR` and are recorded. `mosaic undo
  AH-0001` removes one, also one whose install was interrupted, as long as the
  project folder is still there and granted. An install that a later one repeated
  is undone through the later one, whose project folder must also be there and
  granted. It looks under the current `HOME`:
  run with another one, it marks the install undone without removing it.

## Privacy

    cargo run -p mosaic-cli -- privacy                  # show; changes nothing
    cargo run -p mosaic-cli -- privacy ai off           # or: ai on
    cargo run -p mosaic-cli -- privacy offline on       # or: offline off
    cargo run -p mosaic-cli -- privacy erase index      # asks at a terminal

`privacy` alone shows both switches, what the model can be given, and what is
kept, where and how large. It contacts no model, opens no project file and does
not refresh the index. A part it cannot read says so and the exit code is 1.
An index left by a killed run is one: `mosaic index` repairs it, and so does
`privacy erase index`. Index exclusions you have set are said to be kept.

The switches are saved in `settings.toml` beside the grants file
(`~/.config/mosaic/settings.toml`; `--grants` moves both). With no file, AI is on
and offline is off. No tool call may touch the file, and a Git
switch or worktree change in a folder that holds it is refused. A switch is read
when a command starts, so it does not stop one that is running. If the file cannot be
read or holds an unknown key, `ask`, `setup` and the switches stop with an error,
and other commands treat offline as on.

- **AI off:** no connection is made to the model server. `ask` refuses, `setup`
  plans from known files alone and says so, and a failed step is explained only
  if it has a known cause.
- **Offline on:** `setup` marks what needs the network. `setup --run` stops
  before the first prompt if a step or an install needs it, and runs nothing.
  `undo` still works, installed tools included, and so does `ask`, as the model
  is on this computer.

Offline is MOSAIC declining to use the network, not a wall around it. It does
not cover:

- on WSL or in a virtual machine, a step marked as using no network can still
  reach services on the host;
- Ollama is another program, with its own network behaviour;
- `setup` asks installed tools for their version outside the sandbox, where a
  version manager's stand-in could go online by itself. The known ones are told
  not to.

`privacy erase` takes `index`, `history`, `snapshots`, `caches`, `tools` or
`all`. It needs a terminal and the exact word `yes`; no flag skips that, and it
cannot be undone.

| Name | Erases |
|---|---|
| `index` | The indexed text and the folder list, as `index delete` does |
| `history` | Every recorded action, so none of them can be undone any more |
| `snapshots` | Every saved snapshot; your projects are not touched |
| `caches` | `~/.cache/mosaic`: setup's downloads and logins that steps saved there |
| `tools` | The tools MOSAIC installed, and mise; projects that use them stop working until setup runs again |
| `all` | All five |

- The grants file, the switches, your index exclusions and your own files stay.
- If all it could erase is a database it cannot read, it says so and asks
  nothing.
- It refuses while `apply`, `undo` or `setup --run` holds the same ledger. A run
  started with another `--ledger` is not noticed: stop it first.
- A link inside an erased folder is removed, not followed. A cache, tools or mise
  folder that is itself a link is refused, but a link higher up, such as at
  `~/.local/share/mosaic`, is followed.
- `all` goes on after a part fails, says which were not erased and exits 1.
- **Backups and old blocks on the disk are out of reach.**

Nothing MOSAIC keeps is encrypted.

## Setup

On Windows, use WSL2 with Ubuntu (`wsl --install`) and keep the checkout in the
Linux filesystem, not under `/mnt/c`. Install a C compiler for the bundled SQLite
(`sudo apt install build-essential`), `poppler-utils` (PDFs; the tests need it)
and a current stable Rust with
[rustup](https://rustup.rs).

## Demo

From this directory:

    bash tests/demo.sh

It makes a temporary home with 20 mixed files, then plans, applies (typing
`yes` on a pseudo-terminal made by `script`), lists history, undoes the group and fails unless every file and folder is
as before. It does not touch your files, ledger or grants. The snapshot demo is
`bash tests/demo-workspace.sh`.

## Using it

    cargo run -p mosaic-cli -- plan organise DIR --rules rules.json
    cargo run -p mosaic-cli -- apply organise DIR --rules rules.json
    cargo run -p mosaic-cli -- history
    cargo run -p mosaic-cli -- undo --group N     # or: undo AH-0001
    cargo run -p mosaic-cli -- grants

Rules match extensions, ignoring case; the first match wins, and `to` is a folder
inside `DIR`. Only files directly in `DIR` are considered.

    {"rules":[{"ext":["pdf"],"to":"Documents"}]}

Nothing is allowed until `~/.config/mosaic/grants.toml` says so (`--grants` picks
another file). Moving files needs `modify`:

    [grants]
    modify = ["/home/you/Downloads"]

History is kept in `~/.local/share/mosaic/ledger.db` (`--ledger` picks another).

## Checks

    cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
