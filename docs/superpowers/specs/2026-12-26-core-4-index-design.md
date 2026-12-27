# Core slice 4: index and search

2026-12-26. Track B, slice 4 of docs/09. Status: waiting for approval.

## Why

Today `mosaic ask` reads every file in one named folder, each time. You must already know where a thing is. This slice keeps a local full-text index of folders you allow, lets you search it, and lets `mosaic ask` use it.

## Done when

1. `mosaic index add ~/Documents` then `mosaic search "rent receipt"` prints the matching files and lines, including a file changed since it was added, and nothing from an excluded file.
2. `mosaic ask "when is the rent due?"`, run in another folder, answers from a file in `~/Documents` and lists it as a source.

## Failure even if it works

- Text from an excluded file, or from a folder not allowed, is stored or shown.
- A removed or excluded folder still appears, or its text stays in the index file.
- A deleted or changed file is shown with its old text.
- Anything found through the index causes a change without a typed `yes`.
- Results are partial and nothing says so.

## Not in this slice

Background watching or a daemon, embeddings or meaning-based search, PDF until part 4c, images and OCR, pause, metadata export, a graphical screen, cloud services.

## Approaches

| Keeping it current | Trade-off |
|---|---|
| **Refresh when searching (chosen)** | Current whenever you look, nothing runs in the background; slower after many changes |
| Background watcher | Fast searches; needs a long-running service, likely a dependency, and recovery when it misses changes |
| Manual rescan | Simplest; results go stale |

A watcher can be added later without changing the stored index.

## Commands

| Command | Does |
|---|---|
| `mosaic index add <folder>` | Allows the folder and reads it; prints counts and `Undo with: mosaic index remove <folder>` |
| `mosaic index remove <folder>` | Forgets the folder and erases its text |
| `mosaic index exclude <path>` / `include <path>` | Keeps a file or folder out, or lifts your own exclusion |
| `mosaic index` | Lists folders and exclusions, each folder's state and counts, then refreshes |
| `mosaic index rebuild` | Reads every allowed folder again from nothing |
| `mosaic index delete` | Says it cannot be undone, asks at a terminal, erases text and the folder list, keeps your files and your exclusions |
| `mosaic search <words>` | Refreshes, then prints `path:line: text` |

Folder states: up to date, permission required, unavailable, failed (with the reason). No command here is written to the action ledger.

## Rules

**What may be indexed.** A folder must already be inside a `read` grant. `/`, the home folder itself and any excluded location are refused.

**Exclusions.** The fixed list `mosaic ask` uses (`.env*`, keys, `.ssh`, `.gnupg`, `.aws`, `*.kdbx`, `.netrc`, `node_modules`, `.git`, virtual environments, MOSAIC's own files) cannot be lifted. Links are not followed, hard-linked files are skipped. Your own exclusions apply to the index **and** to `mosaic ask` reading and moving inside `--dir`.

**Reading.** UTF-8 text up to the size limit `search_text` uses today. Everything else is skipped and counted, never silently.

**Refresh.** Before answering, walk the allowed folders: reread files whose size, modification time or change time differ, add new ones, erase deleted, excluded or no longer granted ones. A folder that cannot be walked is reported, and none of its old text is shown.

**Every result is checked again** with the same rule as a direct read before it is shown or given to the model. A result that fails is dropped and erased.

**Matching.** All words must appear, case ignored; what you type is treated as words, never as query syntax. Best files first, at most 20 files and 3 lines each, and the output says when there were more. Names and lines are escaped as elsewhere.

**Storage.** `index.db` beside the ledger, readable only by you, protected from every tool like the ledger. It holds a copy of your text, so erased rows are overwritten (SQLite `secure_delete`). SQLite FTS5 is already in the bundled build: no new dependency for 4a and 4b.

## `mosaic ask`

- When at least one folder is indexed, the model gets one more read tool, `search_index {query}`, with the same results as `mosaic search`, inside the existing size limits. One exception: when no file holds every word, `search_index` alone returns the files that hold any of them, those with more of the words first, and says that they are partial matches and which words none of them holds.
- `read_file` also accepts a path that `search_index` returned, after the same checks.
- Actions stay confined to `--dir`. Approval is unchanged.
- The refresh runs before the question and does not count against its time limit.
- `Sources:` names every indexed file whose text reached the model.

**Risk accepted.** A planted instruction in any indexed folder can now reach the model. It can still only propose changes inside `--dir`, which you must approve, and the model is local.

## Parts

| Part | Scope | Done when |
|---|---|---|
| 4a | index store, commands, `mosaic search`, user exclusions | line 1 |
| 4b | `search_index` and reading its results in `ask` | line 2 |
| 4c | PDF text | a word inside a PDF is found. Choosing how (a Rust crate or `pdftotext`) needs your OK; neither is present now |

## Testing

Temporary homes only. Each failure line above has a test, including a secret that must not appear in the raw bytes of `index.db`, and hostile query text. 4a also measures a refresh of 10,000 unchanged files; aim under 2 s, and report the number if it is worse.

## Left to the builder

Table layout, how matching lines are found inside a file, ranking details, wording of output not fixed above.
