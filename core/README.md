# MOSAIC trust core

Track B, slice 1: a headless Rust core where file actions run only after typed
approval, are recorded in a ledger, and can be undone. No model, UI or daemon.

| Crate | Job |
|---|---|
| `contracts` | The typed tool calls, checked against the schemas in `../contracts` |
| `broker` | Path grants, planning, the approval prompt and single-use tokens |
| `executor` | Runs only approved calls; undo |
| `ledger` | SQLite history of every action |
| `cli` | The `mosaic` command |

## Not yet a security boundary

- Everything runs in one process. The broker and executor are separated by Rust
  types, not by the operating system, so compromised code in that process could
  bypass them. The daemon that separates them is not built.
- Approval is the word `yes` read from standard input. It is not tied to a
  terminal, so any program that can run `mosaic` can pipe `yes` into it.
- `undo` runs at once, without an approval prompt.
- Grants limit what the tools move. They do not sandbox the process: `organise`
  lists the folder you name, and reads the rules file, before any grant check.

## Other limits

- Linux only.
- The CLI offers one job, `organise`. `git.worktree.add` and `git.worktree.remove`
  exist in the library and can appear in history, but no command creates them.
- `files.move` moves files and symlinks, never folders, never overwrites, and
  refuses to move across filesystems.
- Undo refuses a file that changed after it was moved, or whose old name is taken.

## Setup

On Windows, use WSL2 with Ubuntu (`wsl --install`) and keep the checkout in the
Linux filesystem, not under `/mnt/c`. Install a C compiler for the bundled SQLite
(`sudo apt install build-essential`) and a current stable Rust with
[rustup](https://rustup.rs).

## Demo

From this directory:

    bash tests/demo.sh

It makes a temporary home with 20 mixed files, then plans, applies (piping
`yes`), lists history, undoes the group and fails unless every file and folder is
as before. It does not touch your files, ledger or grants.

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
