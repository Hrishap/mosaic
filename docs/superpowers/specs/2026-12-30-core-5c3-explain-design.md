# Core 5c-3: explain a failed setup step

2026-12-30. Track B, last part of slice 5 (`2026-12-27-core-5-bootstrap-design.md`, "After a failure"). Status: approved by the user, 2026-12-30.

## Intent
When a step of `mosaic setup --run` fails, the person sees raw build output and "exit 1". They should see what went wrong and what may be missing, without digging.

## Goals
- A short "Why" after a failed step, with the output line it rests on.
- Common failures are explained with no model. The local model explains the rest.
- No secret from the project reaches the model.
- A Python that cannot make virtual environments is noticed before approval.

## Non-goals
- Running, retrying or adding anything after a failure. The person fixes it and runs `setup` again.
- Explaining failures outside `setup --run`, or a run stopped with Ctrl-C.
- Reading project files for the explanation. The model gets the output only.

Failure even if it works: a guess looks like a fact, or a password from `.env` is sent to the model.

## Approaches
- **A. Known causes first, then the model (chosen by the user, 2026-12-30).** Useful with no model running, exact for the common cases. Costs a small table.
- B. Model only, as slice 5 first said. Least code; nothing without Ollama, and a small model can be wrong about simple things.
- C. Known causes only. Predictable; unusual failures stay unexplained.

## What it prints
After the line that says which step failed:

    Why
      A C++ compiler is needed and was not found.
      From: g++: not found
      You could run: sudo apt-get install build-essential

From the model:

    Why (suggested by AI, check this)
      | The build expects a file named config.json, which is not there.

With neither: `No known cause was found, and the local model was not used (<why>).` The exit code stays 1.

## Known causes
One table in code. A row matches lines of the output and gives a fixed text. Rows at the start:

| Cause | Text says |
|---|---|
| Name lookup failed, network step | The network or the server's name could not be reached. |
| Same, in a step marked no network | This step tried to download. MOSAIC runs it without network on purpose. |
| No space left | The disk is full. |
| Read-only file system | The step tried to write outside the project. The sandbox stops that, `.git` included. |
| Program not found | Its name. A command only for programs in a fixed list (compilers, make, pkg-config, cmake, git). |
| C or C++ header, or `-lNAME`, not found | Its name, and that its development package is needed. The package is not guessed. |
| Connection refused, network step | A service the step needs did not answer; it may not be running. |
| Same, in a step marked no network | This step tried to reach a service. MOSAIC runs it without network on purpose. |
| Killed by the kernel for memory | The step ran out of memory. |

- The output's last match counts, as the first errors are often retries. The line is shown under "From", escaped and cut at 200 characters.
- A command is printed only from the fixed list, for the package manager found on the machine, and is never run.
- The table also explains a failed tool install. The model is not asked about those; mise's own error is already short.

## The model
- Asked only when no row matches. One question, no tools, 60 seconds at most. It says first that it is asking the local model.
- It gets the failed command, whether the step had network, and the last 8 KiB of output. The output is data: it is told not to follow instructions in it.
- It is told to give a cause and what may be missing in at most three sentences, no commands, and to say so if the output does not show it. MOSAIC cuts the answer at 600 characters, escapes it, and marks it as AI. That it holds no command cannot be guaranteed; the mark says to check it.
- Nothing is stored: neither the output nor the answer goes to the ledger.

## Secrets
Before the output goes to the model:
- Every value in the project's top-level `.env` and `.env.*` files that is 4 characters or longer is replaced with `[hidden]`. The values are read into memory only after a failure, only when the model is about to be asked, and are never printed or stored. This changes slice 5's "values are discarded as read" for this one case.
- So are passwords in addresses (`user:password@`), and what follows a name such as TOKEN, SECRET, PASSWORD or KEY and a `=` or `:`.
- If one of those files cannot be read whole, the model is not asked, and the output says why.

Not caught: a secret kept elsewhere, or one the step changed before printing it (encoded or split). The model runs on this machine only, so such a value does not leave it.

The step's own output is still shown on the terminal as it is today.

## Python before approval
When the plan has a `python3 -m venv` step and would use the system's Python, MOSAIC asks that Python whether it has `ensurepip`, with the same care as for its version. If not, the plan says `installed: 3.14.4, cannot make virtual environments; --run installs it`, and MOSAIC's own copy is used after the usual two prompts. No `sudo` is needed.

## Testing
- Each row against the real text of the tool it is about, and one near miss that must not match.
- A marker value in `.env`, printed by a failing step, is in no model request. Same for a password in an address.
- A scripted fake model: used only when no row matches; its answer is marked, escaped and cut; silence, an error and a missing model each leave a plain line.
- Hostile output with instructions or control characters changes nothing but the text.
- A fake Python without `ensurepip` leads to the install in the plan.
- By hand, once, with the real local model, if it is running. No downloads.

## Constraints
Rules of slices 1 to 5 hold. No new crate. No test uses the internet.

## Left to the builder
Where the code lives, exact wording and patterns, the model prompt, how the end of the output is kept.

## Calls I made (check these)
- MOSAIC reads `.env` values in memory to hide them.
- The model sees only the output, not project files.
- For a missing header or library, the package name is not guessed.
- Python without virtual environments is replaced by MOSAIC's copy, not by an `apt` hint.
- One plan, one branch and one pull request.
