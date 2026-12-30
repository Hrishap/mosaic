# Core slice 5: project setup

2026-12-27. Track B, slice 5 of docs/09 ("project bootstrap"). Status: approved by the user, 2026-12-27.

## Intent
A developer points MOSAIC at a project of any kind and sees everything it needs and the steps to set it up, each with where it came from. After one yes, MOSAIC does the safe parts. They no longer dig through the README and config files.

## Goals
- List every dependency that can be found: language tools, project libraries, system software, settings.
- The local model is part of every plan, not only of failures. Without it the plan still works and says what was not checked.
- Nothing runs or downloads before an approval typed at a terminal.
- Project code runs only in a sandbox.
- Missing knowledge is stated. No command is invented.

## Non-goals
- Cloning (the developer does it). Starting or supervising the app (the start command is printed).
- Anything with `sudo`: system software is listed with the command, never run.
- Editing or filling `.env`. Coding agents, any screen, the daemon, containers.
- Running a command that only the README or the model gave.

Failure even if it works:
- A project's code runs outside the sandbox, or can read the home folder.
- A secret value is read, printed, stored or sent to the model.
- A model guess looks like a fact from a config file.
- The plan implies it is complete when something was not checked.

## Approaches
- A. Fixed rules only. Predictable, works with no model; misses anything not in a known file.
- **B. Rules, plus the model reading the project (chosen by the user).** Finds more; model items can be wrong, so they are marked and cannot become commands.
- C. A model or agent that runs whatever it decides. Handles the most; a hostile README could steer it. Rejected: it breaks "the AI changes nothing without approval".

## Command
    mosaic setup [DIR]           # print the plan; changes nothing
    mosaic setup [DIR] --run     # print it, ask once, run the steps

`DIR` defaults to the current folder and needs a `read` grant.

## The plan
Four groups. Every line names its source file and whether it came from a rule or the model.

1. **Needs:** tool and version wanted, against what is installed.
2. **Steps:** what `--run` would do, in order, marked "network" and "cannot be undone" where true.
3. **For you:** system software with the command, missing settings by key name, custom commands found in docs, the start command.
4. **Not determined:** what could not be worked out or was not read.

## Finding dependencies
Detection is not limited to a few languages. It has three layers:

1. **Rules:** one table, a row per ecosystem (marker file, tool, steps, start). A new ecosystem is a new row, not new code.
2. **Catch-all:** version files that name any tool (`.tool-versions`), and when no row matches, the kinds of files found, so nothing is silently missed.
3. **Model:** anything the table does not know.

**Model** reads through the existing read tools, with the existing exclusions and caps: README, Dockerfile, compose and CI files, Makefile, scripts, and source code (imports, settings read, ports). It returns typed items only:
- a dependency: kind, name, version if stated, file;
- a setting: key name, file;
- a note for "For you": text, file.

Code drops an item whose file was not read. The model cannot add a step or a command. Items are printed as "suggested by AI, check this", with text escaped. Commands in "For you" that came from model output are marked the same way; package names in a `sudo` line must match a strict name pattern.

**Settings:** `.env.example` is excluded today (`.env.*`). For this command only, code reads `.env.example`, `.env.sample` and `.env.template` and keeps the key names, never values. Of a real `.env`, only its existence and key names are compared; values are discarded as read and never reach the model.

## Running (`--run`)
Steps come from a fixed table in code, chosen by the rules:

| Step | Network | Writes |
|---|---|---|
| Install a language tool into `~/.local/share/mosaic/tools` (Node and Go first) | download by MOSAIC | that folder |
| Fetch project libraries (`npm ci`, `cargo fetch`, `go mod download`, `pip install` into the project's `.venv`) | yes | project, its cache |
| Build (`npm run build`, `cargo build`, `go build ./...`) | no | project, its cache |

Commands are argument lists, never shell strings. Running needs `modify` on the project and `external` for network steps. One approval covers the printed plan; a changed plan needs a new one. The first failure stops the rest. Each step is written to the ledger, intent before and result after. A tool install can be undone (its folder is removed); the other steps cannot, and the prompt says so.

A downloaded tool is checked against the publisher's SHA-256 over HTTPS. This catches a damaged download, not a compromised publisher. The size is shown before approval.

**Sandbox (`bubblewrap`):** system folders read-only; only the project and a per-project cache writable; `.git` read-only, so no hook or config can be planted; the home folder, MOSAIC's ledger and grants, and the environment's variables are not visible; no network unless the step is marked. If `bubblewrap` is missing or fails, nothing runs.

**Limits, said in the prompt and the README:**
- A network step is not restricted to package registries. Code in it can send anything it can read, which is the project folder, including `.env`.
- Files the sandbox wrote (libraries, build output) run with your rights if you run them yourself later.
- Builds that need system software or a service stay failed until you install it.

## After a failure
The model gets the last part of the step's output, escaped and capped, and explains it with what may be missing. It is text for the user: it runs nothing and adds no step. Run `setup` again after fixing.

## 5c decisions (approved 2026-12-29)
- Every step in the table runs. A step from a type not yet passed on a real project is marked "not tested yet" before approval.
- Tools installed in the home folder: only known toolchain folders are shown, read-only (`~/.cargo/bin`, `~/.rustup`, `~/.nvm`, `~/.pyenv`, MOSAIC's tools). `~/.cargo` itself is not, as it holds credentials.
- A folder that holds MOSAIC's ledger or grants (such as the home folder) is refused.
- Three PRs: 5c-1 sandbox, approval, ledger; 5c-2 tool install (any stack, see `2026-12-30-core-5c2-tools-design.md`, which replaces "Node and Go first"); 5c-3 failure explanation.

## Parts (one plan, branch and PR each)
| Part | Builds | Done when |
|---|---|---|
| 5a Plan from rules | detection, the four groups, key names | on a Node, a Rust and a Python sample the plan is right and nothing changed |
| 5b Model | model findings, marking | a sample that needs Redis, said only in its README or code, lists it as an AI suggestion |
| 5c Run | sandbox, steps, tool install, ledger, approval, failure explanation | a Node sample with no libraries builds; a sample with a hostile install script cannot read the home folder or write `.git` |

## Testing
- Sample projects as fixtures. A scripted fake model for every model test.
- Secrets: a marker value in `.env` and `.env.example` appears in no output, ledger row or model request.
- Sandbox: home read, `.git` write, ledger read and network in a build step each fail.
- Downloads are served from a local fixture in tests, including a wrong checksum.

## Constraints
Rules of slices 1 to 4 hold. Linux; build and test in the WSL clone. `bubblewrap` (0.11.1 is in the current WSL) and `curl` are used as system tools. Ask before adding a crate. This is the first slice where MOSAIC contacts the internet, only in an approved step.

## Left to the builder
Crate layout, rule code, the model prompt, output wording, cache layout, where the publisher URLs and versions are pinned.

## Calls I made (check these)
- Rules and steps cover the project files at the top of `DIR` only. Projects in subfolders are named under "Not determined".
- The app is not started for you; the start command is printed.
- Only Node and Go are installed automatically at first. Every other tool is listed with how to get it.
- The model never supplies a command, even one quoted from the README.
- `.env` key names are read, an exception to the exclusion rule.
- `.git` is read-only in the sandbox, so install steps that set up git hooks will fail.
