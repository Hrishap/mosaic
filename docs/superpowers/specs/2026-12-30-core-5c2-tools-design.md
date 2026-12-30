# Core 5c-2: install Node and Go

2026-12-30. Part of slice 5 (`2026-12-27-core-5-bootstrap-design.md`, whose rules hold). Status: approved by the user, 2026-12-30.

## Intent
`mosaic setup --run` supplies Node or Go when a project needs it, so a fresh machine can set up a project without installing either by hand.

## Goals
- Install the right release into `~/.local/share/mosaic/tools`, checked against the publisher's SHA-256.
- Show version, address and size before the yes that downloads it.
- Steps use it. The system install is not touched.

## Non-goals
- Any other tool, including pnpm and yarn. A project that needs one that is missing still stops.
- Updating or cleaning up old versions. Platforms other than Linux x86_64 and aarch64.
- The `python3-venv` check and failure explanation (5c-3).

## When it installs (user's choice)
When the tool is absent, not visible in the sandbox, or older or different than asked.

| Project asks | Installed version is wrong when | Release installed |
|---|---|---|
| nothing | never | latest Node LTS, latest stable Go |
| `22`, `22.3`, `22.3.0`, `22.x` | it does not start with those parts | newest that does |
| `>=1.22` | it is lower | latest LTS or stable that meets it |
| anything else | not judged; said in the plan | as for nothing |

A MOSAIC copy that already fits is used without a download. No release fits, or the platform is unsupported: say so and run nothing.

## Flow
1. The plan prints. A tool to be installed is marked so.
2. Every check that can stop the run is made: grants, sandbox, terminal, other missing tools. Nothing is asked if the run would fail anyway.
3. Only if a tool is needed: "Look up <tool and version> at <host>?" On yes, fetch the release list, the checksum and the size.
4. The exact releases, sizes and steps are shown. A second yes downloads, installs and runs.

With nothing to install, there is one prompt, as now. Without `--run` nothing is contacted.

## Install
- Publishers: `nodejs.org/dist` and `go.dev/dl`, HTTPS only. No environment variable or project file can change the address.
- `curl` downloads the `.tar.gz`; a wrong checksum deletes it and stops. `tar` extracts into a temporary folder that is renamed into place, so a half install is never used.
- Recorded in the ledger like a step, intent before and result after. `mosaic undo` removes the folder.
- Needs the project's `external` and `modify` grants, as a network step does.
- A failed install stops the steps.

## Approaches (for finding the release)
- **A. Ask twice (chosen).** Nothing touches the internet unasked; one more prompt.
- B. Look up before the one yes. Smoother, but contacts the internet before approval.
- C. Versions and checksums fixed in code. No lookup; cannot match an exact version and goes stale.

## Testing
- Release lists and archives served from a local fixture: right and wrong checksum, no matching release, cut download.
- The version table above, row by row.
- Saying no at either prompt leaves no file.
- One real Node and one real Go project, then add `npm` and `go` to the tested list. The downloads need the user's yes, with sizes.

## Left to the builder
Folder layout, how releases are parsed, wording, how tests point at the fixture.

## Calls I made (check these)
- The lookup itself is not written to the ledger: it changes nothing.
- A system tool is kept when the project's version rule is too complex to judge.
- The release list fields were checked against the live sites on 2026-12-30. go.dev redirects downloads to dl.google.com.
