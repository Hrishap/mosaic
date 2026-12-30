# Core 5c-2: install the tools a project needs

2026-12-30, rewritten the same day. Part of slice 5 (`2026-12-27-core-5-bootstrap-design.md`, whose rules hold except where "Changes to slice 5" says so). Status: approved by the user, 2026-12-30. Replaces the approved Node and Go design: an OS cannot favour a few languages.

## Intent
`mosaic setup --run` supplies the language tools a project needs, whatever the stack, so a fresh machine can set up a project without installing them by hand.

## Goals
- One installer for every tool: `mise` (MIT, no admin rights), run by MOSAIC. A new tool is a name, not new code.
- Nothing is contacted or downloaded without a yes.
- Each archive matches a SHA-256 or SHA-512 in a lock entry before it is unpacked.
- mise and what it runs see neither the home folder nor the project.
- The system install is not touched.

## Non-goals
- System software (databases, libraries, compilers): needs admin rights, so it stays listed under "For you".
- Compiling a tool from source. Third-party mise plugins.
- Reading a project's own mise settings. Updating or cleaning up old versions.
- The `python3-venv` check and failure explanation (5c-3).

## What can be installed
- Tools in MOSAIC's rules, through a mise name in the same table (`python3` is `python`, `mvn` is `maven`, `mix` is `elixir` with `erlang`).
- Any other tool that `.tool-versions` names, if mise's registry knows it. Only plain names (`a-z`, `0-9`, `-`) are passed on, so a project cannot name a download source.
- Not possible, so still listed for the user: PHP (plugin only); Composer and Conda (not in the registry); any tool whose lock entry has no address and SHA-256 or SHA-512, which includes Rust, .NET, Pipenv and Meson.

Steps of a tool not yet tried for real are marked "not tested yet", as today.

## When it installs (user's choice)
When the tool is absent, not visible in the sandbox, or older or different than asked.

| Project asks | Installed version is wrong when | Release installed |
|---|---|---|
| nothing | never | newest (Node: newest LTS) |
| `22`, `22.3`, `22.3.0`, `22.x` | it does not start with those parts | newest that does |
| `>=1.22` | it is lower | newest, if it meets it |
| anything else | not judged; said in the plan | as for nothing |

A MOSAIC copy that already fits is used without a download.

## Flow
1. The plan prints. Tools to be installed are marked so.
2. Every check that can stop the run is made: grants, sandbox, terminal, tools that cannot be installed. Nothing is asked if the run would fail anyway.
3. Only if a tool is needed, **first yes:** look up exact versions. If MOSAIC has no mise yet, this also downloads it (about 81 MB), and the prompt says so.
4. **Second yes:** shows the exact versions, the steps, the download limit, and that the size and address of each tool are not known yet. Then MOSAIC locks, downloads, installs, and runs the steps.

With nothing to install there is one prompt, as now. Without `--run` nothing is contacted.

## Install
- **mise itself:** one version and its SHA-256 per platform (Linux x86_64, aarch64) fixed in MOSAIC's code, fetched over HTTPS from its GitHub releases.
- **Lookup** uses `mise latest`, never `mise lock`, which can download whole archives.
- **Install**, one tool at a time: `mise lock`, check that the entry has an `https` address and a SHA-256 or SHA-512, then `mise install --locked`. The address and checksum are printed and written to the ledger.
- **Sandbox:** the slice 5 one, with network. Writable: MOSAIC's tools folder and mise's cache. Not visible: the project, the home folder, the caller's environment. mise reads only a file MOSAIC writes. `asdf` and `vfox` are disabled, and so are source builds.
- **Limit:** 1 GB of downloads per tool. MOSAIC watches the folder's size and kills the sandbox above it.
- **Ledger:** intent before, result after. `mosaic undo` removes that version. Needs the project's `external` and `modify` grants, as a network step does. A failed install stops the rest and leaves no half install in use.

## Changes to slice 5
- The size is not shown before approval; a limit is.
- The checksum comes from mise's lock entry. Where the publisher gives none, mise computes it from its own download, so it proves only that the file did not change between lock and install.

## Approaches
- **A. mise (chosen).** Widest cover, exact versions before installing; MOSAIC depends on it.
- B. pixi (conda-forge). One source, compilers too; less found on how it verifies downloads.
- C. Nix. Strongest at repeatable setups; hard without admin rights.
- Rejected: own code per language (does not scale).

The two prompts were chosen by the user over looking up first or fixed versions.

## What the trial showed (WSL, mise 2026.12.21, 2026-12-30)
- In a bwrap sandbox, Node 22.24.0, Python 3.12.16 and Ruby 3.4.13 installed. Then, offline with the tools folder read-only, an npm build script, a Python venv and Bundler ran.
- A changed checksum was refused and nothing was installed.
- `mise latest` used under 1 MB. `mise lock` downloaded 94 MB for Ruby, and over 800 MB in a 20-tool run, most likely for Swift.
- mise left nothing outside its folders.
- Not tried: any other tool's install, aarch64, the size watch as MOSAIC code.

## Testing
- A fake `mise` program for the flow: versions, a lock entry without a checksum, a failed install, an install over the limit.
- The version table, row by row. A hostile `.tool-versions` name or version never reaches mise.
- Saying no at the first prompt leaves no file; at the second, no tool. Exception: where MOSAIC has no mise yet, the first prompt is the broker's, which needs the ledger, so an empty ledger file stays.
- mise's sandbox cannot read the project or the home folder.
- Real projects at the end: Node, Python and Ruby, plus Go and Java. Downloads need the user's yes, with a limit.

## Left to the builder
Folder layout, prompt wording, how program folders are found, how tests supply the fake mise.

## Calls I made (check these)
- Rust and .NET are not installed, as mise records no checksum for them.
- The 1 GB limit per tool.
- The lookup is not written to the ledger. Fetching mise is, as it leaves a program behind.
- A system tool is kept when the project's version rule is too complex to judge.
- mise's version is fixed, so newer tools may need a MOSAIC update.
